declare module "d3-geo" {
  export interface Projection {
    (point: [number, number]): [number, number] | null;
    fitExtent(extent: [[number, number], [number, number]], object: unknown): Projection;
  }
  export function geoNaturalEarth1(): Projection;
  export function geoPath(projection: Projection): (object: unknown) => string | null;
  export function geoInterpolate(a: [number, number], b: [number, number]): (t: number) => [number, number];
  export function geoDistance(a: [number, number], b: [number, number]): number;
}
declare module "topojson-client" {
  export function feature(topology: unknown, object: unknown): unknown;
}
declare module "d3-zoom" {
  export interface ZoomTransform {
    k: number;
    x: number;
    y: number;
    translate(x: number, y: number): ZoomTransform;
    scale(k: number): ZoomTransform;
    toString(): string;
  }
  export const zoomIdentity: ZoomTransform;
}
declare module "d3-force" {
  interface Node {
    id: string;
    x: number;
    y: number;
  }
  interface Simulation<N> {
    stop(): Simulation<N>;
    tick(iterations: number): Simulation<N>;
    force(name: string, force: unknown): Simulation<N>;
  }
  export function forceSimulation<N extends Node>(nodes: N[]): Simulation<N>;
  export function forceManyBody(): { strength(value: number): unknown };
  export function forceCenter(x: number, y: number): unknown;
  export function forceCollide(radius: number): unknown;
  export function forceLink(links: { source: string; target: string }[]): {
    id(fn: (node: Node) => string): { distance(value: number): unknown };
  };
}
