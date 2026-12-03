// Self-check for per-user sign-in. Run from the repo root: npx tsx tests/auth_session.check.ts
import assert from "node:assert/strict";
import {
  clearLoginAttempts,
  createSessionToken,
  getSessionSecret,
  isAuthConfigured,
  LOGIN_MAX_ATTEMPTS,
  LOGIN_WINDOW_SECONDS,
  matchEnvCredentials,
  resolveRequestActor,
  SESSION_COOKIE_NAME,
  takeLoginAttempt,
  verifySessionToken,
} from "../apps/web/src/lib/authSession";
import { DEMO_ACTORS } from "../apps/web/src/lib/demoConfig";

const ENV = ["SESSION_SECRET", "CYRKIL_BFF_SECRET", "BASIC_AUTH_USER", "BASIC_AUTH_PASSWORD", "DEMO_USER_PASSWORDS", "VERCEL"];
function withEnv(values: Record<string, string>): void {
  for (const key of ENV) delete process.env[key];
  Object.assign(process.env, values);
}
const basic = (user: string, password: string) => `Basic ${Buffer.from(`${user}:${password}`).toString("base64")}`;
const resolve = (cookies: Record<string, string> = {}, authorization: string | null = null) =>
  resolveRequestActor({ cookie: (name) => cookies[name], authorization });
const session = (key: "ahmed" | "karim" | "admin", ttl?: number) => {
  const a = DEMO_ACTORS[key];
  return createSessionToken({ id: a.id, username: a.key, name: a.name, role: a.role }, ttl);
};

const PASSWORDS = { ahmed: "check-ahmed", karim: "check-karim", admin: "check-admin" };
const FULL = {
  BASIC_AUTH_USER: "check-basic",
  BASIC_AUTH_PASSWORD: "check-basic-pw",
  DEMO_USER_PASSWORDS: JSON.stringify(PASSWORDS),
};
const BASIC = basic("check-basic", "check-basic-pw");

async function main(): Promise<void> {
  withEnv(FULL);

  // Passwords
  assert.equal(matchEnvCredentials("ahmed", "check-ahmed"), "ahmed");
  assert.equal(matchEnvCredentials("Claire", "check-ahmed"), "ahmed", "alias");
  assert.equal(matchEnvCredentials("jeanluc", "check-admin"), "admin", "alias");
  assert.equal(matchEnvCredentials("karim", "check-ahmed"), null, "another user's password");
  assert.equal(matchEnvCredentials("ahmed", ""), null);
  assert.equal(matchEnvCredentials("nobody", "check-ahmed"), null);
  assert.equal(matchEnvCredentials("constructor", "check-karim"), null);
  assert.equal(matchEnvCredentials("check-basic", "check-basic-pw"), "admin");
  withEnv({ SESSION_SECRET: "s", DEMO_USER_PASSWORDS: "claire:old-style,jeanluc:other" });
  assert.equal(matchEnvCredentials("ahmed", "old-style"), "ahmed", "list form with alias keys");

  // THE escalation: karim's session stays karim whatever else the request carries.
  withEnv(FULL);
  const karim = await session("karim");
  for (const authorization of [null, BASIC]) {
    const actor = await resolve({ [SESSION_COOKIE_NAME]: karim, cyrkil_demo_actor: "admin" }, authorization);
    assert.equal(actor?.id, DEMO_ACTORS.karim.id, "X-Actor-ID must come from the session");
    assert.notEqual(actor?.id, DEMO_ACTORS.admin.id);
    assert.equal(actor?.role, "COMMERCIAL_LEAD");
  }
  assert.equal(await resolve({ cyrkil_demo_actor: "admin" }), null, "an actor cookie is no login");
  assert.equal((await resolve({}, BASIC))?.id, DEMO_ACTORS.admin.id, "Basic API clients act as admin");
  assert.equal(await resolve({}, basic("karim", "check-karim")), null);

  // Sessions
  assert.equal((await verifySessionToken(karim))?.username, "karim");
  const [v, exp, , sig] = karim.split(".");
  const forged = (await session("admin")).split(".")[2];
  assert.equal(await verifySessionToken(`${v}.${exp}.${forged}.${sig}`), null, "payload swapped");
  assert.equal(await verifySessionToken(`${v}.${Number(exp) + 1}.${karim.split(".")[2]}.${sig}`), null);
  assert.equal(await verifySessionToken(await session("karim", -1)), null, "expired");
  assert.equal(await verifySessionToken("v1.9999999999.abc"), null, "old shared-login tokens are dead");
  withEnv({ ...FULL, DEMO_USER_PASSWORDS: JSON.stringify({ ...PASSWORDS, karim: "rotated" }) });
  assert.equal(await verifySessionToken(karim), null, "a password change ends sessions");

  // Fail closed
  withEnv({ DEMO_USER_PASSWORDS: JSON.stringify({ karim: "check-karim" }) });
  assert.equal(getSessionSecret(), null, "user passwords alone must not sign sessions");
  for (const broken of [{ DEMO_USER_PASSWORDS: "{not json" }, { BASIC_AUTH_USER: "only-user" }]) {
    withEnv(broken);
    assert.equal(isAuthConfigured(), true);
    assert.equal(getSessionSecret(), null);
    assert.equal(await resolve({ cyrkil_demo_actor: "admin" }), null);
  }
  withEnv({});
  assert.equal(isAuthConfigured(), false);
  assert.equal((await resolve({ cyrkil_demo_actor: "admin" }))?.key, "ahmed", "auth off: fixed default");
  withEnv({ VERCEL: "1" });
  assert.equal(await resolve(), null, "nothing configured on Vercel: nobody");

  // Login limiter
  for (let i = 0; i < LOGIN_MAX_ATTEMPTS; i++) assert.equal(takeLoginAttempt("ip karim", 0), true);
  assert.equal(takeLoginAttempt("ip karim", 0), false);
  assert.equal(takeLoginAttempt("ip ahmed", 0), true, "per username");
  assert.equal(takeLoginAttempt("ip karim", LOGIN_WINDOW_SECONDS * 1000), true, "window passes");
  for (let i = 0; i < LOGIN_MAX_ATTEMPTS; i++) takeLoginAttempt("ip karim", LOGIN_WINDOW_SECONDS * 1000);
  clearLoginAttempts("ip karim");
  assert.equal(takeLoginAttempt("ip karim", LOGIN_WINDOW_SECONDS * 1000), true, "success clears");

  console.log("auth_session checks passed");
}

void main().catch((err) => {
  console.error(err);
  process.exit(1);
});
