// Paraguay DNCP: parses saved official API responses (run: npx tsx tests/dncp.check.ts).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { LIVE_PORTAL_REF_PATTERNS } from "../apps/web/src/lib/livePortals";
import { dncpObservedKind, dncpToNotice, type DncpRelease } from "../apps/web/src/lib/portals/dncp";
import { SOURCES } from "../apps/web/src/lib/sourceRegistry";

const fixture = <T>(name: string): T =>
  JSON.parse(readFileSync(new URL(`./fixtures/portals/${name}`, import.meta.url), "utf-8")) as T;

type Package = { records: Array<{ ocid: string; compiledRelease: DncpRelease }> };

// Search: every open tender becomes a notice with ref, title, buyer and its own bid closing date.
const search = fixture<Package>("dncp_search.json").records;
for (const r of search) {
  const n = dncpToNotice(r.compiledRelease)!;
  assert.equal(n.portal, "DNCP_PY");
  assert.equal(n.country, "PY");
  assert.ok(LIVE_PORTAL_REF_PATTERNS.DNCP_PY.test(n.external_ref), n.external_ref);
  assert.ok(n.title.length > 0 && n.buyer_name.length > 0);
  assert.ok(n.deadline?.startsWith("20"), n.deadline ?? "null");
  assert.equal(dncpObservedKind(r.compiledRelease), "INITIAL");
}

// Single record: the official link is the tender notice the API provides.
const record = fixture<Package>("dncp_record.json").records[0].compiledRelease;
const rec = dncpToNotice(record)!;
assert.equal(rec.external_ref, record.ocid);
assert.match(rec.official_url, /^https:\/\/www\.contrataciones\.gov\.py\/licitaciones\/convocatoria\//);
assert.equal(rec.deadline, record.tender?.tenderPeriod?.endDate);

// No bid closing date in the API: the deadline stays unknown, never taken from another date.
const undated = structuredClone(record);
delete undated.tender?.tenderPeriod?.endDate;
assert.equal(dncpToNotice(undated)!.deadline, null);

// Lifecycle comes only from the published statuses.
const awarded = fixture<Package>("dncp_awarded.json").records[0].compiledRelease;
assert.equal(dncpObservedKind(awarded), "AWARDED");
assert.equal(dncpObservedKind({ tender: { statusDetails: "Anulada o Cancelada" } }), "CANCELLED");
assert.equal(dncpObservedKind({ tender: { statusDetails: "Desierta" } }), "ARCHIVED");
assert.equal(dncpObservedKind({ tender: { statusDetails: "Algun estado nuevo" } }), null);

// Registry: DNCP is a connected source, not a placeholder.
const dncp = SOURCES.find((s) => s.id === "DNCP_PY");
assert.ok(dncp, "DNCP_PY listed");
assert.equal(dncp.portal, "DNCP_PY");
assert.equal(dncp.reason, undefined);

console.log("dncp.check: ok");
