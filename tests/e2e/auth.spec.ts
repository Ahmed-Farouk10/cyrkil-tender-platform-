import { expect, test, type Page } from "@playwright/test";
import { expectClean, monitor, SEED_TENDER_ID, USER_PASSWORDS } from "./helpers";
import resetTrial from "./reset-trial";

const USER = "ahmed";
const PASSWORD = USER_PASSWORDS[USER] ?? "";
const ADMIN_USER = process.env.BASIC_AUTH_USER ?? "";
const ADMIN_PASSWORD = process.env.BASIC_AUTH_PASSWORD ?? "";
// Chrome logging the deliberately wrong password.
const EXPECTED_401_CONSOLE = /status of 401/;

// Drop the config's Basic header and credentials: these tests are an anonymous browser.
test.use({ extraHTTPHeaders: {}, httpCredentials: { username: "", password: "" } });

// Removes the users these specs create.
test.afterAll(resetTrial);

async function signIn(page: Page, password = PASSWORD, user = USER): Promise<void> {
  await page.getByLabel("Username").fill(user);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByTestId("login-submit").click();
}

const path = (page: Page) => {
  const url = new URL(page.url());
  return url.pathname + url.search;
};

test("unauthenticated browser goes to /login; wrong password errors; correct login lands on Tenders", async ({ page }) => {
  const m = monitor(page);

  await test.step("redirected to /login", async () => {
    await page.goto("/");
    await expect(page.getByTestId("login-submit")).toBeVisible();
    expect(path(page)).toBe("/login");
  });

  await test.step("wrong password shows the error", async () => {
    await signIn(page, `${PASSWORD}-wrong`);
    await expect(page.getByRole("alert").filter({ hasText: "Invalid username or password." })).toBeVisible();
    expect(path(page)).toBe("/login");
  });

  await test.step("correct login lands on the Tenders home", async () => {
    await signIn(page);
    await expect(page.getByTestId("tender-list-view")).toBeVisible();
    expect(path(page)).toBe("/");
    await expect(page.getByTestId("signed-in-user")).toContainText("Ahmed Mansour (Technical bid lead)");
    await expect(page.getByTestId("actor-select")).toHaveCount(0);
  });

  expectClean(m, EXPECTED_401_CONSOLE);
});

test("a search deep link survives login", async ({ page }) => {
  const m = monitor(page);
  // The deep link auto-runs a search; keep the live portals out of an auth test.
  await page.route("**/api/bff/tenders/live-search*", (route) =>
    route.fulfill({
      json: {
        query: "water", country: "ALL", total_ted: 0, total_boamp: 0, total_worldbank: 0, total_sam: 0,
        checked_at_utc: new Date().toISOString(), items: [],
        sources: { ted: "ok", boamp: "ok", worldbank: "ok", sam: "skipped" },
      },
    })
  );

  await page.goto("/?view=search&q=water");
  await expect(page.getByTestId("login-submit")).toBeVisible();
  expect(new URL(page.url()).searchParams.get("next")).toBe("/?view=search&q=water");

  await signIn(page);
  await expect(page.getByTestId("clause-search-input")).toHaveValue("water");
  expect(path(page)).toBe("/?view=search&q=water");
  expectClean(m);
});

test("identity follows the signed session: no cookie or request can change it", async ({ page, context, baseURL }) => {
  const m = monitor(page);
  const user = page.getByTestId("signed-in-user");
  await page.goto("/login");
  await signIn(page, USER_PASSWORDS.karim, "karim");
  await expect(user).toContainText("Karim Benali (Commercial lead)");
  await expect(page.getByTestId("users-admin-btn")).toHaveCount(0);

  await test.step("the old actor cookie and POST are dead", async () => {
    await context.addCookies([{ name: "cyrkil_demo_actor", value: "admin", url: baseURL! }]);
    expect((await page.request.post("/api/bff/actor", { data: { actor_key: "admin" } })).status()).toBe(405);
    await page.reload();
    await expect(user).toHaveAttribute("data-actor", "karim");
  });

  await test.step("karim still cannot act as the signatory", async () => {
    const exported = await page.request.post(`/api/bff/tenders/${SEED_TENDER_ID}/bids/export`, {
      data: { draft_preview: false },
    });
    expect(exported.status()).toBe(403);
    const created = await page.request.post("/api/bff/users", {
      data: { username: "test-nope", full_name: "No", email: "no@cyrkil-demo.eu", role: "AUTHORIZED_SIGNATORY", password: "not-allowed-1" },
    });
    expect(created.status()).toBe(403);
  });

  await test.step("the label is translated", async () => {
    await page.getByTestId("lang-toggle").click();
    await expect(user).toContainText("Connecté en tant que");
    await expect(user).toContainText("Karim Benali (Responsable commercial)");
    await page.getByTestId("lang-toggle").click();
  });

  await test.step("a session edited to carry another payload is rejected", async () => {
    const session = (await context.cookies()).find((c) => c.name === "cyrkil_session")!;
    const parts = session.value.split(".");
    const payload = JSON.parse(Buffer.from(parts[2], "base64url").toString("utf8"));
    parts[2] = Buffer.from(JSON.stringify({ ...payload, role: "AUTHORIZED_SIGNATORY" })).toString("base64url");
    await context.addCookies([{ ...session, value: parts.join(".") }]);
    expect((await page.request.get("/api/bff/actor")).status()).toBe(401);
    await context.addCookies([session]);
  });

  await test.step("Sign out ends the session", async () => {
    await user.click(); // the user menu
    await page.getByTestId("logout-btn").click();
    await expect(page.getByTestId("login-submit")).toBeVisible();
    expect((await page.request.get("/api/bff/actor")).status()).toBe(401);
  });

  expectClean(m, /status of 40[13]/);
});

test("the admin creates a user who can then sign in", async ({ page }) => {
  const m = monitor(page);
  const username = `test-${Date.now()}`;
  const password = `pw-${Math.random().toString(36).slice(2)}-${Date.now()}`;
  await page.goto("/login");
  await signIn(page, USER_PASSWORDS.admin, "admin");

  await page.getByTestId("signed-in-user").click();
  await page.getByTestId("users-admin-btn").click();
  await page.getByTestId("new-user-username").fill(username);
  await page.getByTestId("new-user-fullname").fill("Test Salma");
  await page.getByTestId("new-user-email").fill(`${username}@cyrkil-demo.eu`);
  await page.getByTestId("new-user-role").selectOption("COMMERCIAL_LEAD");
  await page.getByTestId("new-user-password").fill(password);
  await page.getByTestId("create-user-submit").click();
  await expect(page.getByTestId("create-user-modal").getByRole("status")).toContainText(username);
  await page.keyboard.press("Escape");

  await page.getByTestId("signed-in-user").click();
  await page.getByTestId("logout-btn").click();
  // Sign-out navigates only after its request returns; fill the login form, not the closing app page.
  await page.waitForURL("**/login");
  await signIn(page, password, username);
  const user = page.getByTestId("signed-in-user");
  await expect(user).toHaveAttribute("data-actor", username);
  await expect(user).toContainText("Test Salma (Commercial lead)");
  await expect(page.getByTestId("users-admin-btn")).toHaveCount(0);
  expectClean(m);
});

test("admin Basic auth acts as the signatory", async ({ request }) => {
  const token = Buffer.from(`${ADMIN_USER}:${ADMIN_PASSWORD}`).toString("base64");
  const res = await request.get("/api/bff/actor", { headers: { Authorization: `Basic ${token}` } });
  expect(await res.json()).toMatchObject({ key: "admin", role: "AUTHORIZED_SIGNATORY" });
});

for (const next of ["//evil.example", "/\\evil.example"]) {
  test(`open redirect is refused: next=${next} goes to /`, async ({ page, baseURL }) => {
    const m = monitor(page);
    const offSite: string[] = [];
    page.on("request", (req) => {
      if (new URL(req.url()).hostname === "evil.example") offSite.push(req.url());
    });

    await page.goto(`/login?next=${encodeURIComponent(next)}`);
    await signIn(page);
    await expect(page.getByTestId("tender-list-view")).toBeVisible();
    expect(new URL(page.url()).origin).toBe(new URL(baseURL!).origin);
    expect(path(page)).toBe("/");
    expect(offSite).toEqual([]);
    expectClean(m);
  });
}
