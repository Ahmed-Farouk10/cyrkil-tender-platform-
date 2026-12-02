// Self-check for trusted server-side live import. Run from the repo root: npx tsx tests/live_import_trust.check.ts
import assert from "node:assert/strict";
import {
  buildTrustedImportPayload,
  fetchVerifiedPortalNotice,
  parseImportRefInput,
  PortalUnavailableError,
} from "../apps/web/src/lib/livePortals";

async function main() {
  // 1. parseImportRefInput strips forged fields and validates portal + ref regex.
  const parsed = parseImportRefInput({
    portal: "TED_EU",
    external_ref: "123456-2026",
    title: "FORGED TITLE",
    buyer_name: "FORGED BUYER",
    country: "XX",
    official_url: "https://evil.example/fake",
  });
  assert.deepEqual(parsed, { portal: "TED_EU", external_ref: "123456-2026" });
  assert.deepEqual(Object.keys(parsed!), ["portal", "external_ref"]);

  assert.equal(parseImportRefInput({ portal: "UNKNOWN", external_ref: "123-2026" }), null);
  assert.equal(parseImportRefInput({ portal: "TED_EU", external_ref: "not-a-ted-ref" }), null);
  assert.equal(parseImportRefInput({ portal: "BOAMP_FR", external_ref: "123456" }), null);

  // 2. Mocked official portal fetch returns authoritative notice; forged body fields are ignored.
  const originalFetch = globalThis.fetch;
  try {
    globalThis.fetch = (async () =>
      new Response(
        JSON.stringify({
          totalNoticeCount: 1,
          notices: [
            {
              "publication-number": "123456-2026",
              "notice-title": { eng: "Official Municipal Pumping Units" },
              "description-proc": { eng: "Authoritative official description" },
              "buyer-name": { eng: "Eau de Paris" },
              "buyer-country": ["FRA"],
              "publication-date": "2026-11-01",
              "deadline-receipt-tender-date-lot": ["2027-02-20"],
              "classification-cpv": ["42122220"],
              links: {
                html: { ENG: "https://ted.europa.eu/en/notice/-/detail/123456-2026" },
              },
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      )) as typeof fetch;

    const verified = await fetchVerifiedPortalNotice("TED_EU", "123456-2026");
    assert.ok(verified);
    assert.equal(verified.title, "Official Municipal Pumping Units");
    assert.equal(verified.buyer_name, "Eau de Paris");

    const payload = buildTrustedImportPayload(verified, {
      hsCode: "8413.70",
      hsVerification: "NEEDS_REVIEW",
    });
    assert.equal(payload.title, "Official Municipal Pumping Units");
    assert.equal(payload.buyer_name, "Eau de Paris");
    assert.equal(payload.buyer_country, "FR");
    assert.equal(payload.buyer_timezone, null);
    assert.equal(payload.closing_time_published, false);
    assert.equal(payload.timezone_published, false);
    assert.equal(payload.hs_verification_status, "NEEDS_REVIEW");
    assert.equal(
      payload.official_source_url,
      "https://ted.europa.eu/en/notice/-/detail/123456-2026"
    );

    // 3. Non-matching ref returns null (maps to 422 NOTICE_NOT_FOUND_AT_SOURCE).
    const missing = await fetchVerifiedPortalNotice("TED_EU", "999999-2026");
    assert.equal(missing, null);

    // 4. Upstream 503 throws PortalUnavailableError (maps to 502 SOURCE_UNAVAILABLE).
    globalThis.fetch = (async () =>
      new Response("Service Unavailable", { status: 503 })) as typeof fetch;
    await assert.rejects(
      () => fetchVerifiedPortalNotice("TED_EU", "123456-2026"),
      PortalUnavailableError
    );
  } finally {
    globalThis.fetch = originalFetch;
  }

  console.log("live import trust check OK");
}

void main();
