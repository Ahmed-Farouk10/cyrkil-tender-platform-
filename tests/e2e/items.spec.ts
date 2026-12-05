import path from "node:path";
import { expect, test } from "@playwright/test";
import { bff, expectClean, monitor, SEED_TENDER_ID } from "./helpers";
import resetTrial from "./reset-trial";

// Uploading and confirming change the seed tender; the reset removes both even if a step fails.
test.afterAll(() => resetTrial());

test("seed items, upload a document, review the citations and confirm an item", async ({ page }) => {
  const m = monitor(page);
  const panel = page.getByTestId("items-panel");
  const uploaded = panel.getByTestId("item-row-DOCUMENT");
  const drawer = page.getByTestId("item-drawer");

  await test.step("the seed tender shows its item", async () => {
    // The delivery place is part of the readiness facts on the Overview tab.
    await page.goto(`/?view=workspace&tender=${SEED_TENDER_ID}&wtab=overview`);
    await expect(page.getByTestId("delivery-place")).toBeVisible();
    await page.getByTestId("workspace-tab-items").click();
    const seed = panel.getByTestId("item-row-SEED");
    await expect(seed).toContainText("LOT1-ITEM-01");
    await expect(seed).toContainText("45");
    await expect(seed).toContainText("ISO 9001:2015");
  });

  await test.step("a TXT document yields items waiting for review", async () => {
    await page.getByTestId("item-document-input").setInputFiles(path.join(__dirname, "..", "fixtures", "items_tender.txt"));
    const stored = page.waitForResponse(bff(`/api/bff/tenders/${SEED_TENDER_ID}/documents`, "POST"));
    await page.getByTestId("item-document-upload").click();
    expect((await stored).status()).toBe(200);
    await expect(uploaded).toHaveCount(2);
    for (const row of await uploaded.all()) {
      await expect(row.getByTestId("item-status").locator("[data-code]")).toHaveText("NEEDS_REVIEW");
      await expect(row).toContainText("(proposed)");
    }
  });

  const pump = uploaded.filter({ hasText: "Submersible sewage pump" });

  await test.step("citations are shown word for word", async () => {
    await pump.getByTestId("item-evidence").click();
    await expect(drawer.getByTestId("item-citation").first()).toContainText("Item 1: Submersible sewage pump");
    await expect(drawer.getByTestId("item-compliance").first()).toBeVisible();
    await drawer.getByTestId("item-match").click();
    await expect(drawer).toContainText("Why it matched");
    await page.keyboard.press("Escape");
    await expect(drawer).toBeHidden(); // the closed <dialog> stays in the DOM
  });

  await test.step("a person confirms; the certificate now counts in compliance", async () => {
    const confirmed = page.waitForResponse(bff("/confirm", "POST"));
    await pump.getByTestId("item-confirm").click();
    expect((await confirmed).status()).toBe(200);
    await expect(pump.getByTestId("item-status").locator("[data-code]")).toHaveText("VERIFIED");
    await expect(pump).not.toContainText("(proposed)");
    await pump.getByTestId("item-evidence").click();
    const compliance = drawer.getByTestId("item-compliance");
    await expect(compliance.first()).toBeVisible();
    await expect(compliance.locator('[data-code="NOT_ASSESSED"]')).toHaveCount(0);
  });

  expectClean(m);
});
