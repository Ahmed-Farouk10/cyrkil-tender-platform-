import { expect, test, type Page, type Response } from "@playwright/test";

/**
 * Permanent CYRKIL walkthrough (Gates G1–G7) against the live stack on http://127.0.0.1:3000.
 * globalSetup/globalTeardown reset TED-2026-418920 to the v1 baseline.
 */

const BACKEND_PORTS = new Set(["8000", "8001", "8002", "8003"]);
const SEED_TENDER_ID = "33333333-3333-4333-8333-333333333301";
const SECTION_KEYS = ["TECHNICAL_OFFER", "SUPPLIER_SELECTION", "FINANCIAL_OFFER", "ADMINISTRATIVE_FILE"];
const SECTION_APPROVERS: Record<string, string> = {
  TECHNICAL_OFFER: "claire",
  SUPPLIER_SELECTION: "claire",
  FINANCIAL_OFFER: "karim",
  ADMINISTRATIVE_FILE: "jeanluc",
};
// The only console error the walkthrough is allowed: Chrome logging the deliberate 409 export block
// (HTTP/1.1 prints "409 (Conflict)"; HTTP/2 on Vercel omits reason phrase and prints "409 ()").
const EXPECTED_409_CONSOLE = /status of 409 \((Conflict)?\)/;

type Monitor = { consoleErrors: string[]; serverErrors: string[]; notFound: string[]; backendCalls: string[] };

function monitor(page: Page): Monitor {
  const m: Monitor = { consoleErrors: [], serverErrors: [], notFound: [], backendCalls: [] };
  page.on("console", (msg) => {
    if (msg.type() === "error") m.consoleErrors.push(msg.text());
  });
  page.on("pageerror", (err) => m.consoleErrors.push(`pageerror: ${err.message}`));
  page.on("request", (req) => {
    const url = new URL(req.url());
    if (BACKEND_PORTS.has(url.port)) m.backendCalls.push(req.url());
  });
  page.on("response", (res) => {
    if (res.status() >= 500) m.serverErrors.push(`${res.status()} ${res.url()}`);
    if (res.status() === 404) m.notFound.push(res.url());
  });
  return m;
}

const bff = (fragment: string, method: string) => (res: Response) =>
  res.url().includes(fragment) && res.request().method() === method;

async function switchActor(page: Page, key: string): Promise<void> {
  const select = page.getByTestId("actor-select");
  if ((await select.inputValue()) === key) return;
  const switched = page.waitForResponse(bff("/api/bff/actor", "POST"));
  await select.selectOption(key);
  expect((await switched).status()).toBe(200);
  await expect(select).toHaveValue(key);
  await expect(select).toBeEnabled();
}

async function approveSection(page: Page, key: string): Promise<void> {
  const section = page.getByTestId(`bid-section-${key}`);
  const submit = page.getByTestId(`submit-review-${key}`);
  if (await submit.isVisible()) {
    await submit.click();
    await expect(section.getByText("IN_REVIEW", { exact: true })).toBeVisible();
  }
  const approve = page.getByTestId(`approve-section-${key}`);
  if (await approve.isVisible()) {
    await switchActor(page, SECTION_APPROVERS[key]);
    const hasMissingItems = (await section.getByText("No missing items").count()) === 0;
    const done = page.waitForResponse(bff(`/bid-sections/`, "POST"));
    await approve.click();
    if (hasMissingItems) await page.getByTestId(`confirm-approve-${key}`).click();
    expect((await done).status()).toBe(200);
  }
  await expect(section.getByText("APPROVED", { exact: true })).toBeVisible();
}

test("CYRKIL tender lifecycle: v1 approve → Addendum v2 → 409 block → re-approve → export → vault → market", async ({ page }) => {
  const m = monitor(page);

  await test.step("initial v1 load is clean", async () => {
    await page.goto(`/?tender=${SEED_TENDER_ID}`);
    await expect(page.getByTestId("readiness-recommendation")).toBeVisible();
    await expect(page.getByTestId("ingest-addendum-btn")).toBeVisible();
    await expect(page.getByText("SIMULATED TRIAL SEED").first()).toBeVisible();
    await page.waitForTimeout(1_000); // let trailing panel fetches settle (SSE keeps the network busy)
    expect(m.consoleErrors, "console errors on v1 load").toEqual([]);
    expect(m.serverErrors, "HTTP 5xx on v1 load").toEqual([]);
    expect(m.notFound, "unexpected 404s on v1 load").toEqual([]);
  });

  await test.step("dark/light ◐ toggle", async () => {
    const html = page.locator("html");
    const toggle = page.getByTestId("theme-toggle");
    await expect(html).toHaveAttribute("data-theme", "dark");
    await expect(toggle).toHaveText("◐");
    await toggle.click();
    await expect(html).toHaveAttribute("data-theme", "light");
    await expect(toggle).toHaveText("◑");
    await toggle.click();
    await expect(html).toHaveAttribute("data-theme", "dark");
  });

  await test.step("EN/FR toggle", async () => {
    const lang = page.getByTestId("lang-toggle");
    await expect(lang).toHaveText("EN / FR");
    await lang.click();
    await expect(lang).toHaveText("FR / EN");
    await expect(page.getByTestId("nav-workspace")).toContainText("Espace Appel d'Offres");
    await lang.click();
    await expect(page.getByTestId("nav-workspace")).toContainText("Tender Workspace");
  });

  await test.step("approve all bid sections on v1", async () => {
    await page.getByTestId("nav-governance").click();
    await expect(page.getByTestId("bid-section-board")).toBeVisible();
    for (const key of SECTION_KEYS) await approveSection(page, key);
  });

  await test.step("ingest official Addendum v2 (COR1)", async () => {
    await page.getByTestId("nav-workspace").click();
    const ingested = page.waitForResponse(bff("/addenda/ingest", "POST"));
    await page.getByTestId("ingest-addendum-btn").click();
    const res = await ingested;
    expect(res.status()).toBe(200);
    expect((await res.json()).tender_status).toBe("NEEDS_REAPPROVAL");
  });

  await test.step("HydroForge flips NON_COMPLIANT, AquaCore stays COMPLIANT", async () => {
    await page.getByTestId("nav-sourcing").click();
    const cards = page.locator('[data-testid^="supplier-card-"]');
    await expect(cards.filter({ hasText: "HydroForge" }).getByText("NON_COMPLIANT", { exact: true })).toBeVisible();
    await expect(cards.filter({ hasText: "AquaCore" }).getByText("COMPLIANT", { exact: true })).toBeVisible();
  });

  await test.step("official export is blocked with 409 card", async () => {
    await page.getByTestId("nav-governance").click();
    await switchActor(page, "jeanluc");
    const exported = page.waitForResponse(bff("/bids/export", "POST"));
    await page.getByTestId("export-official-btn").click();
    expect((await exported).status()).toBe(409);
    const blocked = page.getByTestId("export-blocked-card");
    await expect(blocked).toBeVisible();
    await expect(blocked).toContainText("STALE_VERSION_APPROVAL_BLOCKED · v2");
  });

  await test.step("re-approve affected sections on v2", async () => {
    for (const key of SECTION_KEYS) await approveSection(page, key);
  });

  await test.step("official export unlocks (200 OK)", async () => {
    await switchActor(page, "jeanluc");
    const exported = page.waitForResponse(bff("/bids/export", "POST"));
    await page.getByTestId("export-official-btn").click();
    expect((await exported).status()).toBe(200);
    const success = page.getByTestId("export-success-card");
    await expect(success).toBeVisible();
    await expect(success).toContainText("Tender v2");
  });

  await test.step("Evidence Vault SHA-256 chain verifies", async () => {
    await page.getByTestId("verify-chain-btn").click();
    await expect(page.getByTestId("chain-verified-badge")).toContainText("valid=True");
    await expect(page.getByTestId("chain-broken-badge")).toHaveCount(0);
  });

  await test.step("Market Intelligence keeps demand, awards and inference apart", async () => {
    await page.getByTestId("nav-market").click();
    const demand = page.getByTestId("market-demand-panel");
    await expect(demand).toContainText("Qty requested in tenders");
    await expect(demand).toContainText("Qty proven awarded");

    const awards = page.getByTestId("market-awards-panel");
    await expect(awards).toBeVisible();
    const unpublished = page.getByTestId("award-SIM-AWD-2025-0014");
    await expect(unpublished).toContainText("Award reasons not published");
    await expect(unpublished).toContainText("Analytical inference — not an official reason");
    const official = page.getByTestId("award-SIM-AWD-2023-0001");
    await expect(official).toBeVisible();
    await expect(official).not.toContainText("Award reasons not published");
    await expect(official).not.toContainText("Analytical inference");
  });

  await test.step("no backend leaks, no 5xx, only the expected 409 console error", async () => {
    expect(m.backendCalls, "browser must only talk to /api/bff/*").toEqual([]);
    expect(m.serverErrors).toEqual([]);
    expect(m.consoleErrors.filter((e) => !EXPECTED_409_CONSOLE.test(e))).toEqual([]);
  });
});
