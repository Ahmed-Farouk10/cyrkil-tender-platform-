import { expect, test } from "@playwright/test";
import { expectClean, monitor } from "./helpers";

test("country map selects a country with mouse and keyboard", async ({ page }) => {
  const m = monitor(page);
  await page.goto("/?view=countries");
  await expect(page.getByTestId("country-filter")).toBeVisible();
  const france = page.getByTestId("map-country-FR");
  const map = page.getByTestId("world-map").locator("svg");
  await map.hover();
  await page.mouse.wheel(0, -120);
  await expect(map.locator("g").first()).not.toHaveAttribute("transform", "translate(0,0) scale(1)");
  await page.getByRole("button", { name: "Reset map" }).click();
  await france.focus();
  await expect(france).toBeFocused();
  await expect(france).toHaveAccessibleName(/France/);
  await france.press("Enter");
  await expect(page).toHaveURL(/country=FR/);
  await expect(page.getByTestId("country-coverage")).toBeVisible();
  await page.goto("/?view=countries");
  await page.getByTestId("map-country-US").click();
  await expect(page).toHaveURL(/country=US/);
  expectClean(m);
});

test("network buyer node opens its sourced panel", async ({ page }) => {
  const m = monitor(page);
  // A clearly named UI fixture; real repository and RLS behavior are tested with PostgreSQL.
  const node = { id: "buyer:11111111-1111-4111-8111-111111111111", kind: "BUYER", label: "TEST-Network buyer", count: 1 };
  const record = { id: "tender:22222222-2222-4222-8222-222222222222", kind: "TENDER", label: "TEST-Network tender", tender_id: null, buyer: node.label, country: "FR", cpv: null, winner: null, currency: null, value: null, date: null, party_name: null, sanctions: null, coverage: [], certificates: [], missing: [] };
  await page.route("**/api/bff/network**", async (route) => {
    const detail = new URL(route.request().url()).pathname.includes("/nodes/");
    await route.fulfill({ json: detail ? { node, records: [record], metrics: [{ kind: "records", value: "1", currency: null, label: null, source_ids: [record.id] }], truncated: false } : { nodes: [node], edges: [], record_count: 1, truncated: false } });
  });
  await page.goto("/?view=network");
  const buyer = page.getByTestId("network-node-buyer");
  await buyer.focus();
  await buyer.press("Enter");
  await expect(page.getByTestId("network-detail")).toContainText(node.label);
  await page.getByRole("button", { name: /Source records.*1/ }).click();
  await expect(page.getByTestId("network-source-records")).toContainText(record.label);
  expect(m.notFound).toEqual([]);
  expectClean(m);
});
