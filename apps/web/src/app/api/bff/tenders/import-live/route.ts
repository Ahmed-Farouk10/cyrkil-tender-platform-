import { after, NextResponse, type NextRequest } from "next/server";
import { cleanEnv } from "@/lib/authSession";
import { getAiWorkerBaseUrl, proxyCoreApiJson } from "@/lib/coreApi";
import { DEFAULT_TENANT_ID } from "@/lib/demoConfig";
import {
  buildTrustedImportPayload,
  fetchVerifiedPortalNotice,
  parseImportRefInput,
  PortalUnavailableError,
  type TrustedImportClause,
} from "@/lib/livePortals";
import { refreshTender } from "@/lib/tenderRefresh";

export const dynamic = "force-dynamic";

const AI_IMPORT_TIMEOUT_MS = 15_000;
const SYNTHETIC_DOC_ID = "55555555-5555-4555-8555-555555555501";

export async function POST(request: NextRequest): Promise<NextResponse> {
  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return NextResponse.json(
      { detail: { code: "INVALID_JSON", message: "Request body must be valid JSON." } },
      { status: 400 }
    );
  }

  const ref = parseImportRefInput(rawBody);
  if (!ref) {
    return NextResponse.json(
      {
        detail: {
          code: "INVALID_IMPORT_REF",
          message: "Valid portal and external_ref are required.",
        },
      },
      { status: 400 }
    );
  }

  let verifiedNotice;
  try {
    verifiedNotice = await fetchVerifiedPortalNotice(ref.portal, ref.external_ref);
  } catch (err: unknown) {
    if (err instanceof PortalUnavailableError) {
      return NextResponse.json(
        { detail: { code: "SOURCE_UNAVAILABLE", message: err.message } },
        { status: 502 }
      );
    }
    throw err;
  }

  if (!verifiedNotice) {
    return NextResponse.json(
      {
        detail: {
          code: "NOTICE_NOT_FOUND_AT_SOURCE",
          message: `Notice ${ref.external_ref} was not found at ${ref.portal}.`,
        },
      },
      { status: 422 }
    );
  }

  const sourceText = `${verifiedNotice.title}. ${verifiedNotice.description ?? ""}`.trim();
  const aiUrl = getAiWorkerBaseUrl();

  const [clausesRes, hsRes] = await Promise.allSettled([
    fetch(`${aiUrl}/extract/clauses`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        document_version_id: SYNTHETIC_DOC_ID,
        source_pages: { 1: sourceText.slice(0, 3500) },
      }),
      cache: "no-store",
      signal: AbortSignal.timeout(AI_IMPORT_TIMEOUT_MS),
    }).then((r) => (r.ok ? r.json() : null)),
    fetch(`${aiUrl}/extract/hs-match`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        document_version_id: SYNTHETIC_DOC_ID,
        page_number: 1,
        clause_ref: "Clause 1.1",
        verbatim_quote: verifiedNotice.title.slice(0, 240),
        source_text: sourceText.slice(0, 3500),
      }),
      cache: "no-store",
      signal: AbortSignal.timeout(AI_IMPORT_TIMEOUT_MS),
    }).then((r) => (r.ok ? r.json() : null)),
  ]);

  let aiProvider = "fallback";
  const clauses: TrustedImportClause[] = [];

  if (
    clausesRes.status === "fulfilled" &&
    clausesRes.value &&
    Array.isArray(clausesRes.value.clauses) &&
    clausesRes.value.clauses.length > 0
  ) {
    aiProvider = String(clausesRes.value.provider ?? "cloudflare");
    for (const c of clausesRes.value.clauses.slice(0, 6)) {
      clauses.push({
        clause_ref: String(c.clause_ref || "Clause 1.1"),
        page_number: Number(c.page_number) || 1,
        category: String(c.category || "TECHNICAL"),
        requirement_text: String(c.requirement_text || verifiedNotice.title),
        verbatim_quote: String(c.verbatim_quote || verifiedNotice.title),
        verification_status:
          c.verification_status === "VERIFIED" ? "VERIFIED" : "NEEDS_REVIEW",
      });
    }
  }

  let hsCode: string | null = null;
  let proposedCpv: string | null = null;
  let hsVerification: "VERIFIED" | "NEEDS_REVIEW" = "NEEDS_REVIEW";
  if (hsRes.status === "fulfilled" && hsRes.value) {
    if (typeof hsRes.value.proposed_hs_code === "string") {
      hsCode = hsRes.value.proposed_hs_code;
    }
    if (hsRes.value.verification_status === "VERIFIED") {
      hsVerification = "VERIFIED";
    }
    if (typeof hsRes.value.proposed_cpv_code === "string") {
      proposedCpv = hsRes.value.proposed_cpv_code;
    }
  }

  const corePayload = buildTrustedImportPayload(verifiedNotice, {
    clauses,
    hsCode,
    proposedCpv,
    hsVerification,
  });

  const coreResponse = await proxyCoreApiJson("/api/v1/tenders/import", {
    method: "POST",
    body: corePayload,
    timeoutMs: 20_000,
  });

  if (!coreResponse.ok) {
    return coreResponse;
  }

  const imported = (await coreResponse.json()) as Record<string, unknown>;
  // The record already existed: bring it up to date from the official source once the response is sent.
  const token = cleanEnv(process.env.OUTBOX_DISPATCH_TOKEN);
  if (imported.already_imported === true && token) {
    after(() =>
      refreshTender(
        {
          id: String(imported.tender_id),
          tenant_id: DEFAULT_TENANT_ID,
          source_portal: ref.portal,
          external_ref: String(imported.external_ref),
        },
        token
      )
    );
  }
  return NextResponse.json({
    ...imported,
    ai_provider: aiProvider,
  });
}
