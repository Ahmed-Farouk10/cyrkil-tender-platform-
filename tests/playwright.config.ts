import { defineConfig, devices } from "@playwright/test";

// Runs against the live docker compose stack (docker compose --profile app up -d --build).
export default defineConfig({
  testDir: "./e2e",
  timeout: 120_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [["list"], ["html", { open: "never" }]],
  globalSetup: "./e2e/reset-trial.ts",
  globalTeardown: "./e2e/reset-trial.ts",
  use: {
    baseURL: process.env.BASE_URL ?? process.env.WEB_URL ?? "http://127.0.0.1:3000",
    // Set for the Basic-Auth-protected Vercel deployment; unset for local runs.
    httpCredentials: process.env.BASIC_AUTH_USER
      ? { username: process.env.BASIC_AUTH_USER, password: process.env.BASIC_AUTH_PASSWORD ?? "" }
      : undefined,
    extraHTTPHeaders: process.env.BASIC_AUTH_USER
      ? {
          Authorization: `Basic ${Buffer.from(
            `${process.env.BASIC_AUTH_USER}:${process.env.BASIC_AUTH_PASSWORD ?? ""}`,
            "utf8"
          ).toString("base64")}`,
        }
      : undefined,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
});
