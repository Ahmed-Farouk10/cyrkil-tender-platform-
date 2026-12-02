// CYRKIL tunnel-sync: keeps Vercel Global Config `backend_url` pointed at the current
// Cloudflare quick-tunnel hostname, so a tunnel restart needs no Vercel redeploy.
// Runs as a sidecar in docker-compose.tunnel.yml (node:22-alpine, no dependencies).

const {
  TUNNEL_METRICS_URL = "http://tunnel:2000/quicktunnel",
  VERCEL_TOKEN,
  VERCEL_TEAM_ID,
  GLOBAL_CONFIG_ID,
  CYRKIL_BFF_SECRET,
  SYNC_INTERVAL_S = "30",
} = process.env;

const log = (msg) => console.log(`${new Date().toISOString()} tunnel-sync ${msg}`);

if (!VERCEL_TOKEN || !GLOBAL_CONFIG_ID || !VERCEL_TEAM_ID) {
  log("disabled: set VERCEL_TOKEN, VERCEL_TEAM_ID and GLOBAL_CONFIG_ID in .env to enable");
  process.exit(0);
}

let published = null;

async function currentTunnelUrl() {
  const res = await fetch(TUNNEL_METRICS_URL, { signal: AbortSignal.timeout(5_000) });
  const { hostname } = await res.json();
  return hostname ? `https://${hostname}` : null;
}

async function reachesGateway(url) {
  // Only publish a URL that already routes end to end (quick-tunnel DNS takes a few seconds).
  const res = await fetch(`${url}/analytics/demand`, {
    headers: { "X-CYRKIL-BFF-SECRET": CYRKIL_BFF_SECRET },
    signal: AbortSignal.timeout(10_000),
  });
  return res.status === 200;
}

async function publish(url) {
  const res = await fetch(
    `https://api.vercel.com/v1/global-config/${GLOBAL_CONFIG_ID}/items?teamId=${encodeURIComponent(VERCEL_TEAM_ID)}`,
    {
      method: "PATCH",
      headers: { Authorization: `Bearer ${VERCEL_TOKEN}`, "Content-Type": "application/json" },
      body: JSON.stringify({ items: [{ operation: "upsert", key: "backend_url", value: url }] }),
      signal: AbortSignal.timeout(10_000),
    },
  );
  if (!res.ok) throw new Error(`Global Config PATCH ${res.status}: ${(await res.text()).slice(0, 200)}`);
}

async function tick() {
  const url = await currentTunnelUrl();
  if (!url || url === published) return;
  if (!(await reachesGateway(url))) {
    log(`${url} not routable yet; retrying`);
    return;
  }
  await publish(url);
  published = url;
  log(`published backend_url=${url}`);
}

for (;;) {
  try {
    await tick();
  } catch (err) {
    log(`error: ${err.message}`);
  }
  await new Promise((r) => setTimeout(r, Number(SYNC_INTERVAL_S) * 1_000));
}
