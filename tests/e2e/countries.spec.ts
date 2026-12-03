import { expect, test } from "@playwright/test";
import { expectClean, monitor } from "./helpers";

test("countries: pick a country, see its coverage, sources and reasons; open from Search", async ({ page }) => {
  const m = monitor(page);
  await page.goto("/?view=countries");
  await page.getByTestId("country-filter").fill("Saudi");
  await page.getByTestId("country-row-SA").click();

  await expect(page).toHaveURL(/view=countries&country=SA/);
  await expect(page.getByTestId("country-coverage")).toContainText("Not covered yet");
  const etimad = page.getByTestId("source-ETIMAD");
  await expect(etimad).toContainText("Not connected");
  await expect(etimad).toContainText("registered suppliers");
  await expect(page.getByTestId("source-ARAMCO")).toBeVisible();

  await page.getByTestId("country-select").selectOption("FR");
  await expect(page).toHaveURL(/country=FR/);
  await expect(page.getByTestId("country-coverage")).toContainText("National portal connected");
  await expect(page.getByTestId("source-BOAMP_FR")).toContainText("Connected");
  await expect(page.getByTestId("source-updated-BOAMP_FR")).toBeVisible();

  await page.goto("/?view=search");
  await page.getByTestId("sources-coverage").locator("summary").click();
  await page.getByTestId("coverage-by-country-link").click();
  await expect(page).toHaveURL(/view=countries/);
  // Live portals may be unreachable from CI; that is reported in the page, never as a 5xx.
  expectClean(m);
});
