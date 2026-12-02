import { execFileSync } from "node:child_process";
import path from "node:path";

// Puts TED-2026-418920 back on the clean v1 baseline before and after the suite.
export default function resetTrial(): void {
  const repoRoot = path.resolve(__dirname, "..", "..");
  execFileSync(
    "uv",
    ["run", "--project", "services/core-api", "python", "-m", "app.seed.reset_trial"],
    { cwd: repoRoot, stdio: "inherit" }
  );
}
