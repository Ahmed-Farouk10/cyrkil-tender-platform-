import { expect, type Page, type Response } from "@playwright/test";

export const SEED_TENDER_ID = "33333333-3333-4333-8333-333333333301";
export const SEED_REF = "TED-2026-418920";

const BACKEND_PORTS = new Set(["8000", "8001", "8002", "8003"]);

export type Monitor = { consoleErrors: string[]; serverErrors: string[]; notFound: string[]; backendCalls: string[] };

export function monitor(page: Page): Monitor {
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

/** No backend leaks, no 5xx, and no console errors other than the deliberately provoked ones. */
export function expectClean(m: Monitor, allowedConsole?: RegExp): void {
  expect(m.backendCalls, "browser must only talk to /api/bff/*").toEqual([]);
  expect(m.serverErrors, "HTTP 5xx").toEqual([]);
  expect(m.consoleErrors.filter((e) => !allowedConsole?.test(e)), "console errors").toEqual([]);
}

export const bff =(fragment: string, method: string) => (res: Response) =>
  res.url().includes(fragment) && res.request().method() === method;

/** Per-user passwords of the web server under test (the same value the server has). */
export const USER_PASSWORDS: Record<string, string> = JSON.parse(process.env.DEMO_USER_PASSWORDS || "{}");

/** Signs out, signs in as `key`, then reloads the current URL. */
export async function switchActor(page: Page, key: string): Promise<void> {
  const user = page.getByTestId("signed-in-user");
  await expect(user).toBeVisible();
  if ((await user.getAttribute("data-actor")) === key) return;
  const password = USER_PASSWORDS[key];
  expect(password, `DEMO_USER_PASSWORDS has no password for ${key}`).toBeTruthy();
  // Through the API, not the form: with the admin Basic header set, /login redirects away.
  expect((await page.request.post("/api/auth/logout")).status()).toBe(200);
  const login = await page.request.post("/api/auth/login", { data: { username: key, password } });
  expect(login.status(), `sign in as ${key}`).toBe(200);
  await page.reload();
  await expect(user).toHaveAttribute("data-actor", key);
}

/**
 * Uploads a small real text file as the evidence for a missing-items confirm, and waits for it to be listed.
 * The server hashes the stored bytes before approval, so the file must be a real upload.
 */
export async function uploadEvidence(page: Page, sectionKey: string): Promise<void> {
  const uploaded = page.waitForResponse((res) =>
    res.request().method() === "POST" && res.url().includes("/documents") && res.status() === 200
  );
  await page.getByTestId(`evidence-file-${sectionKey}`).setInputFiles({
    name: "freight-quote-exw.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("Confirmed freight quote for EXW option. Valid to 2027-03-31.\n"),
  });
  expect((await uploaded).status()).toBe(200);
  await expect(page.getByTestId(`evidence-list-${sectionKey}`)).toContainText("freight-quote-exw.txt");
}
