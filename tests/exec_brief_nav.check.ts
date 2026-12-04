// Self-check for the AI Lab removal: no AI Lab view, and old ?view=ai-lab links open the tender workspace.
// Run from the repo root: npx --yes tsx tests/exec_brief_nav.check.ts
import assert from "node:assert/strict";
import { parseLocation, WORKSPACE_VIEWS } from "../apps/web/src/lib/navigation";

assert.equal((WORKSPACE_VIEWS as readonly string[]).includes("ai-lab"), false, "ai-lab must not be a view");
assert.equal((WORKSPACE_VIEWS as readonly string[]).includes("ai-quality"), true, "AI quality stays under Research");

const tender = "11111111-1111-4111-8111-111111111111";
assert.deepEqual(parseLocation("ai-lab", tender), { view: "workspace", tenderId: tender });
assert.deepEqual(parseLocation("ai-lab", null), { view: "tenders", tenderId: null });
assert.deepEqual(parseLocation("workspace", tender), { view: "workspace", tenderId: tender });

console.log("exec_brief_nav.check.ts: ok");
