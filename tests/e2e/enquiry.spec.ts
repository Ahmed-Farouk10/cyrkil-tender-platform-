import { expect, test } from "@playwright/test";
import { bff, expectClean, monitor, SEED_TENDER_ID } from "./helpers";
import resetTrial from "./reset-trial";

test.beforeAll(resetTrial);
test.afterAll(resetTrial);

test("enquiry drafter: pick a clause, save, see it in the saved list", async ({ page }) => {
  const m = monitor(page);
  const question = `E2E enquiry ${Date.now()}: please confirm the motor efficiency class.`;
  const panel = page.getByTestId("enquiry-drafter-panel");
  const saved = page.getByTestId("saved-enquiries-list");

  await page.goto(`/?view=governance&tender=${SEED_TENDER_ID}`);
  await page.getByTestId("open-enquiry-modal-btn").click();
  const dialog = panel.getByRole("dialog");
  const select = dialog.getByTestId("enquiry-clause-select");
  await expect(select).toBeVisible();
  await expect(dialog.locator("input"), "no free-text clause UUID field").toHaveCount(0);

  // Pick the last clause so the choice differs from the preselected first one.
  const option = select.locator("option").last();
  const clauseId = (await option.getAttribute("value"))!;
  const clauseRef = (await option.innerText()).split(" — ")[0];
  await select.selectOption(clauseId);
  await dialog.getByRole("textbox").fill(question);

  const done = page.waitForResponse(bff("/enquiries", "POST"));
  await dialog.getByTestId("submit-enquiry-btn").click();
  const res = await done;
  expect(res.ok()).toBe(true);
  expect(res.request().postDataJSON()).toMatchObject({ clause_id: clauseId, draft_question: question });

  await expect(page.getByTestId("enquiry-saved-card")).toContainText(question);
  const item = saved.getByRole("listitem").filter({ hasText: question });
  await expect(item).toContainText(clauseRef);

  await page.reload();
  await expect(item).toContainText(clauseRef);
  expectClean(m);
});
