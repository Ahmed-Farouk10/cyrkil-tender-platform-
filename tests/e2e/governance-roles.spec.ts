import { expect, test } from "@playwright/test";
import { bff, expectClean, monitor, SEED_TENDER_ID, switchActor, uploadEvidence } from "./helpers";
import resetTrial from "./reset-trial";

// The v1 baseline has FINANCIAL_OFFER IN_REVIEW with one missing item; this spec approves it.
test.beforeAll(resetTrial);
test.afterAll(resetTrial);

const MISSING_ITEM = "Confirmed freight quote for EXW option";
// Chrome logging the deliberate role refusals.
const EXPECTED_403_CONSOLE = /status of 403/;

test("role-gated approval, missing-items confirm and signatory-only export", async ({ page }) => {
  const m = monitor(page);
  const transitions: string[] = [];
  page.on("request", (req) => {
    if (req.method() === "POST" && req.url().includes("/bid-sections/")) transitions.push(req.url());
  });

  const section = page.getByTestId("bid-section-FINANCIAL_OFFER");
  const approve = page.getByTestId("approve-section-FINANCIAL_OFFER");
  const confirmPanel = page.getByTestId("confirm-panel-FINANCIAL_OFFER");
  const confirm = page.getByTestId("confirm-approve-FINANCIAL_OFFER");

  await page.goto(`/?view=governance&tender=${SEED_TENDER_ID}`);
  await expect(section.getByText("IN_REVIEW", { exact: true })).toBeVisible();

  await test.step("Ahmed is refused with the required role named", async () => {
    await switchActor(page, "ahmed");
    await approve.click();
    await uploadEvidence(page, "FINANCIAL_OFFER");
    const done = page.waitForResponse(bff("/bid-sections/", "POST"));
    await confirm.click();
    expect((await done).status()).toBe(403);
    const error = section.getByTestId("section-transition-error");
    await expect(error).toContainText("Not permitted (HTTP 403)");
    await expect(error).toContainText("Required role: Commercial lead");
    await expect(section.getByText("IN_REVIEW", { exact: true })).toBeVisible();
  });

  await test.step("missing items are listed; Cancel sends nothing", async () => {
    await switchActor(page, "karim");
    const before = transitions.length;
    await approve.click();
    await expect(confirmPanel.getByRole("listitem")).toHaveText([MISSING_ITEM]);
    await confirmPanel.getByRole("button", { name: "Cancel" }).click();
    await expect(confirmPanel).toHaveCount(0);
    await page.waitForTimeout(1_000); // give a wrongly fired POST time to show up
    expect(transitions.length, "no POST after Cancel").toBe(before);
  });

  await test.step("confirm sends the approval and Karim succeeds", async () => {
    const before = transitions.length;
    await approve.click();
    await expect(confirmPanel).toBeVisible();
    expect(transitions.length, "no POST before confirm").toBe(before);
    await uploadEvidence(page, "FINANCIAL_OFFER");
    const done = page.waitForResponse(bff("/bid-sections/", "POST"));
    await confirm.click();
    const res = await done;
    expect(res.status()).toBe(200);
    expect(res.request().postDataJSON()).toMatchObject({ target_status: "APPROVED", clear_missing_items: true });
    expect(res.request().postDataJSON().evidence_document_ids).toHaveLength(1);
    await expect(section.getByText("APPROVED", { exact: true })).toBeVisible();
  });

  await test.step("official export as a non-signatory is signatory-only", async () => {
    await expect(page.getByTestId("export-role-note")).toContainText("Only the authorized signatory can export");
    // The page blocks export while sections are open; the server must refuse it on its own too.
    await expect(page.getByTestId("export-official-btn")).toHaveAttribute("aria-disabled", "true");
    const exported = await page.request.post(`/api/bff/tenders/${SEED_TENDER_ID}/bids/export`, {
      data: { draft_preview: false },
    });
    expect(exported.status()).toBe(403);
    expect((await exported.json()).detail.required_roles).toEqual(["AUTHORIZED_SIGNATORY"]);
    await expect(page.getByTestId("export-success-card")).toHaveCount(0);
  });

  expectClean(m, EXPECTED_403_CONSOLE);
});
