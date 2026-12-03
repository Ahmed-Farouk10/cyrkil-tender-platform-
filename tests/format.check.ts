// Self-check for money and quantity formatting. Run from the repo root: npx tsx tests/format.check.ts
import assert from "node:assert/strict";
import { formatMoney, formatQty } from "../apps/web/src/lib/format";

const plain = (s: string) => s.replace(/\s/g, " ");

assert.equal(plain(formatMoney("610900.0000", "EUR", "en")), "EUR 610,900.00");
assert.equal(plain(formatMoney("610900.0000", "EUR", "fr")), "610 900,00 EUR");
// Half up, and exact past double precision.
assert.equal(plain(formatMoney("2.675", "EUR", "en")), "EUR 2.68");
assert.equal(plain(formatMoney("-1.005", "EUR", "en")), "-EUR 1.01");
assert.equal(plain(formatMoney("12345678901234567.8950", "EUR", "en")), "EUR 12,345,678,901,234,567.90");
assert.equal(plain(formatMoney("10.1250", "EUR", "en", { exact: true })), "EUR 10.125");
assert.equal(formatMoney(null, "EUR", "en"), "—");
assert.equal(formatMoney("n/a", "EUR", "en"), "n/a EUR");
assert.equal(formatMoney("5", "?", "en"), "5 ?");

assert.equal(formatQty("40.0000", "en"), "40");
assert.equal(plain(formatQty("1234.5000", "fr", "UNIT")), "1 234,5 UNIT");
assert.equal(formatQty("0.00005", "en"), "0.0001");
assert.equal(formatQty(undefined, "en"), "—");
assert.equal(formatQty("TBD", "en"), "TBD");

console.log("format.check: ok");
