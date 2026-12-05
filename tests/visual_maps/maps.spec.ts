import { expect, test } from "@playwright/test";
import path from "node:path";
import { mkdirSync } from "node:fs";
import { SEED_TENDER_ID } from "../e2e/helpers";
const directory = path.resolve(__dirname, "../../docs/screenshots/maps-network");

test("map and graph visual checks at mobile and desktop sizes", async ({ page, request }) => {
  // Only run against a local, disposable stack. These fixtures must never enter production.
  expect(new URL(process.env.BASE_URL!).hostname).toMatch(/^(localhost|127\.0\.0\.1)$/);
  const core = process.env.CORE_API_URL!;
  const headers = { "X-Tenant-ID": "11111111-1111-4111-8111-111111111101", "X-Actor-ID": "11111111-1111-4111-8111-000000000001", "Idempotency-Key": crypto.randomUUID() };
  const imported = await request.post(`${core}/api/v1/tenders/import`, { headers, data: {
    external_ref: "TEST-Visual-BOAMP-26-64087", source_portal: "BOAMP_FR", title: "Enlèvement et traitement des déchets issus d'un dépôt sauvage", buyer_name: "Ville de Drancy", buyer_country: "FR", official_source_url: "https://www.boamp.fr/pages/avis/?q=idweb:26-64087",
  } });
  expect(imported.ok(), await imported.text()).toBeTruthy();
  const existing = await request.get(`${core}/api/v1/tenders/${SEED_TENDER_ID}/supply-options`, { headers });
  const existingId = (await existing.json()).options.find((row: { option: { id: string; label: string } }) => row.option.label === "TEST ONLY · Route estimate")?.option.id;
  const option = existingId ? null : await request.post(`${core}/api/v1/tenders/${SEED_TENDER_ID}/supply-options`, { headers: { ...headers, "Idempotency-Key": crypto.randomUUID() }, data: {
    label: "TEST ONLY · Route estimate", origin_country: "DE", currency: "EUR", basis: "ESTIMATE", transit_days: 30, cost_lines: [{ kind: "FREIGHT", amount: "1200.00", note: "Local test fixture, not a commercial quote" }],
  } });
  if (option) expect(option.ok(), await option.text()).toBeTruthy();
  const optionId = existingId ?? (await option!.json()).id;
  const route = await request.put(`${core}/api/v1/tenders/${SEED_TENDER_ID}/supply-options/${optionId}/route`, { headers: { ...headers, "Idempotency-Key": crypto.randomUUID() }, data: {
    customs_treatment: "UNKNOWN", treatment_source: null, legs: [{ from_point: "DEHAM", to_point: "NLRTM", mode: "SEA", transit_days: 30, clearance_days: null, storage_days: null, distance_km: null, note: "Local test fixture only" }],
  } });
  expect(route.ok(), await route.text()).toBeTruthy();
  mkdirSync(directory, { recursive: true });
  for (const width of [375, 1440]) for (const theme of ["light", "dark"]) {
    await page.setViewportSize({ width, height: 1000 });
    await page.addInitScript((value) => localStorage.setItem("cyrkil_theme", value), theme);
    for (const [name, url, selector] of [
      ["countries", "/?view=countries", "world-map"],
      ["routes", `/?view=workspace&tender=${SEED_TENDER_ID}`, "supply-route-map"],
      ["network", "/?view=network", "relationship-graph"],
    ]) {
      await page.goto(url);
      // Exclude development-only chrome from both layout checks and captures.
      await page.addStyleTag({ content: "nextjs-portal { display: none !important; }" });
      const chart = page.getByTestId(selector);
      await expect(chart).toBeVisible();
      await expect(page.getByTestId("signed-in-user")).toHaveAttribute("data-actor", "admin");
      if (name === "countries") await expect(chart.locator("p").first()).not.toContainText("Not recorded");
      if (name === "network") await expect(page.getByTestId("network-node-buyer")).toBeVisible();
      await chart.scrollIntoViewIfNeeded();
      await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBeTruthy();
      await page.screenshot({ path: path.join(directory, `${name}-${width}-${theme}.png`), animations: "disabled", style: "nextjs-portal { display: none !important; }" });
    }
  }
});
