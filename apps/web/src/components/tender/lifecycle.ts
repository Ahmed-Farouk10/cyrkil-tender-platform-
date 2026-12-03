// Pure rules behind the tender screens; checked by tests/tender_screens.check.ts.
import type { BidReadinessResponse, LivePortalSearchResponse, Locale } from "@/lib/types";

const intl = (locale: Locale) => (locale === "fr" ? "fr-FR" : "en-GB");

/** TED publishes some days with an offset ("2026-12-04+01:00"), which `Date` cannot parse. */
export const calendarDay = (value: string) => value.replace(/^(\d{4}-\d{2}-\d{2})(Z|[+-]\d{2}:\d{2})$/, "$1");

/** Calendar days from today to the closing date in `timeZone`: "tomorrow", "in 15 days". */
export function relativeDay(iso: string, locale: Locale, timeZone = "UTC", now = new Date()): string {
  const target = new Date(iso);
  if (Number.isNaN(target.getTime())) return "";
  const day = (date: Date) => {
    const format = (zone: string) =>
      Date.parse(new Intl.DateTimeFormat("en-CA", { timeZone: zone, dateStyle: "short" }).format(date));
    try {
      return format(timeZone);
    } catch {
      return format("UTC"); // unknown IANA zone
    }
  };
  const days = Math.round((day(target) - day(now)) / 86_400_000);
  return new Intl.RelativeTimeFormat(intl(locale), { numeric: "auto" }).format(days, "day");
}

/** How long ago something happened: "just now", "5 minutes ago", "yesterday". */
export function relativeTime(iso: string, locale: Locale, now = new Date()): string {
  const seconds = (Date.parse(iso) - now.getTime()) / 1000;
  if (Number.isNaN(seconds)) return "";
  // A server clock slightly ahead of the browser must not read as the future.
  if (seconds > -60) return locale === "fr" ? "à l'instant" : "just now";
  const format = new Intl.RelativeTimeFormat(intl(locale), { numeric: "auto" });
  if (seconds > -3600) return format.format(Math.ceil(seconds / 60), "minute");
  if (seconds > -86_400) return format.format(Math.ceil(seconds / 3600), "hour");
  return format.format(Math.ceil(seconds / 86_400), "day");
}

const PORTAL_NAMES: Record<string, string> = {
  TED_EU: "TED EU",
  BOAMP_FR: "BOAMP",
  WORLD_BANK: "World Bank",
  SAM_GOV: "SAM.gov",
  UK_CONTRACTS_FINDER: "Contracts Finder (UK)",
  PROZORRO_UA: "Prozorro (Ukraine)",
  SECOP_CO: "SECOP II (Colombia)",
  DNCP_PY: "DNCP (Paraguay)",
  AUSTENDER_AU: "AusTender (Australia)",
  CANADABUYS_CA: "CanadaBuys (Canada)",
  IDB: "IDB (Inter-American Development Bank)",
};

export const portalName = (portal: string) => PORTAL_NAMES[portal] ?? portal.replace(/_/g, " ");

export type SourceKey = keyof LivePortalSearchResponse["sources"];

export const SOURCE_PORTALS = {
  ted: "TED_EU",
  boamp: "BOAMP_FR",
  worldbank: "WORLD_BANK",
  sam: "SAM_GOV",
  ukcf: "UK_CONTRACTS_FINDER",
  prozorro: "PROZORRO_UA",
  secop: "SECOP_CO",
  dncp: "DNCP_PY",
  canadabuys: "CANADABUYS_CA",
  idb: "IDB",
} as const satisfies Record<SourceKey, string>;

/** The same search on the portal's own site, for the results beyond the ones listed here. */
export function portalSearchUrl(source: SourceKey, query: string): string {
  const q = query.trim().toLowerCase() === "all" ? "" : query.trim();
  const url = (base: string, params: Record<string, string>) => `${base}?${new URLSearchParams(params)}`;
  switch (source) {
    case "ted":
      return url("https://ted.europa.eu/en/search/result", { ...(q && { FT: q }), "search-scope": "ACTIVE" });
    case "boamp":
      return url("https://www.boamp.fr/pages/recherche/", q ? { q } : {});
    case "worldbank":
      return url("https://projects.worldbank.org/en/projects-operations/procurement", q ? { qterm: q } : {});
    case "sam":
      return url("https://sam.gov/search/", {
        index: "opp",
        "sfm[status][is_active]": "true",
        ...(q && {
          "sfm[simpleSearch][keywordRadio]": "ALL",
          "sfm[simpleSearch][keywordTags][0][key]": q,
          "sfm[simpleSearch][keywordTags][0][value]": q,
        }),
      });
    case "ukcf":
      return url("https://www.contractsfinder.service.gov.uk/Search/Results", q ? { keywords: q } : {});
    case "prozorro":
      return url("https://prozorro.gov.ua/search/tender", q ? { text: q } : {});
    case "secop":
      return "https://community.secop.gov.co/Public/Tendering/ContractNoticeManagement/Index";
    case "dncp":
      return "https://www.contrataciones.gov.py/";
    case "canadabuys":
      return "https://canadabuys.canada.ca/en/tender-opportunities";
    case "idb":
      return "https://www.iadb.org/en/how-we-can-work-together/procurement";
  }
}

export type StepState = "done" | "active" | "attention" | "todo";

export interface PipelineStep {
  key: "INGEST" | "RETRIEVE" | "ACT" | "AUDIT";
  state: StepState;
  detail: string;
}

/** A step is done only when the readiness data says so; nothing yet recorded is "todo". */
export function pipelineSteps(readiness: BidReadinessResponse, locale: Locale): PipelineStep[] {
  const fr = locale === "fr";
  const { total_evaluations: checks, compliant_count: passed } = readiness.supplier_summary;
  const sections = readiness.bid_sections;
  const count = (status: string) => sections.filter((s) => s.status === status).length;
  const approved = count("APPROVED");
  const stale = count("NEEDS_REAPPROVAL");
  const blocked = count("BLOCKED");
  const allApproved = sections.length > 0 && approved === sections.length;

  const retrieve: Omit<PipelineStep, "key"> =
    checks === 0
      ? { state: "todo", detail: fr ? "Aucun fournisseur comparé" : "No suppliers compared yet" }
      : {
          state: passed === 0 ? "attention" : "done",
          detail: fr
            ? `Contrôles fournisseurs conformes : ${passed} sur ${checks}`
            : `${passed} of ${checks} supplier checks meet requirements`,
        };

  const progress = fr
    ? `Sections approuvées : ${approved} sur ${sections.length}`
    : `${approved} of ${sections.length} sections approved`;
  const act: Omit<PipelineStep, "key"> =
    stale + blocked > 0
      ? {
          state: "attention",
          detail: [
            stale > 0 ? (fr ? `À ré-approuver : ${stale}` : `${stale} to approve again`) : "",
            blocked > 0 ? (fr ? `Bloquées : ${blocked}` : `${blocked} blocked`) : "",
          ]
            .filter(Boolean)
            .join(" · "),
        }
      : allApproved
        ? { state: "done", detail: progress }
        : count("DRAFT") === sections.length
          ? { state: "todo", detail: fr ? "Validations non commencées" : "Sign-offs not started" }
          : { state: "active", detail: progress };

  return [
    {
      key: "INGEST",
      state: "done",
      detail: fr
        ? `Avis enregistré, version ${readiness.current_version_number}`
        : `Notice on file, version ${readiness.current_version_number}`,
    },
    { key: "RETRIEVE", ...retrieve },
    { key: "ACT", ...act },
    // Readiness records no export, so this step is never shown as done.
    allApproved
      ? { key: "AUDIT", state: "active", detail: fr ? "Prêt pour l'export" : "Ready to export" }
      : { key: "AUDIT", state: "todo", detail: fr ? "Après toutes les validations" : "Opens after all sign-offs" },
  ];
}
