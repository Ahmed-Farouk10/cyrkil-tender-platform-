// Self-check for the AI ask question parser. Run from the repo root: npx tsx tests/ask_parse.check.ts
import assert from "node:assert/strict";
import { parseQuestion } from "../apps/web/src/lib/askParse";

// Normal multi-word question (no country hint, tokens capped at 3).
assert.deepEqual(parseQuestion("industrial solar water pumps inverters"), {
  q: "industrial solar water",
  country: "ALL",
});

// Stop-word removal.
assert.deepEqual(
  parseQuestion("Which active tenders are currently open for medical equipment please?"),
  {
    q: "medical equipment",
    country: "ALL",
  }
);

// Country hint extraction.
assert.deepEqual(parseQuestion("Show me railway signaling contracts in France"), {
  q: "railway signaling",
  country: "FR",
});
assert.deepEqual(parseQuestion("USA hospital IT infrastructure"), {
  q: "hospital it infrastructure",
  country: "US",
});

// Empty / whitespace-only question falls back to defaults.
assert.deepEqual(parseQuestion(""), { q: "all", country: "ALL" });
assert.deepEqual(parseQuestion("   "), { q: "all", country: "ALL" });

// Non-English question (non-ASCII stripped; French with country hint).
assert.deepEqual(parseQuestion("مناقصات الطاقة الشمسية"), {
  q: "all",
  country: "ALL",
});
assert.deepEqual(parseQuestion("Appels d'offres Maroc solaire"), {
  q: "appels offres maroc",
  country: "MA",
});

console.log("ask parse OK");
