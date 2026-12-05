import { forceCenter, forceCollide, forceLink, forceManyBody, forceSimulation } from "d3-force";
export interface NetworkNode {
  id: string;
  kind: string;
  label: string;
  count: number;
}
export interface CountryCounts {
  countries: { country: string; open_tenders: number }[];
  record_count: number;
}
export interface NetworkEdge {
  id: string;
  source: string;
  target: string;
  kind: string;
  count: number;
}
export interface NetworkGraph {
  nodes: NetworkNode[];
  edges: NetworkEdge[];
  record_count: number;
  truncated: boolean;
}
export interface NetworkRecord {
  id: string;
  kind: string;
  label: string;
  tender_id: string | null;
  buyer: string | null;
  country: string | null;
  cpv: string | null;
  winner: string | null;
  currency: string | null;
  value: string | null;
  date: string | null;
  party_name: string | null;
  sanctions: string | null;
  coverage: string[];
  certificates: string[];
  missing: string[];
}
export interface NetworkMetric {
  kind: string;
  label: string | null;
  value: string;
  currency: string | null;
  source_ids: string[];
}
export interface NetworkDetail {
  node: NetworkNode;
  metrics: NetworkMetric[];
  records: NetworkRecord[];
  truncated: boolean;
}
export interface PositionedNode extends NetworkNode {
  x: number;
  y: number;
  vx?: number;
  vy?: number;
}
export function layoutGraph(graph: NetworkGraph, spacing = 24): PositionedNode[] {
  const nodes = graph.nodes.slice(0, 300).map((n) => ({ ...n, x: NaN, y: NaN }));
  const ids = new Set(nodes.map((n) => n.id));
  const links = graph.edges
    .filter((e) => ids.has(e.source) && ids.has(e.target))
    .map((e) => ({ source: e.source, target: e.target }));
  const simulation = forceSimulation(nodes)
    .stop()
    .force("charge", forceManyBody().strength(-180))
    .force(
      "link",
      forceLink(links)
        .id((n) => n.id)
        .distance(spacing * 4),
    )
    .force("collide", forceCollide(spacing))
    .force("center", forceCenter(450, 270));
  simulation.tick(160);
  simulation.stop();
  return nodes.map((n) => ({
    ...n,
    x: Math.max(spacing, Math.min(900 - spacing, n.x)),
    y: Math.max(spacing, Math.min(540 - spacing - 25, n.y)),
  }));
}
