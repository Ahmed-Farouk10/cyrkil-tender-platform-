// Parses saved real responses from Brazil PNCP (run: npx tsx tests/pncp.check.ts).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { portalSearchUrl, SOURCE_PORTALS } from "../apps/web/src/components/tender/lifecycle";
import { LIVE_PORTAL_REF_PATTERNS } from "../apps/web/src/lib/livePortals";
import { pncpObservedKind, pncpToNotice, type PncpItem } from "../apps/web/src/lib/portals/pncp";

const fixture = <T>(name: string): T =>
  JSON.parse(readFileSync(new URL(`./fixtures/portals/${name}`, import.meta.url), "utf-8")) as T;

const search = fixture<{ items: PncpItem[] }>("pncp_search.json");
const open = search.items[0];
const notice = pncpToNotice(open)!;
assert.equal(notice.portal, "PNCP_BR");
assert.equal(notice.country, "BR");
assert.ok(LIVE_PORTAL_REF_PATTERNS.PNCP_BR.test(notice.external_ref), notice.external_ref);
assert.match(notice.official_url, /^https:\/\/pncp\.gov\.br\/app\/editais\/\d{14}\/\d{4}\/\d+$/);
assert.ok(notice.buyer_name.length > 0);
assert.ok(notice.published_on?.startsWith("20"));
assert.equal(notice.deadline, "2026-12-15T09:30");

assert.equal(pncpObservedKind(open), "INITIAL");
const awarded = fixture<{ items: PncpItem[] }>("pncp_awarded.json").items[0];
assert.equal(pncpObservedKind(awarded), "AWARDED");
assert.equal(pncpObservedKind({ cancelado: true }), "CANCELLED");
assert.equal(pncpObservedKind({ situacao_nome: "Revogada" }), "CANCELLED");
assert.equal(pncpObservedKind({ situacao_nome: "Suspensa" }), "CORRIGENDUM");
assert.equal(pncpToNotice({}), null);

assert.equal(SOURCE_PORTALS.pncp, "PNCP_BR");
assert.equal(portalSearchUrl("pncp", "bomba"), "https://pncp.gov.br/app/editais?q=bomba");

console.log("pncp.check: ok");
