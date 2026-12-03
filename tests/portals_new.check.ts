// Parses saved real responses from the three newer official sources (run: npx tsx tests/portals_new.check.ts).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { LIVE_PORTAL_REF_PATTERNS } from "../apps/web/src/lib/livePortals";
import { prozorroObservedKind, prozorroToNotice, type ProzorroTender } from "../apps/web/src/lib/portals/prozorro";
import { secopObservedKind, secopToNotice, type SecopRow } from "../apps/web/src/lib/portals/secop";
import { cfObservedKind, cfToNotice } from "../apps/web/src/lib/portals/ukContractsFinder";

const fixture = <T>(name: string): T =>
  JSON.parse(readFileSync(new URL(`./fixtures/portals/${name}`, import.meta.url), "utf-8")) as T;

// UK Contracts Finder: search rows become notices with an official link; status drives the lifecycle.
const cfSearch = fixture<{ noticeList: Array<{ item: Parameters<typeof cfToNotice>[0] }> }>("ukcf_search.json");
const cf = cfToNotice(cfSearch.noticeList[0].item)!;
assert.equal(cf.portal, "UK_CONTRACTS_FINDER");
assert.equal(cf.country, "GB");
assert.ok(LIVE_PORTAL_REF_PATTERNS.UK_CONTRACTS_FINDER.test(cf.external_ref));
assert.match(cf.official_url, /^https:\/\/www\.contractsfinder\.service\.gov\.uk\/Notice\//);
assert.ok(cf.cpv_codes.every((c) => /^\d{8}$/.test(c)));
assert.equal(cfObservedKind(fixture("ukcf_notice.json")), "INITIAL");
assert.equal(cfObservedKind(fixture("ukcf_awarded.json")), "AWARDED");
assert.equal(cfObservedKind({ notice: { status: "Open" }, withdrawnDate: "2026-01-01" }), "CANCELLED");

// SECOP II: open process, no deadline guessed; awarded process reads as AWARDED.
const secop = secopToNotice(fixture<SecopRow[]>("secop_search.json")[0])!;
assert.equal(secop.portal, "SECOP_CO");
assert.equal(secop.country, "CO");
assert.equal(secop.deadline, null);
assert.ok(LIVE_PORTAL_REF_PATTERNS.SECOP_CO.test(secop.external_ref), secop.external_ref);
assert.match(secop.official_url, /^https:\/\/community\.secop\.gov\.co\//);
assert.equal(secopObservedKind(fixture<SecopRow[]>("secop_awarded.json")[0]), "AWARDED");
assert.equal(secopObservedKind({ estado_del_procedimiento: "Cancelado" }), "CANCELLED");

// Prozorro: an open tender keeps its deadline and CPV (ДК021) codes; a completed one is AWARDED.
const open = fixture<{ data: ProzorroTender }>("prozorro_tender.json").data;
const pz = prozorroToNotice(open)!;
assert.equal(pz.portal, "PROZORRO_UA");
assert.ok(LIVE_PORTAL_REF_PATTERNS.PROZORRO_UA.test(pz.external_ref));
assert.ok(pz.deadline?.startsWith("20"));
assert.equal(prozorroObservedKind(open), "INITIAL");
assert.equal(prozorroObservedKind(fixture<{ data: ProzorroTender }>("prozorro_complete.json").data), "AWARDED");
assert.equal(prozorroObservedKind({ status: "cancelled" }), "CANCELLED");

console.log("portals_new.check: ok");
