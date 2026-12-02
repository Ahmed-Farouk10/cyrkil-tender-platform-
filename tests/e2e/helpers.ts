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

export async function switchActor(page: Page, key: string): Promise<void> {
  const select = page.getByTestId("actor-select");
  if ((await select.inputValue()) === key) return;
  const switched = page.waitForResponse(bff("/api/bff/actor", "POST"));
  await select.selectOption(key);
  expect((await switched).status()).toBe(200);
  await expect(select).toHaveValue(key);
  await expect(select).toBeEnabled();
}
