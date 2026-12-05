declare module "d3-geo" {
  export interface Projection { (point: [number, number]): [number, number] | null; fitExtent(extent: [[number, number], [number, number]], object: unknown): Projection; }
  export function geoNaturalEarth1(): Projection;
  export function geoPath(projection: Projection): (object: unknown) => string | null;
  export function geoInterpolate(a: [number, number], b: [number, number]): (t: number) => [number, number];
  export function geoDistance(a: [number, number], b: [number, number]): number;
}
declare module "topojson-client" { export function feature(topology: unknown, object: unknown): unknown; }
declare module "d3-zoom" {
  export interface ZoomTransform { k: number; x: number; y: number; translate(x: number, y: number): ZoomTransform; scale(k: number): ZoomTransform; toString(): string; }
  export const zoomIdentity: ZoomTransform;
}
