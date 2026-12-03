import { expect, test } from "@playwright/test";
import { bff, expectClean, monitor, SEED_REF, SEED_TENDER_ID } from "./helpers";

// The seed tender is the only record a spec can rely on; it is put back even if a step fails.
test.afterEach(async ({ page }) => {
  expect((await page.request.post(`/api/bff/tenders/${SEED_TENDER_ID}/restore`)).status()).toBe(200);
});

test("remove a tender from the list, undo, remove again and restore it", async ({ page }) => {
  const m = monitor(page);
  const row = page.getByTestId(`tender-row-${SEED_REF}`);
  const toggle = page.getByTestId("show-removed-toggle");

  async function remove(reason?: string) {
    await row.getByTestId("tender-remove-btn").click();
    if (reason) await page.getByRole("textbox", { name: "Reason (optional)" }).fill(reason);
    const sent = page.waitForRequest(`**/api/bff/tenders/${SEED_TENDER_ID}/archive`);
    await page.getByTestId("tender-remove-confirm").click();
    if (reason) expect((await sent).postDataJSON()).toEqual({ reason });
    await expect(page.getByTestId("tender-removed-notice")).toBeVisible();
    await expect(row).toHaveCount(0);
  }

  await test.step("removed with a reason, then Undo", async () => {
    await page.goto("/?view=tenders");
    await expect(row).toBeVisible();
    await remove("E2E: not our sector");
    await page.getByTestId("tender-undo-btn").click();
    await expect(row).toBeVisible();
    await expect(page.getByTestId("tender-removed-notice")).toHaveCount(0);
  });

  await test.step("removed again, found under removed tenders and restored", async () => {
    await remove();
    await toggle.click();
    await expect(row).toBeVisible();
    await row.getByTestId("tender-restore-btn").click();
    await expect(row).toHaveCount(0);
    await toggle.click();
    await expect(row).toBeVisible();
  });

  await test.step("from the workspace: marked in the switcher, callout restores it", async () => {
    await page.goto("/?view=workspace");
    const switcher = page.getByTestId("workspace-tender-select");
    await expect(switcher).toHaveValue(SEED_TENDER_ID);
    await page.getByTestId("tender-remove-btn").click();
    const archived = page.waitForResponse(bff(`/api/bff/tenders/${SEED_TENDER_ID}/archive`, "POST"));
    await page.getByTestId("tender-remove-confirm").click();
    expect((await archived).status()).toBe(200);
    await expect(page.getByTestId("tender-archived")).toBeVisible();
    await expect(page).toHaveURL(new RegExp(`tender=${SEED_TENDER_ID}`));
    await expect(switcher).toHaveValue(SEED_TENDER_ID);
    await expect(switcher.locator("option:checked")).toContainText("[Removed]");
    await expect(page.getByTestId("workspace-next-step")).toHaveCount(0);

    await page.getByTestId("tender-restore-btn").click();
    await expect(page.getByTestId("tender-archived")).toHaveCount(0);
    await expect(page.getByTestId("workspace-next-step")).toBeVisible();
    await expect(switcher.locator("option:checked")).not.toContainText("[Removed]");
  });

  expectClean(m);
});
