import { execFileSync } from "node:child_process";
import path from "node:path";

// Puts TED-2026-418920 back on the clean v1 baseline before and after the suite.
// Prefers the running core-api container; falls back to the host uv environment (CI, no container).
export default function resetTrial(): void {
  try {
    execFileSync("docker", ["exec", "cyrkil-core-api", "python", "-m", "app.seed.reset_trial"], {
      stdio: "inherit",
    });
    return;
  } catch {
    console.warn("docker exec cyrkil-core-api failed; resetting via host uv instead");
  }
  const repoRoot = path.resolve(__dirname, "..", "..");
  execFileSync(
    "uv",
    ["run", "--project", "services/core-api", "python", "-m", "app.seed.reset_trial"],
    { cwd: repoRoot, stdio: "inherit" }
  );
}
