import { execFileSync } from "node:child_process";
import path from "node:path";

// Puts TED-2026-418920 back on the clean v1 baseline before and after the suite.
// An explicit DATABASE_ADMIN_URL (e.g. Neon, for runs against Vercel) wins and resets via host uv;
// otherwise reset the local Docker stack through the core-api container, falling back to host uv.
export default function resetTrial(): void {
  const repoRoot = path.resolve(__dirname, "..", "..");
  const viaUv = () =>
    execFileSync(
      "uv",
      ["run", "--project", "services/core-api", "python", "-m", "app.seed.reset_trial"],
      { cwd: repoRoot, stdio: "inherit" }
    );

  if (process.env.DATABASE_ADMIN_URL) {
    viaUv();
    return;
  }
  try {
    execFileSync("docker", ["exec", "cyrkil-core-api", "python", "-m", "app.seed.reset_trial"], {
      stdio: "inherit",
    });
  } catch {
    console.warn("docker exec cyrkil-core-api failed; resetting via host uv instead");
    viaUv();
  }
}
