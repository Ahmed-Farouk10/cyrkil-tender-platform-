// Self-check for the command palette's matching and shortcut rules. Run from the repo root: npx --yes tsx tests/command_palette.check.ts
import assert from "node:assert/strict";
import { isPaletteShortcut, rankMatches } from "../apps/web/src/lib/commandPalette";

// Accent and case folding.
const ecole = [{ title: "École polytechnique, caméra" }];
assert.equal(rankMatches("ecole", ecole).length, 1);
assert.equal(rankMatches("ÉCOLE", ecole).length, 1);
assert.equal(rankMatches("camera", ecole).length, 1);

// An exact reference ranks first, even when it comes later in the list.
const tenders = [
  { title: "Notice TED-2026-418920 copy", ref: "OTHER-1" },
  { title: "Trial seed", ref: "TED-2026-418920" },
];
const byRef = rankMatches("ted-2026-418920", tenders);
assert.equal(byRef.length, 2);
assert.equal(byRef[0].ref, "TED-2026-418920");

// Title prefix ranks before a word in the middle; ties keep input order.
const prefix = [
  { title: "Big water tender" },
  { title: "Water main" },
  { title: "Water tower" },
];
assert.deepEqual(
  rankMatches("water", prefix).map((item) => item.title),
  ["Water main", "Water tower", "Big water tender"]
);

// Every word must match.
assert.deepEqual(rankMatches("pump lyon", [{ title: "Pump station" }]), []);
assert.equal(rankMatches("pump stat", [{ title: "Pump station" }]).length, 1);

// No match gives an empty list; an empty query gives the first items, up to the limit.
assert.deepEqual(rankMatches("zzz", [{ title: "Pump station" }]), []);
assert.equal(rankMatches("  ", prefix, 2).length, 2);

// Limit 8 for tender results.
const many = Array.from({ length: 12 }, (_, i) => ({ title: `Tender ${i} water` }));
const limited = rankMatches("water", many, 8);
assert.equal(limited.length, 8);
assert.equal(limited[0].title, "Tender 0 water");

// Shortcut: Cmd+K on macOS, Ctrl+K elsewhere.
const key = (k: string, mods: Partial<Record<"metaKey" | "ctrlKey" | "altKey" | "shiftKey", boolean>> = {}) => ({
  key: k,
  metaKey: false,
  ctrlKey: false,
  altKey: false,
  shiftKey: false,
  ...mods,
});
assert.equal(isPaletteShortcut(key("k", { metaKey: true }), true), true);
assert.equal(isPaletteShortcut(key("K", { metaKey: true }), true), true);
assert.equal(isPaletteShortcut(key("k", { ctrlKey: true }), true), false);
assert.equal(isPaletteShortcut(key("k", { ctrlKey: true }), false), true);
assert.equal(isPaletteShortcut(key("k", { metaKey: true }), false), false);
assert.equal(isPaletteShortcut(key("k", { ctrlKey: true, shiftKey: true }), false), false);
assert.equal(isPaletteShortcut(key("j", { ctrlKey: true }), false), false);

console.log("command_palette.check: ok");
