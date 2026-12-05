"use client";
import { Button, DataTable, ProvenanceBadge } from "@/components/ui";
import { useI18n } from "@/lib/i18n";
import { formatMoney } from "@/lib/format";
import { path, projection } from "@/lib/geo/math";
import { portPoint } from "@/lib/geo/ports";
import type { RankedSupplyOptionItem } from "@/lib/types";
import { WorldMap } from "./WorldMap";
const colours = ["var(--color-accent-text)", "var(--color-success)", "var(--color-caution)", "var(--color-critical)"];
export function SupplyRouteMap({
  options,
  selected,
  onSelect,
}: {
  options: RankedSupplyOptionItem[];
  selected: string | null;
  onSelect: (id: string) => void;
}) {
  const { locale, t } = useI18n();
  const rows = options.flatMap((o) =>
    o.option.route_legs.map((leg) => ({
      ...leg,
      option: o.option.label,
      id: `${o.option.id}-${leg.seq}`,
      a: portPoint(leg.from_point),
      b: portPoint(leg.to_point),
    })),
  );
  return (
    <div className="space-y-3" data-testid="supply-route-map">
      <WorldMap
        scope={`${t("map.scope")}, ${t("map.allDates")}, 1 ${t("map.record")}`}
        hint={t("route.hint")}
        focusPoints={rows.flatMap((r) => (r.a && r.b ? [r.a, r.b] : []))}
      >
        {(unit) =>
          options.flatMap((row, index) =>
            row.option.route_legs.map((leg) => {
              const a = portPoint(leg.from_point),
                b = portPoint(leg.to_point);
              if (!a || !b) return null;
              const active = selected === null || selected === row.option.id;
              const position = projection(a);
              return (
                <g key={`${row.option.id}-${leg.seq}`} opacity={active ? 1 : 0.25}>
                  <path
                    d={path({ type: "LineString", coordinates: [a, b] }) ?? ""}
                    fill="none"
                    stroke={colours[index % colours.length]}
                    strokeWidth={selected === row.option.id ? 4 : 2}
                    vectorEffect="non-scaling-stroke"
                  >
                    <title>{`${row.option.label}: ${leg.from_point} → ${leg.to_point}, ${t(`route.${leg.mode}`)}, ${leg.transit_days} ${t("route.days")}`}</title>
                  </path>
                  {position ? (
                    <text
                      x={position[0]}
                      y={position[1] - 8 * unit}
                      fill="var(--color-foreground)"
                      fontSize={12 * unit}
                    >{`${t(`route.${leg.mode}`)} · ${leg.transit_days} ${t("route.days")}`}</text>
                  ) : null}
                </g>
              );
            }),
          )
        }
      </WorldMap>
      <ul className="space-y-3" aria-label={t("route.legend")}>
        {options.map((row, index) => (
          <li key={row.option.id} className="flex flex-wrap items-center gap-2">
            <span className="h-3 w-3" style={{ background: colours[index % colours.length] }} aria-hidden="true" />
            <Button aria-pressed={selected === row.option.id} onClick={() => onSelect(row.option.id)}>
              {row.rank ?? t("map.notRecorded")} · {row.option.label}
            </Button>
            <span className="text-sm tabular-nums">
              {row.landed_total && row.landed_total_currency
                ? formatMoney(row.landed_total, row.landed_total_currency, locale, { exact: true })
                : t("map.notRecorded")}
            </span>
            <ProvenanceBadge
              source={row.option.quote_ref ?? t("route.entered")}
              checkedOn={null}
              status={row.option.basis === "CONFIRMED" ? "VERIFIED" : "NEEDS_REVIEW"}
            />
          </li>
        ))}
      </ul>
      <DataTable
        caption={t("route.legs")}
        rows={rows}
        rowKey={(r) => r.id}
        columns={[
          { key: "option", header: t("route.option"), cell: (r) => r.option },
          { key: "leg", header: t("route.legs"), cell: (r) => `${r.from_point} → ${r.to_point}` },
          { key: "mode", header: t("route.mode"), cell: (r) => t(`route.${r.mode}`) },
          { key: "days", header: t("route.days"), cell: (r) => r.transit_days, numeric: true },
          {
            key: "location",
            header: t("route.location"),
            cell: (r) => (r.a && r.b ? "UN/LOCODE" : t("route.missing")),
          },
        ]}
      />
    </div>
  );
}
