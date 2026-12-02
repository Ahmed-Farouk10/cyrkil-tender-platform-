export const SESSION_COOKIE_NAME = "cyrkil_session";
export const SESSION_TTL_SECONDS = 60 * 60 * 24 * 7;

export function cleanEnv(value: string | undefined): string | undefined {
  return value?.replace(/^\uFEFF/, "").trim() || undefined;
}

export function getConfiguredAuth(): { user: string; password: string } | null {
  const user = cleanEnv(process.env.BASIC_AUTH_USER);
  const password = cleanEnv(process.env.BASIC_AUTH_PASSWORD);
  if (!user || !password) return null;
  return { user, password };
}

export function safeEqual(a: string, b: string): boolean {
  let diff = a.length ^ b.length;
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    diff |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  }
  return diff === 0;
}

function encodeUtf8Base64(input: string): string {
  const bytes = new TextEncoder().encode(input);
  let binary = "";
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary);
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
  user: string,
  password: string
): Promise<string> {
  const exp = Math.floor(Date.now() / 1000) + SESSION_TTL_SECONDS;
  const payload = `v1.${exp}`;
  const sig = await signPayload(payload, `${user}:${password}`);
  return `${payload}.${sig}`;
}

export async function verifySessionToken(
  token: string | undefined,
  user: string,
  password: string
): Promise<boolean> {
  if (!token) return false;
  const parts = token.split(".");
  if (parts.length !== 3 || parts[0] !== "v1") return false;
  const exp = Number.parseInt(parts[1], 10);
  if (!Number.isFinite(exp) || exp <= Math.floor(Date.now() / 1000)) {
    return false;
  }
  const expectedSig = await signPayload(`v1.${parts[1]}`, `${user}:${password}`);
  return safeEqual(parts[2], expectedSig);
}
