import { geoDistance, geoInterpolate, geoNaturalEarth1, geoPath } from "d3-geo";
import { feature } from "topojson-client";
import atlas from "world-atlas/countries-110m.json";
import codes from "./countryCodes.json";

export type Point = [number, number];
export interface CountryShape {
  type: "Feature";
  id?: string | number;
  properties: { name: string };
  geometry: unknown;
}
export const countries = (feature(atlas, atlas.objects.countries) as { features: CountryShape[] }).features;
export const projection = geoNaturalEarth1().fitExtent(
  [
    [12, 12],
    [948, 488],
  ],
  { type: "Sphere" },
);
export const path = geoPath(projection);
export const countryCode = (id: string | number | undefined) =>
  (codes.codes as Record<string, string>)[String(id).padStart(3, "0")] ?? null;
export function greatCircle(a: Point, b: Point): Point[] {
  const interpolate = geoInterpolate(a, b);
  const steps = Math.max(2, Math.ceil(geoDistance(a, b) * 32));
  return Array.from({ length: steps + 1 }, (_, i) => interpolate(i / steps));
}
