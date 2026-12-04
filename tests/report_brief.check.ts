// Self-check for the executive brief client calls. Run from the repo root: npx tsx tests/report_brief.check.ts
import assert from "node:assert/strict";
import { BffHttpError, renderBriefPdf, renderBriefSource } from "../apps/web/src/lib/bffClient";
import type { ExecutiveBrief } from "../apps/web/src/lib/reportBrief";

const brief: ExecutiveBrief = {
  cover: {
    tender_ref: "TED-2026-418920",
    title: "Fixture",
    buyer: "Fixture buyer",
    country: "Fixture",
    closing_utc: null,
    buyer_timezone: null,
    closing_time_published: false,
    local_timezone: null,
    decision: null,
    status: "DRAFT",
    approved_by: null,
    approved_at: null,
  },
  swot: { strengths: [], weaknesses: [], opportunities: [], threats: [] },
  compliance: [],
  charts: [],
  references: [],
  language: "en",
};

async function main(): Promise<void> {
  type Call = { url: string; init: RequestInit };
  const calls: Call[] = [];
  let reply: () => Response = () => new Response(new Uint8Array([37, 80, 68, 70]), { status: 200 });

  globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init: init ?? {} });
    return reply();
  }) as typeof fetch;

  const pdf = await renderBriefPdf(brief);
  assert.equal(calls[0].url, "/api/bff/reports/brief/pdf");
  assert.equal(calls[0].init.method, "POST");
  assert.equal(JSON.parse(String(calls[0].init.body)).language, "en");
  assert.equal(pdf.size, 4);

  const source = await renderBriefSource(brief);
  assert.equal(calls[1].url, "/api/bff/reports/brief/typ");
  assert.equal(source.size, 4);

  const refusal = { detail: { code: "UNKNOWN_REFERENCE", refs: ["ghost"] } };
  reply = () => new Response(JSON.stringify(refusal), { status: 422, headers: { "content-type": "application/json" } });
  await assert.rejects(renderBriefPdf(brief), (error: unknown) => {
    assert.ok(error instanceof BffHttpError);
    assert.equal(error.status, 422);
    assert.deepEqual(error.detail, refusal.detail);
    return true;
  });

  console.log("report brief client: ok (3 checks)");
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
