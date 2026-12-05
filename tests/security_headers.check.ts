// Self-check for the security headers on every route. Run from the repo root: npx tsx tests/security_headers.check.ts
import assert from "node:assert/strict";
import nextConfig from "../apps/web/next.config";

async function main(): Promise<void> {
  assert.ok(nextConfig.headers, "next.config must define headers() so every route gets the security headers");
  const groups = await nextConfig.headers();
  const everywhere = groups.filter((g) => g.source === "/:path*" || g.source === "/(.*)");
  assert.ok(everywhere.length > 0, "the headers must apply to every path");

  const headers = new Map<string, string>();
  for (const group of everywhere) {
    for (const { key, value } of group.headers) headers.set(key.toLowerCase(), value);
  }

  assert.equal(headers.get("x-frame-options"), "DENY", "clickjacking: no framing at all");
  assert.equal(headers.get("x-content-type-options"), "nosniff");
  assert.equal(headers.get("referrer-policy"), "strict-origin-when-cross-origin");
  assert.match(headers.get("strict-transport-security") ?? "", /max-age=(\d{8,})/, "HSTS with a long max-age");
  assert.match(headers.get("permissions-policy") ?? "", /camera=\(\)/, "permissions-policy denies camera");
  assert.match(headers.get("permissions-policy") ?? "", /geolocation=\(\)/, "permissions-policy denies geolocation");

  const csp = headers.get("content-security-policy") ?? "";
  assert.ok(csp, "a Content-Security-Policy header is required");
  for (const directive of ["default-src 'self'", "frame-ancestors 'none'", "object-src 'none'", "base-uri 'self'", "form-action 'self'"]) {
    assert.ok(csp.includes(directive), `CSP must contain: ${directive}`);
  }
  assert.ok(!/script-src[^;]*https?:\/\//.test(csp), "no remote script hosts in CSP");

  console.log("security_headers checks passed");
}

void main().catch((err) => {
  console.error(err);
  process.exit(1);
});
