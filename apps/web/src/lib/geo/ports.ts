import data from "./ports.json";
import type { Point } from "./math";
// Official UN/LOCODE release, downloaded 2026-12-05; source and archive hash are retained in ports.json.
export function parseCoordinates(value: string | null): Point | null {
  const m = value?.match(/^(\d{2})(\d{2})([NS]) (\d{3})(\d{2})([EW])$/);
  if (!m) return null;
  const lat = Number(m[1]) + Number(m[2]) / 60,
    lon = Number(m[4]) + Number(m[5]) / 60;
  if (lat > 90 || lon > 180 || Number(m[2]) >= 60 || Number(m[5]) >= 60) return null;
  return [lon * (m[6] === "W" ? -1 : 1), lat * (m[3] === "S" ? -1 : 1)];
}
export function portPoint(place: string): Point | null {
  const normalized = place.trim().toLowerCase();
  const port = data.ports.find(
    (p) => p.code.toLowerCase() === normalized.replace(/\s/g, "") || p.name.toLowerCase() === normalized,
  );
  return port ? parseCoordinates(port.coordinates) : null;
}
