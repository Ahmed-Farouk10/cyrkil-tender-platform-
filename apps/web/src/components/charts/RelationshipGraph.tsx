"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { zoomIdentity } from "d3-zoom";
import { Button } from "@/components/ui";
import { useI18n } from "@/lib/i18n";
import { layoutGraph, type NetworkGraph, type NetworkNode, type PositionedNode } from "@/lib/network";
import { useSvgWidth } from "./useSvgWidth";
const colours: Record<string, string> = {
  BUYER: "var(--color-accent-text)",
  TENDER: "var(--color-secondary)",
  AWARD: "var(--color-caution)",
  COMPETITOR: "var(--color-critical)",
  SUPPLIER: "var(--color-success)",
  PARTNER: "var(--color-muted)",
};
export function RelationshipGraph({
  graph,
  scope,
  onSelect,
}: {
  graph: NetworkGraph;
  scope: string;
  onSelect: (node: NetworkNode) => void;
}) {
  const { t } = useI18n();
  const [nodes, setNodes] = useState<PositionedNode[]>([]);
  const [transform, setTransform] = useState(zoomIdentity);
  const drag = useRef<{ id: string | null; x: number; y: number; moved: boolean } | null>(null);
  const svg = useRef<SVGSVGElement>(null);
  const width = useSvgWidth(svg, 900);
  const unit = 900 / width / transform.k;
  const suppressClick = useRef(false);
  useEffect(() => {
    setNodes(layoutGraph(graph, Math.max(24, (32 * 900) / width)));
  }, [graph, width]);
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const scale = useCallback(
    (factor: number) =>
      setTransform((old) => zoomIdentity.translate(old.x, old.y).scale(Math.max(0.5, Math.min(6, old.k * factor)))),
    [],
  );
  useEffect(() => {
    const element = svg.current;
    if (!element) return;
    const wheel = (event: WheelEvent) => {
      event.preventDefault();
      scale(event.deltaY < 0 ? 1.1 : 1 / 1.1);
    };
    element.addEventListener("wheel", wheel, { passive: false });
    return () => element.removeEventListener("wheel", wheel);
  }, [scale]);
  return (
    <div className="space-y-3" data-testid="relationship-graph">
      <p className="text-xs text-muted">{scope}</p>
      <div className="flex flex-wrap gap-2">
        <Button aria-label={t("map.zoomIn")} onClick={() => scale(1.3)}>
          +
        </Button>
        <Button aria-label={t("map.zoomOut")} onClick={() => scale(1 / 1.3)}>
          −
        </Button>
        <Button onClick={() => setTransform(zoomIdentity)}>{t("map.reset")}</Button>
      </div>
      <svg
        ref={svg}
        viewBox="0 0 900 540"
        className="w-full touch-none rounded-md border border-border bg-canvas [contain:paint]"
        aria-label={t("network.title")}
        onPointerDown={(e) => {
          if (e.button !== 0) return;
          suppressClick.current = false;
          const target = e.target as Element;
          drag.current = {
            id: target.closest("[data-node-id]")?.getAttribute("data-node-id") ?? null,
            x: e.clientX,
            y: e.clientY,
            moved: false,
          };
        }}
        onPointerMove={(e) => {
          const last = drag.current;
          if (!last || !svg.current) return;
          const ratio = 900 / svg.current.getBoundingClientRect().width;
          const dx = (e.clientX - last.x) * ratio,
            dy = (e.clientY - last.y) * ratio;
          if (Math.abs(dx) + Math.abs(dy) > 2) {
            last.moved = true;
            svg.current.setPointerCapture(e.pointerId);
          }
          if (last.id)
            setNodes((old) =>
              old.map((n) => (n.id === last.id ? { ...n, x: n.x + dx / transform.k, y: n.y + dy / transform.k } : n)),
            );
          else setTransform((old) => zoomIdentity.translate(old.x + dx, old.y + dy).scale(old.k));
          last.x = e.clientX;
          last.y = e.clientY;
        }}
        onPointerUp={() => {
          suppressClick.current = drag.current?.moved ?? false;
          drag.current = null;
        }}
        onPointerCancel={() => {
          drag.current = null;
        }}
      >
        <g transform={transform.toString()}>
          {graph.edges.map((e) => {
            const a = byId.get(e.source),
              b = byId.get(e.target);
            return a && b ? (
              <line
                key={e.id}
                x1={a.x}
                y1={a.y}
                x2={b.x}
                y2={b.y}
                stroke="var(--color-border-control)"
                vectorEffect="non-scaling-stroke"
              >
                <title>{t(`network.edge.${e.kind}`)}</title>
              </line>
            ) : null;
          })}
          {nodes.map((n) => (
            <g
              key={n.id}
              data-node-id={n.id}
              data-testid={`network-node-${n.kind.toLowerCase()}`}
              transform={`translate(${n.x},${n.y})`}
              tabIndex={0}
              role="button"
              aria-label={`${t(`network.${n.kind}`)}: ${n.label}`}
              className="cursor-pointer focus:outline-none group"
              onClick={() => {
                if (!suppressClick.current) onSelect(n);
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  onSelect(n);
                }
              }}
            >
              <circle
                r={Math.max(10, 22 * unit)}
                fill={colours[n.kind]}
                stroke="var(--color-surface)"
                strokeWidth={2 * unit}
              />
              <circle
                r={Math.max(10, 22 * unit) + 4 * unit}
                fill="none"
                stroke="var(--color-accent-text)"
                strokeWidth={3 * unit}
                className="opacity-0 group-focus:opacity-100"
              />
              <text
                x={0}
                textAnchor="middle"
                y={Math.max(10, 22 * unit) + 16 * unit}
                fontSize={12 * unit}
                fill="var(--color-foreground)"
                className={
                  nodes.length > 20 || (width < 640 && n.kind !== "BUYER")
                    ? "opacity-0 group-focus:opacity-100 group-hover:opacity-100"
                    : ""
                }
              >
                {n.label.length > 18 ? `${n.label.slice(0, 17)}…` : n.label}
              </text>
              <title>{n.label}</title>
            </g>
          ))}
        </g>
      </svg>
      <ul className="flex flex-wrap gap-4 text-xs text-secondary" aria-label={t("map.legend")}>
        {Object.entries(colours).map(([kind, colour]) => (
          <li key={kind} className="flex items-center gap-2">
            <span className="h-3 w-3" style={{ background: colour }} aria-hidden="true" />
            {t(`network.${kind}`)}
          </li>
        ))}
      </ul>
    </div>
  );
}
