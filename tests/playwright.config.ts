import { defineConfig, devices } from "@playwright/test";

// Runs against the live docker compose stack (docker compose --profile app up -d --build), with sign-in
// on: export the web server's DEMO_USER_PASSWORDS (JSON) and BASIC_AUTH_USER/PASSWORD. Specs start as
// the admin (signatory, Basic header) until they sign in as a user.
if (!process.env.DEMO_USER_PASSWORDS || !process.env.BASIC_AUTH_USER || !process.env.BASIC_AUTH_PASSWORD) {
  throw new Error("Set DEMO_USER_PASSWORDS, BASIC_AUTH_USER and BASIC_AUTH_PASSWORD (docs/RUNBOOK.md)");
}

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
    // The admin login.
    httpCredentials: { username: process.env.BASIC_AUTH_USER, password: process.env.BASIC_AUTH_PASSWORD },
    extraHTTPHeaders: {
      Authorization: `Basic ${Buffer.from(
        `${process.env.BASIC_AUTH_USER}:${process.env.BASIC_AUTH_PASSWORD}`,
        "utf8"
      ).toString("base64")}`,
    },
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
});
