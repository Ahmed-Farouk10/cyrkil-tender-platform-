"use client";
import { WorldMap } from "./WorldMap";
import { useI18n } from "@/lib/i18n";
import { coverageLevel, sourcesForCountry } from "@/lib/sourceRegistry";
import type { TenderSummaryItem } from "@/lib/types";
export function CountryCoverageMap({ records, onSelect }: { records: TenderSummaryItem[] | null; onSelect: (code: string) => void }) {
  const { t } = useI18n();
  const count = (code: string) => records === null ? t("map.notRecorded") : String(records.filter((r) => r.buyer_country === code && r.notice_status === "OPEN").length);
  return <div className="space-y-3">
    <WorldMap scope={`${t("map.scope")}, ${t("map.allDates")}, ${records === null ? t("map.notRecorded") : records.length} ${t("map.records")}`}
      onSelect={onSelect} colour={(code) => ({ NATIONAL: "var(--color-success)", PARTIAL: "var(--color-caution)", NONE: "var(--color-border-strong)" })[coverageLevel(code)]}
      describe={(code) => `${t(`map.${coverageLevel(code)}`)} · ${sourcesForCountry(code).filter((s) => s.portal).map((s) => s.name).join(", ") || t("map.noSources")} · ${t("map.open")}: ${count(code)}`} />
    <ul className="flex flex-wrap gap-4 text-sm" aria-label={t("map.legend")}>
      {(["NATIONAL", "PARTIAL", "NONE"] as const).map((level) => <li key={level} className="flex items-center gap-2"><span aria-hidden="true" className={`h-3 w-3 ${level === "NATIONAL" ? "bg-success" : level === "PARTIAL" ? "bg-caution" : "bg-border-strong"}`} />{t(`map.${level}`)}</li>)}
    </ul>
  </div>;
}
