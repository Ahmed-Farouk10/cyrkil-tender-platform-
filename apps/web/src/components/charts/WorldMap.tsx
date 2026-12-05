"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { zoomIdentity } from "d3-zoom";
import { Button } from "@/components/ui";
import { countries, countryCode, path, projection, type Point } from "@/lib/geo/math";
import { useSvgWidth } from "./useSvgWidth";
import { useI18n } from "@/lib/i18n";
import { useRegionNames } from "@/lib/useRegionNames";

export function WorldMap({
  scope,
  describe,
  colour,
  onSelect,
  children,
  hint,
  focusPoints,
}: {
  scope: string;
  describe?: (code: string) => string;
  colour?: (code: string) => string;
  onSelect?: (code: string) => void;
  children?: ReactNode | ((unit: number) => ReactNode);
  hint?: string;
  focusPoints?: Point[];
}) {
  const { locale, t } = useI18n();
  const name = useRegionNames(locale);
  const [transform, setTransform] = useState(zoomIdentity);
  const [tooltip, setTooltip] = useState<string | null>(null);
  const drag = useRef<{ x: number; y: number; moved: boolean } | null>(null);
  const svg = useRef<SVGSVGElement>(null);
  const width = useSvgWidth(svg, 960);
  const focusKey = JSON.stringify(focusPoints ?? []);
  useEffect(() => {
    const points = (JSON.parse(focusKey) as Point[]).map((p) => projection(p)).filter((p): p is Point => p !== null);
    if (!points.length) return;
    const xs = points.map((p) => p[0]),
      ys = points.map((p) => p[1]);
    const k = Math.min(
      8,
      720 / Math.max(1, Math.max(...xs) - Math.min(...xs)),
      320 / Math.max(1, Math.max(...ys) - Math.min(...ys)),
    );
    setTransform(
      zoomIdentity
        .translate(
          480 - ((Math.min(...xs) + Math.max(...xs)) / 2) * k,
          250 - ((Math.min(...ys) + Math.max(...ys)) / 2) * k,
        )
        .scale(Math.max(1, k)),
    );
  }, [focusKey]);
  const scale = useCallback(
    (factor: number) =>
      setTransform((old) => {
        const k = Math.max(1, Math.min(8, old.k * factor));
        return zoomIdentity.translate(480 - ((480 - old.x) * k) / old.k, 250 - ((250 - old.y) * k) / old.k).scale(k);
      }),
    [],
  );
  useEffect(() => {
    const element = svg.current;
    if (!element) return;
    const wheel = (event: WheelEvent) => {
      event.preventDefault();
      scale(event.deltaY < 0 ? 1.15 : 1 / 1.15);
    };
    element.addEventListener("wheel", wheel, { passive: false });
    return () => element.removeEventListener("wheel", wheel);
  }, [scale]);
  return (
    <div className="space-y-3" data-testid="world-map">
      <p className="text-xs text-muted">{scope}</p>
      <div className="flex flex-wrap gap-2">
        <Button onClick={() => scale(1.5)} aria-label={t("map.zoomIn")}>
          +
        </Button>
        <Button onClick={() => scale(1 / 1.5)} aria-label={t("map.zoomOut")}>
          −
        </Button>
        <Button onClick={() => setTransform(zoomIdentity)}>{t("map.reset")}</Button>
      </div>
      <svg
        ref={svg}
        viewBox="0 0 960 500"
        className="w-full touch-none rounded-md border border-border bg-canvas [contain:paint]"
        aria-label={t("map.world")}
        onPointerDown={(e) => {
          if (e.button === 0) drag.current = { x: e.clientX, y: e.clientY, moved: false };
        }}
        onPointerMove={(e) => {
          const last = drag.current;
          if (!last || !svg.current) return;
          const ratio = 960 / svg.current.getBoundingClientRect().width;
          const dx = (e.clientX - last.x) * ratio,
            dy = (e.clientY - last.y) * ratio;
          if (Math.abs(dx) + Math.abs(dy) > 2) {
            last.moved = true;
            svg.current.setPointerCapture(e.pointerId);
          }
          setTransform((old) => zoomIdentity.translate(old.x + dx, old.y + dy).scale(old.k));
          last.x = e.clientX;
          last.y = e.clientY;
        }}
        onPointerUp={() => {
          if (drag.current) {
            const moved = drag.current.moved;
            drag.current = null;
            if (moved) setTooltip(null);
          }
        }}
        onPointerCancel={() => {
          drag.current = null;
        }}
      >
        <g transform={transform.toString()}>
          {countries.map((country, index) => {
            const code = countryCode(country.id),
              label = code ? name(code) : country.properties.name;
            const detail = code && describe ? describe(code) : t("map.notRecorded");
            const select = () => {
              if (code && onSelect) onSelect(code);
            };
            return (
              <path
                key={`${country.id}-${index}`}
                d={path(country) ?? ""}
                fill={code && colour ? colour(code) : "var(--color-border-strong)"}
                stroke="var(--color-surface)"
                strokeWidth={0.6 / transform.k}
                tabIndex={0}
                role={onSelect ? "button" : "img"}
                aria-label={`${label}. ${detail}`}
                aria-disabled={onSelect && !code ? true : undefined}
                data-testid={code ? `map-country-${code}` : undefined}
                className="cursor-pointer focus:stroke-accent-text focus:[stroke-width:3px]"
                style={{ outlineOffset: 2 }}
                onFocus={() => setTooltip(`${label} · ${detail}`)}
                onBlur={() => setTooltip(null)}
                onMouseEnter={() => setTooltip(`${label} · ${detail}`)}
                onMouseLeave={() => setTooltip(null)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    select();
                  }
                }}
                onClick={select}
              >
                <title>{`${label} · ${detail}`}</title>
              </path>
            );
          })}
          {typeof children === "function" ? children(960 / width / transform.k) : children}
        </g>
      </svg>
      <p className="min-h-10 text-sm text-secondary" role="status">
        {tooltip ?? hint ?? t("map.hint")}
      </p>
    </div>
  );
}
