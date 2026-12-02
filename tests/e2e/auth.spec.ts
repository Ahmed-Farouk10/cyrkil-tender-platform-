import { expect, test, type Page } from "@playwright/test";
import { expectClean, monitor } from "./helpers";

const USER = process.env.BASIC_AUTH_USER ?? "";
const PASSWORD = process.env.BASIC_AUTH_PASSWORD ?? "";
// Chrome logging the deliberately wrong password.
const EXPECTED_401_CONSOLE = /status of 401/;

// Drop the config's Basic header and credentials: these tests are an anonymous browser.
test.use({ extraHTTPHeaders: {}, httpCredentials: { username: "", password: "" } });

test.skip(
  !USER || !PASSWORD,
  "auth is off: set BASIC_AUTH_USER and BASIC_AUTH_PASSWORD to match an auth-enabled web server"
);

async function signIn(page: Page, password = PASSWORD): Promise<void> {
  await page.getByLabel("Username").fill(USER);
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
