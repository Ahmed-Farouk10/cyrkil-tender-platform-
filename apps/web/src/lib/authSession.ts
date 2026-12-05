import { DEFAULT_DEMO_ACTOR, DEMO_ACTORS } from "./demoConfig";
import type { DemoActor, DemoActorKey } from "./types";

export const SESSION_COOKIE_NAME = "cyrkil_session";
export const SESSION_TTL_SECONDS = 60 * 60 * 24 * 7;

export interface SessionUserPayload {
  id: string;
  username: string;
  name: string;
  role: string;
  /** Must equal the user's current session_version in core-api, else the session is revoked. */
  sv: number;
}

// A Map, so a username such as "constructor" cannot hit an object prototype.
const DEMO_KEY_ALIASES = new Map<string, DemoActorKey>([
  ["ahmed", "ahmed"],
  ["claire", "ahmed"],
  ["karim", "karim"],
  ["admin", "admin"],
  ["jeanluc", "admin"],
]);

export function cleanEnv(value: string | undefined): string | undefined {
  return value?.replace(/^\uFEFF/, "").trim() || undefined;
}

export function getConfiguredAuth(): { user: string; password: string } | null {
  const user = cleanEnv(process.env.BASIC_AUTH_USER);
  const password = cleanEnv(process.env.BASIC_AUTH_PASSWORD);
  if (!user || !password) return null;
  return { user, password };
}

export function getConfiguredDemoPasswords(): Record<string, string> {
  const raw = cleanEnv(process.env.DEMO_USER_PASSWORDS);
  if (!raw) return {};

  const result: Record<string, string> = {};
  if (raw.startsWith("{")) {
    try {
      const parsed = JSON.parse(raw) as Record<string, unknown>;
      for (const [k, v] of Object.entries(parsed)) {
        if (typeof v === "string" && v.length > 0) {
          result[k.trim().toLowerCase()] = v;
        }
      }
      return result;
    } catch {
      return {};
    }
  }

  for (const part of raw.split(/[,;]/)) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const sepIdx = trimmed.indexOf(":");
    if (sepIdx <= 0) continue;
    const k = trimmed.slice(0, sepIdx).trim().toLowerCase();
    const v = trimmed.slice(sepIdx + 1);
    if (k && v) {
      result[k] = v;
    }
  }
  return result;
}

const AUTH_ENV = [
  "SESSION_SECRET",
  "CYRKIL_BFF_SECRET",
  "BASIC_AUTH_USER",
  "BASIC_AUTH_PASSWORD",
  "DEMO_USER_PASSWORDS",
] as const;

/** Any auth variable turns auth on, even a broken one (fail closed). */
export function isAuthConfigured(): boolean {
  return AUTH_ENV.some((name) => cleanEnv(process.env[name]) !== undefined);
}

/**
 * Session signing key: SESSION_SECRET only. Passwords never sign sessions, and a missing key
 * fails closed (see sessionSigningMissing), so rotating a password does not touch sessions.
 */
export function getSessionSecret(): string | null {
  return cleanEnv(process.env.SESSION_SECRET) ?? null;
}

/** Auth is on but no signing key is set: the app must refuse to serve, not sign with a guess. */
export function sessionSigningMissing(): boolean {
  return isAuthConfigured() && !getSessionSecret();
}

export function safeEqual(a: string, b: string): boolean {
  let diff = a.length ^ b.length;
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    diff |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  }
  return diff === 0;
}

export function matchEnvCredentials(
  username: string,
  password: string
): DemoActorKey | null {
  const cleanUser = username.trim();
  if (!cleanUser || !password) return null;

  const canonical = DEMO_KEY_ALIASES.get(cleanUser.toLowerCase());
  if (canonical) {
    const demoPasswords = getConfiguredDemoPasswords();
    for (const [alias, key] of DEMO_KEY_ALIASES) {
      const expected = key === canonical ? demoPasswords[alias] : undefined;
      if (expected && safeEqual(password, expected)) return canonical;
    }
  }

  const basic = getConfiguredAuth();
  return basic && safeEqual(cleanUser, basic.user) && safeEqual(password, basic.password)
    ? "admin"
    : null;
}

// shortcut: in-memory, so counts are per server instance and reset on redeploy; move to a shared
// store if the limit must hold across instances.
export const LOGIN_MAX_ATTEMPTS = 10;
export const LOGIN_WINDOW_SECONDS = 5 * 60;
const loginAttempts = new Map<string, { count: number; resetAt: number }>();

/** Counts an attempt before the password check, so parallel guesses cannot slip past the limit. */
export function takeLoginAttempt(key: string, now = Date.now()): boolean {
  let entry = loginAttempts.get(key);
  if (!entry || entry.resetAt <= now) {
    loginAttempts.delete(key);
    if (loginAttempts.size >= 10_000) loginAttempts.delete(loginAttempts.keys().next().value!);
    entry = { count: 0, resetAt: now + LOGIN_WINDOW_SECONDS * 1000 };
    loginAttempts.set(key, entry);
  }
  entry.count += 1;
  return entry.count <= LOGIN_MAX_ATTEMPTS;
}

export function clearLoginAttempts(key: string): void {
  loginAttempts.delete(key);
}

function encodeUtf8Base64(input: string): string {
  const bytes = new TextEncoder().encode(input);
  let binary = "";
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary);
}

function toBase64Url(input: string): string {
  return encodeUtf8Base64(input)
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");
}

function fromBase64Url(input: string): string | null {
  try {
    const padded = input.replace(/-/g, "+").replace(/_/g, "/");
    const padLen = (4 - (padded.length % 4)) % 4;
    const binary = atob(padded + "=".repeat(padLen));
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return new TextDecoder().decode(bytes);
  } catch {
    return null;
  }
}

export function verifyBasicAuthHeader(
  header: string,
  user: string,
  password: string
): boolean {
  const expected = `Basic ${encodeUtf8Base64(`${user}:${password}`)}`;
  return safeEqual(header, expected);
}

async function signPayload(payload: string, secret: string): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    enc.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const sigBuffer = await crypto.subtle.sign("HMAC", key, enc.encode(payload));
  return Array.from(new Uint8Array(sigBuffer))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

export async function createSessionToken(
  user: SessionUserPayload,
  ttlSeconds = SESSION_TTL_SECONDS
): Promise<string> {
  const secret = getSessionSecret();
  if (!secret) throw new Error("No session signing secret is configured");
  const exp = Math.floor(Date.now() / 1000) + ttlSeconds;
  const payload = `v3.${exp}.${toBase64Url(JSON.stringify(user))}`;
  return `${payload}.${await signPayload(payload, secret)}`;
}

export async function verifySessionToken(
  token: string | undefined
): Promise<SessionUserPayload | null> {
  const parts = token?.split(".") ?? [];
  const secret = getSessionSecret();
  if (!secret || parts.length !== 4 || parts[0] !== "v3") return null;

  const exp = Number(parts[1]);
  if (!Number.isInteger(exp) || exp <= Math.floor(Date.now() / 1000)) return null;

  const expectedSig = await signPayload(parts.slice(0, 3).join("."), secret);
  if (!safeEqual(parts[3], expectedSig)) return null;

  try {
    const parsed = JSON.parse(fromBase64Url(parts[2]) ?? "") as Partial<SessionUserPayload>;
    const { id, username, name, role, sv } = parsed;
    return typeof id === "string" &&
      typeof username === "string" &&
      typeof name === "string" &&
      typeof role === "string" &&
      Number.isInteger(sv)
      ? { id, username, name, role, sv: sv as number }
      : null;
  } catch {
    return null;
  }
}

export function toActor({ id, username, name, role }: SessionUserPayload): DemoActor {
  const title = Object.values(DEMO_ACTORS).find((a) => a.role === role)?.title ?? role;
  return { key: username, id, name, role, title };
}

/**
 * Who a request is; null = nobody. With auth configured the identity comes only from the signed
 * session cookie or the admin Basic header: no other cookie, header or body can choose it.
 * With auth off (local dev; never on Vercel) it is the default demo actor.
 */
export async function resolveRequestActor(request: {
  cookie: (name: string) => string | undefined;
  authorization: string | null;
}): Promise<DemoActor | null> {
  if (!isAuthConfigured()) return process.env.VERCEL ? null : DEFAULT_DEMO_ACTOR;
  const session = await verifySessionToken(request.cookie(SESSION_COOKIE_NAME));
  if (session) return toActor(session);
  const basic = getConfiguredAuth();
  return basic && verifyBasicAuthHeader(request.authorization ?? "", basic.user, basic.password)
    ? DEMO_ACTORS.admin
    : null;
}
