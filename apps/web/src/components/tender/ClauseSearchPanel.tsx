"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import {
  ArrowRight,
  Check,
  Copy,
  Database,
  Download,
  ExternalLink,
  FileText,
  Globe2,
  MessageSquareText,
  Radio,
  Search,
  ShieldCheck,
  Trophy,
} from "lucide-react";
import { AiDisclosureBadge } from "@/components/shell/AiDisclosureBadge";
import {
  askCyrkilLive,
  getMarketAwards,
  importLiveTender,
  searchLivePortals,
  searchTenders,
} from "@/lib/bffClient";
import { useI18n } from "@/lib/i18n";
import type {
  AskGroundedResponse,
  LivePortalNotice,
  LivePortalSearchResponse,
  MarketAwardRecord,
  TenderSearchItem,
} from "@/lib/types";

// Last complete search, so coming Back shows it at once. A page reload searches again.
let lastSearch: {
  key: string;
  results: TenderSearchItem[];
  live: LivePortalSearchResponse;
} | null = null;

const searchKey = (query: string, country: string) => JSON.stringify([query, country]);

interface ClauseSearchPanelProps {
  /** Query and country from the URL; read once, on mount. */
  initialQuery: string;
  initialCountry: string;
  onSearch: (query: string, country: string) => void;
  externalCountry?: string;
  onOpenMarket?: () => void;
  onTenderImported?: (
    tenderId: string,
    meta?: { externalRef: string; title: string }
  ) => void;
}

const EXAMPLE_QUERIES = {
  en: ["water pumps", "solar", "hospital equipment"],
  fr: ["pompes à eau", "solaire", "équipement hospitalier"],
};

const QUESTION_CHIPS = [
  "Which water tenders are open in Egypt?",
  "What electronics tenders are open in the US?",
  "What solar tenders are open in France?",
];

const COUNTRY_OPTIONS: Array<{ code: string; label: string }> = [
  { code: "ALL", label: "All Countries" },
  { code: "FR", label: "FR — France" },
  { code: "DE", label: "DE — Germany" },
  { code: "ES", label: "ES — Spain" },
  { code: "IT", label: "IT — Italy" },
  { code: "US", label: "US — United States" },
  { code: "EG", label: "EG — Egypt" },
  { code: "MA", label: "MA — Morocco" },
  { code: "KE", label: "KE — Kenya" },
  { code: "NG", label: "NG — Nigeria" },
  { code: "IN", label: "IN — India" },
  { code: "BR", label: "BR — Brazil" },
  { code: "PL", label: "PL — Poland" },
  { code: "NL", label: "NL — Netherlands" },
  { code: "SA", label: "SA — Saudi Arabia" },
];

const SOURCE_NAMES: Record<keyof LivePortalSearchResponse["sources"], string> = {
  ted: "TED EU",
  boamp: "BOAMP",
  worldbank: "World Bank",
  sam: "SAM.gov",
};

const SOURCE_PORTALS: Record<keyof typeof SOURCE_NAMES, LivePortalNotice["portal"]> = {
  ted: "TED_EU",
  boamp: "BOAMP_FR",
  worldbank: "WORLD_BANK",
  sam: "SAM_GOV",
};

function portalBadgeLabel(portal: LivePortalNotice["portal"]): string {
  switch (portal) {
    case "TED_EU":
      return "TED EU";
    case "BOAMP_FR":
      return "BOAMP FR";
    case "WORLD_BANK":
      return "WORLD BANK";
    case "SAM_GOV":
      return "SAM.GOV US";
  }
}

function highlightMatch(text: string, query: string) {
  const clean = query.trim();
  if (!clean || clean.toLowerCase() === "all" || clean.length < 2) {
    return text;
  }
  const tokens = clean
    .split(/\s+/)
    .filter((t) => t.length >= 2)
    .slice(0, 4);
  if (tokens.length === 0) return text;

  const escaped = tokens.map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  const regex = new RegExp(`(${escaped.join("|")})`, "gi");
  const parts = text.split(regex);
  return (
    <>
      {parts.map((part, idx) =>
        idx % 2 === 1 ? (
          <mark
            key={idx}
            className="rounded bg-highlight/20 px-1 py-0.5 font-semibold text-highlight"
          >
            {part}
          </mark>
        ) : (
          part
        )
      )}
    </>
  );
}

function renderBracketCitations(text: string) {
  const cleaned = text.replace(/\*\*/g, "");
  const parts = cleaned.split(/(\[[A-Za-z0-9._/-]+\])/g);
  return (
    <>
      {parts.map((part, idx) =>
        /^\[[A-Za-z0-9._/-]+\]$/.test(part) ? (
          <span
            key={idx}
            className="mx-0.5 inline-flex items-center rounded border border-primary/30 bg-primary/10 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-primary"
          >
            {part.slice(1, -1)}
          </span>
        ) : (
          part
        )
      )}
    </>
  );
}

function GroundedAnswerLines({ answer }: { answer: string }) {
  const lines = answer
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  return (
    <div className="mt-3 space-y-2.5 text-sm leading-relaxed text-foreground">
      {lines.map((line, idx) => {
        const isBullet = /^[-•*]\s+/.test(line);
        if (isBullet) {
          const content = line.replace(/^[-•*]\s+/, "");
          return (
            <div
              key={idx}
              className="flex items-start gap-2.5 rounded-lg border border-border bg-surface p-2.5 text-xs"
            >
              <span
                className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-primary"
                aria-hidden="true"
              />
              <div className="min-w-0 flex-1 text-secondary">
                {renderBracketCitations(content)}
              </div>
            </div>
          );
        }
        return (
          <p key={idx} className="font-medium text-foreground">
            {renderBracketCitations(line)}
          </p>
        );
      })}
    </div>
  );
}

export function ClauseSearchPanel({
  initialQuery,
  initialCountry,
  onSearch,
  externalCountry,
  onOpenMarket,
  onTenderImported,
}: ClauseSearchPanelProps) {
  const { locale, t } = useI18n();
  const [mode, setMode] = useState<"search" | "ask">("search");
  const startQuery = initialQuery.trim();
  const startCountry = COUNTRY_OPTIONS.some((c) => c.code === initialCountry)
    ? initialCountry
    : "ALL";
  const [restored] = useState(() =>
    lastSearch?.key === searchKey(startQuery, startCountry) ? lastSearch : null
  );
  const [query, setQuery] = useState(startQuery);
  // The query behind the results on screen; null until the first search.
  const [searched, setSearched] = useState<string | null>(restored ? startQuery : null);
  const searchSeq = useRef(0);
  const [question, setQuestion] = useState(QUESTION_CHIPS[0]);
  const [countryFilter, setCountryFilter] = useState<string>(startCountry);
  const [results, setResults] = useState<TenderSearchItem[]>(restored?.results ?? []);
  const [liveData, setLiveData] = useState<LivePortalSearchResponse | null>(
    restored?.live ?? null
  );
  const [askResult, setAskResult] = useState<AskGroundedResponse | null>(null);
  const [awards, setAwards] = useState<MarketAwardRecord[]>([]);
  const [loading, setLoading] = useState(false);
  const [importingId, setImportingId] = useState<string | null>(null);
  const [copiedAnswer, setCopiedAnswer] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const runSearch = useCallback(
    async (q: string, country: string) => {
      const trimmed = q.trim();
      if (!trimmed) return;
      const seq = ++searchSeq.current;
      onSearch(trimmed, country);
      setLoading(true);
      setError(null);
      const [localRes, liveRes] = await Promise.allSettled([
        searchTenders(trimmed, 15),
        searchLivePortals(trimmed, country, 12),
      ]);
      if (seq !== searchSeq.current) return; // a newer search replaced this one

      setResults(localRes.status === "fulfilled" ? localRes.value.items : []);
      setLiveData(liveRes.status === "fulfilled" ? liveRes.value : null);
      setSearched(trimmed);
      if (localRes.status === "fulfilled" && liveRes.status === "fulfilled") {
        lastSearch = {
          key: searchKey(trimmed, country),
          results: localRes.value.items,
          live: liveRes.value,
        };
      }
      if (localRes.status === "rejected" && liveRes.status === "rejected") {
        setError(
          locale === "fr" ? "La recherche a échoué. Réessayez." : "Search failed. Please try again."
        );
      }
      setLoading(false);
    },
    [locale, onSearch]
  );

  const runAsk = useCallback(
    async (qText: string) => {
      const trimmed = qText.trim();
      if (trimmed.length < 2) return;
      setLoading(true);
      setError(null);
      try {
        const res = await askCyrkilLive(
          trimmed,
          locale === "fr" ? "FR" : "EN"
        );
        setAskResult(res);
      } catch (err: unknown) {
        setError(err instanceof Error ? err.message : "Live Q&A failed");
      } finally {
        setLoading(false);
      }
    },
    [locale]
  );

  useEffect(() => {
    if (!restored) void runSearch(startQuery, startCountry); // no-op without a query
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    void getMarketAwards()
      .then((res) => setAwards(res.awards))
      .catch(() => {
        // Non-fatal
      });
  }, []);

  useEffect(() => {
    if (externalCountry && externalCountry !== countryFilter) {
      setMode("search");
      setCountryFilter(externalCountry);
      const nextQ = query.trim() || "all";
      void runSearch(nextQ, externalCountry);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [externalCountry]);

  const handleImportLive = async (notice: LivePortalNotice) => {
    setImportingId(notice.id);
    setError(null);
    try {
      const res = await importLiveTender(notice);
      onTenderImported?.(res.tender_id, {
        externalRef: notice.external_ref,
        title: notice.title,
      });
    } catch (err: unknown) {
      setError(
        err instanceof Error ? err.message : "Failed to import live tender"
      );
    } finally {
      setImportingId(null);
    }
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (mode === "ask") {
      void runAsk(question);
    } else {
      void runSearch(query, countryFilter);
    }
  };

  const handleCountryClick = (code: string) => {
    setCountryFilter(code);
    void runSearch(query, code);
  };

  const filteredTenders = useMemo(() => {
    if (countryFilter === "ALL") return results;
    return results.filter((item) => item.buyer_country === countryFilter);
  }, [results, countryFilter]);

  const filteredAwards = useMemo(() => {
    const clean = (searched ?? "").toLowerCase();
    const isAll = !clean || clean === "all";
    const tokens = isAll ? [] : clean.split(/\s+/).filter(Boolean);

    return awards.filter((aw) => {
      if (countryFilter !== "ALL" && aw.buyer_country !== countryFilter) {
        return false;
      }
      if (isAll) return true;
      const haystack = [
        aw.notice_ref,
        aw.title,
        aw.buyer_name,
        aw.buyer_country,
        aw.cpv_code,
        aw.hs_code ?? "",
        aw.winner_name ?? "",
        aw.winner_country ?? "",
        aw.award_status,
      ]
        .join(" ")
        .toLowerCase();
      return tokens.every((tok) => haystack.includes(tok));
    });
  }, [awards, searched, countryFilter]);

  const liveItems: LivePortalNotice[] =
    mode === "ask" && askResult ? askResult.notices : (liveData?.items ?? []);
  const hasResults = searched !== null || (mode === "ask" && askResult !== null);
  const stale = loading && hasResults;
  const totalLiveCount =
    (liveData?.total_ted ?? 0) +
    (liveData?.total_boamp ?? 0) +
    (liveData?.total_worldbank ?? 0) +
    (liveData?.total_sam ?? 0);

  return (
    <section
      id="unified-research-hub"
      className="glass-panel rounded-xl p-5 sm:p-6"
      data-testid="unified-research-hub"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <Search className="h-4 w-4 text-primary" aria-hidden="true" />
            <h1 className="font-display text-xl font-bold tracking-tight text-foreground sm:text-2xl">
              {locale === "fr" ? "Trouver des appels d'offres" : "Find tenders"}
            </h1>
          </div>
          <p className="mt-1 text-xs text-muted">
            {locale === "fr"
              ? "Interrogez en direct EU TED, BOAMP France, Banque Mondiale & SAM.gov (USA), votre dossier actif et les attributions historiques."
              : "Search live EU TED, BOAMP France, World Bank & SAM.gov (US), ask natural questions with grounded citations, and import notices."}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-lg border border-border bg-surface-raised p-0.5 text-xs font-medium">
            <button
              type="button"
              onClick={() => setMode("search")}
              className={`rounded-md px-3 py-1 transition-colors ${
                mode === "search"
                  ? "bg-primary text-white"
                  : "text-secondary hover:text-foreground"
              }`}
            >
              {locale === "fr" ? "Recherche Portails" : "Portal Search"}
            </button>
            <button
              type="button"
              data-testid="ask-mode-btn"
              onClick={() => setMode("ask")}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1 transition-colors ${
                mode === "ask"
                  ? "bg-primary text-white"
                  : "text-secondary hover:text-foreground"
              }`}
            >
              <MessageSquareText className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{locale === "fr" ? "Question IA Directe" : "Ask Live Q&A"}</span>
            </button>
          </div>
          <AiDisclosureBadge compact />
        </div>
      </div>

      {/* Command Search / Ask Form */}
      <form onSubmit={handleSubmit} className="mt-4 flex flex-col gap-2 sm:flex-row">
        <div className="relative flex-1">
          <Search
            className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-muted"
            aria-hidden="true"
          />
          {mode === "ask" ? (
            <input
              type="text"
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              placeholder="Ask e.g. Which water tenders are open in Egypt?"
              data-testid="ask-question-input"
              className="h-10 w-full rounded-lg border border-border bg-surface-raised pr-3 pl-9 text-sm text-foreground placeholder:text-muted focus:border-primary focus:outline-none"
            />
          ) : (
            <input
              type="text"
              autoFocus
              aria-label={locale === "fr" ? "Rechercher des appels d'offres" : "Search tenders"}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={
                locale === "fr"
                  ? "Que vendez-vous ? Ex. pompes à eau, IE4…"
                  : "What do you sell? e.g. water pumps, IE4…"
              }
              data-testid="clause-search-input"
              className="h-10 w-full rounded-lg border border-border bg-surface-raised pr-3 pl-9 text-sm text-foreground placeholder:text-muted focus:border-primary focus:outline-none"
            />
          )}
        </div>

        {mode === "search" ? (
          <div className="relative flex items-center">
            <Globe2
              className="pointer-events-none absolute left-3 h-3.5 w-3.5 text-muted"
              aria-hidden="true"
            />
            <label htmlFor="portal-country-select" className="sr-only">
              Country filter
            </label>
            <select
              id="portal-country-select"
              value={countryFilter}
              onChange={(e) => handleCountryClick(e.target.value)}
              className="h-10 w-full rounded-lg border border-border bg-surface-raised pr-7 pl-8 text-xs font-medium text-foreground focus:border-primary focus:outline-none sm:w-44"
            >
              {COUNTRY_OPTIONS.map((c) => (
                <option key={c.code} value={c.code} className="bg-surface text-foreground">
                  {c.label}
                </option>
              ))}
            </select>
          </div>
        ) : null}

        <button
          type="submit"
          disabled={loading}
          data-testid="clause-search-btn"
          className="btn-cta h-10 px-5 text-xs font-semibold shrink-0"
        >
          {loading
            ? t("common.loading")
            : mode === "ask"
              ? locale === "fr"
                ? "Demander (Zéro Hallucination)"
                : "Ask Live AI"
              : locale === "fr"
                ? "Rechercher"
                : "Search"}
        </button>
      </form>

      {/* Understated Chips */}
      {mode === "ask" ? (
        <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
          <span className="text-[11px] text-muted">
            {locale === "fr" ? "Questions :" : "Examples:"}
          </span>
          {QUESTION_CHIPS.map((qText) => (
            <button
              key={qText}
              type="button"
              onClick={() => {
                setQuestion(qText);
                void runAsk(qText);
              }}
              className="rounded-md border border-border bg-surface-raised px-2.5 py-1 text-[11px] text-secondary transition-colors hover:border-border-strong hover:text-foreground"
            >
              {qText}
            </button>
          ))}
        </div>
      ) : (
        <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
          <span className="text-[11px] text-muted">
            {locale === "fr" ? "Exemples :" : "Examples:"}
          </span>
          {EXAMPLE_QUERIES[locale].map((term) => (
            <button
              key={term}
              type="button"
              onClick={() => {
                setQuery(term);
                void runSearch(term, countryFilter);
              }}
              className={`rounded-md border px-2.5 py-1 text-[11px] transition-colors ${
                query.trim().toLowerCase() === term
                  ? "border-primary/40 bg-primary/12 font-semibold text-primary"
                  : "border-border bg-surface-raised text-secondary hover:border-border-strong hover:text-foreground"
              }`}
            >
              {term}
            </button>
          ))}
        </div>
      )}

      {mode === "search" && liveData
        ? (Object.keys(SOURCE_NAMES) as Array<keyof typeof SOURCE_NAMES>)
            .filter((key) => liveData.sources[key] === "error")
            .map((key) => (
              <p key={key} role="status" className="mt-2 text-[11px] text-caution">
                {SOURCE_NAMES[key]} {locale === "fr" ? "indisponible" : "unavailable"}
              </p>
            ))
        : null}

      {/* Stale results stay visible but dimmed while the next search loads */}
      <div
        aria-busy={loading}
        data-testid="search-results"
        className={`transition-opacity duration-200 ease-out ${stale ? "pointer-events-none opacity-50" : ""}`}
      >
        {/* Grounded Q&A Answer Card */}
        {mode === "ask" && askResult ? (
          <div
            className="mt-4 rounded-xl border border-primary/30 bg-surface-raised/60 p-4 text-xs"
            data-testid="grounded-ask-card"
          >
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-2.5">
              <div className="flex flex-wrap items-center gap-2 font-mono">
                <ShieldCheck className="h-4 w-4 text-success" aria-hidden="true" />
                <span className="font-semibold text-success">
                  {askResult.grounding_status === "VERIFIED_ZERO_HALLUCINATION"
                    ? "Verified Grounded · Zero Fabricated Refs"
                    : askResult.grounding_status === "NO_MATCHING_NOTICES"
                      ? "No Matching Live Notices"
                      : "Deterministic Verified Summary"}
                </span>
                <span className="text-muted">
                  · query=&quot;{askResult.extracted_query}&quot; · country={askResult.extracted_country}
                </span>
              </div>
              <div className="flex items-center gap-2">
                <span className="font-mono text-[10px] text-muted">
                  {askResult.provider.toUpperCase()} · {askResult.ai_disclosure}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    void navigator.clipboard?.writeText(askResult.answer);
                    setCopiedAnswer(true);
                    setTimeout(() => setCopiedAnswer(false), 2000);
                  }}
                  className="btn-secondary inline-flex items-center gap-1 px-2 py-1 text-[10px]"
                >
                  {copiedAnswer ? (
                    <Check className="h-3 w-3 text-success" />
                  ) : (
                    <Copy className="h-3 w-3" />
                  )}
                  {copiedAnswer ? "Copied" : "Copy"}
                </button>
              </div>
            </div>
            <GroundedAnswerLines answer={askResult.answer} />
          </div>
        ) : null}

        {/* 3-Column Result Summary Strip */}
        {hasResults ? (
          <div className="mt-4 grid grid-cols-1 divide-y divide-border rounded-lg border border-border bg-surface-raised/50 sm:grid-cols-3 sm:divide-x sm:divide-y-0">
            <div className="flex items-center justify-between px-3.5 py-2.5">
              <div className="flex items-center gap-2 text-xs text-secondary">
                <Radio className="h-3.5 w-3.5 text-success" aria-hidden="true" />
                <span>
                  {locale === "fr"
                    ? "4 Portails Officiels en Direct"
                    : "4 Live Global Portals"}
                </span>
              </div>
              <span className="font-mono text-sm font-bold tabular-nums text-success">
                {totalLiveCount.toLocaleString()}
              </span>
            </div>

            <div className="flex items-center justify-between px-3.5 py-2.5">
              <div className="flex items-center gap-2 text-xs text-secondary">
                <Database className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
                <span>
                  {locale === "fr"
                    ? "Dossier Suivi (Workspace)"
                    : "Active Workspace"}
                </span>
              </div>
              <span className="font-mono text-sm font-bold tabular-nums text-foreground">
                {filteredTenders.length}
              </span>
            </div>

            <div className="flex items-center justify-between px-3.5 py-2.5">
              <div className="flex items-center gap-2 text-xs text-secondary">
                <Trophy className="h-3.5 w-3.5 text-premium" aria-hidden="true" />
                <span>
                  {locale === "fr"
                    ? "Attributions Historiques"
                    : "Historical Awards"}
                </span>
              </div>
              <span className="font-mono text-sm font-bold tabular-nums text-foreground">
                {filteredAwards.length}
              </span>
            </div>
          </div>
        ) : null}

        {error ? (
          <div className="mt-4 rounded-lg border border-critical/35 bg-critical/10 p-3 text-xs text-critical">
            {error}
          </div>
        ) : null}

        <div className="mt-4 space-y-4">
          {/* Skeleton Loader */}
          {loading && liveItems.length === 0 ? (
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
              <div className="skeleton h-28 w-full" />
              <div className="skeleton h-28 w-full" />
            </div>
          ) : null}

          {/* Live Public Tenders */}
          {liveItems.length > 0 ? (
            <div
              className="rounded-xl border border-border bg-surface-raised/40 p-4"
              data-testid="live-portal-results"
            >
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-2.5">
                <div className="flex items-center gap-2">
                  <span className="h-2 w-2 rounded-full bg-success" aria-hidden="true" />
                  <h3 className="font-display text-sm font-semibold text-foreground">
                    {locale === "fr"
                      ? "Appels d'Offres Publics en Direct (TED · BOAMP · Banque Mondiale · SAM.gov)"
                      : "Live Public Tenders (EU TED · BOAMP · World Bank · SAM.gov)"}
                  </h3>
                  <span className="rounded-md border border-success/30 bg-success/10 px-2 py-0.5 font-mono text-[10px] font-semibold text-success uppercase">
                    LIVE OFFICIAL
                  </span>
                </div>
                {mode === "search" && liveData ? (
                  <ul className="flex w-full flex-wrap gap-x-4 gap-y-1 text-[11px] tabular-nums text-muted">
                    {(Object.keys(SOURCE_NAMES) as Array<keyof typeof SOURCE_NAMES>)
                      .filter((key) => liveData.sources[key] === "ok")
                      .map((key) => {
                        const shown = liveData.items.filter((n) => n.portal === SOURCE_PORTALS[key]).length;
                        const total = liveData[`total_${key}`].toLocaleString();
                        return (
                          <li key={key}>
                            <span className="font-semibold text-secondary">{SOURCE_NAMES[key]}:</span>{" "}
                            {locale === "fr"
                              ? `Affichage de ${shown} sur ${total}`
                              : `Showing ${shown} of ${total}`}
                          </li>
                        );
                      })}
                  </ul>
                ) : null}
              </div>

              <div className="mt-3 grid grid-cols-1 gap-2.5 md:grid-cols-2">
                {liveItems.map((notice) => (
                  <div
                    key={notice.id}
                    className="flex flex-col justify-between rounded-lg border border-border bg-surface p-3.5 text-xs transition-colors hover:border-border-strong"
                  >
                    <div>
                      <div className="flex flex-wrap items-center justify-between gap-1.5">
                        <span className="font-mono text-[11px] font-semibold text-primary">
                          {notice.external_ref}
                        </span>
                        <span className="rounded-md border border-border bg-surface-raised px-2 py-0.5 font-mono text-[10px] text-secondary">
                          {portalBadgeLabel(notice.portal)} · {notice.country}
                        </span>
                      </div>

                      <div className="mt-1.5 font-medium leading-snug text-foreground">
                        {highlightMatch(
                          notice.title,
                          mode === "ask" ? (askResult?.extracted_query ?? "") : (searched ?? "")
                        )}
                      </div>

                      <div className="mt-1 text-[11px] text-muted">
                        {notice.buyer_name}
                      </div>
                    </div>

                    <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-border pt-2.5 text-[11px]">
                      <div className="font-mono tabular-nums text-muted">
                        {notice.published_on ? `Pub: ${notice.published_on}` : ""}
                        {notice.deadline
                          ? ` · Due: ${notice.deadline.slice(0, 10)}`
                          : " · Deadline in notice"}
                      </div>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          data-testid={`import-live-btn-${notice.external_ref}`}
                          disabled={importingId !== null}
                          onClick={() => void handleImportLive(notice)}
                          className="inline-flex items-center gap-1 rounded-md border border-primary/35 bg-primary/10 px-2.5 py-1 font-mono text-[10px] font-semibold text-primary transition-colors hover:bg-primary/20 disabled:opacity-50"
                        >
                          <Download className="h-3 w-3" aria-hidden="true" />
                          <span>
                            {importingId === notice.id
                              ? locale === "fr"
                                ? "Sélection…"
                                : "Selecting…"
                              : locale === "fr"
                                ? "Sélectionner & Ouvrir"
                                : "Select & Open in Workspace"}
                          </span>
                        </button>
                        <a
                          href={notice.official_url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 font-mono text-[11px] font-medium text-secondary hover:text-foreground hover:underline"
                        >
                          <span>
                            {locale === "fr" ? "Avis officiel" : "Official Notice"}
                          </span>
                          <ExternalLink className="h-3 w-3" aria-hidden="true" />
                        </a>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ) : null}

          {/* Empty State */}
          {hasResults &&
          liveItems.length === 0 &&
          filteredTenders.length === 0 &&
          filteredAwards.length === 0 &&
          !loading &&
          !error ? (
            <p className="rounded-xl border border-border bg-surface-raised/50 p-4 text-center text-xs text-muted">
              {locale === "fr"
                ? "Aucun résultat trouvé. Essayez « all », « electronics », « water » ou réinitialisez le filtre pays."
                : "No matching opportunities or awards. Try “all”, “electronics”, “water”, or reset the country filter."}
            </p>
          ) : null}

          {/* Active Workspace Tenders & Clauses */}
          {filteredTenders.map((tender) => (
            <div
              key={tender.id}
              className="rounded-xl border border-border bg-surface-raised/60 p-4"
            >
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-2.5">
                <div>
                  <span className="font-mono text-xs font-semibold text-highlight">
                    {tender.external_ref}
                  </span>
                  <span className="mx-2 text-muted">·</span>
                  <span className="text-sm font-medium text-foreground">
                    {highlightMatch(tender.title, searched ?? "")}
                  </span>
                </div>
                <span className="rounded-full border border-border px-2.5 py-0.5 font-mono text-[10px] text-secondary">
                  {tender.source_portal} · {tender.buyer_country} · {tender.sector_code}
                </span>
              </div>

              <div className="mt-3 space-y-2.5">
                {tender.matching_clauses.map((clause) => (
                  <div
                    key={clause.id}
                    className="rounded-xl border border-border bg-surface/80 p-3"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2 font-mono text-xs">
                        <FileText
                          className="h-3.5 w-3.5 text-highlight"
                          aria-hidden="true"
                        />
                        <span className="font-semibold text-foreground">
                          Clause {clause.clause_ref}
                        </span>
                        <span className="rounded bg-surface-raised px-1.5 py-0.5 text-[11px] text-secondary">
                          p. {clause.page_number}
                        </span>
                        <span className="text-[11px] text-muted">
                          {clause.category}
                        </span>
                      </div>
                      <AiDisclosureBadge
                        verificationStatus={clause.verification_status}
                        compact
                      />
                    </div>
                    <p className="mt-2 text-sm leading-relaxed text-secondary">
                      {highlightMatch(clause.requirement_text, searched ?? "")}
                    </p>
                  </div>
                ))}
              </div>
            </div>
          ))}

          {/* Matching Historical Awards Preview */}
          {searched !== null && filteredAwards.length > 0 ? (
            <div className="rounded-xl border border-border bg-surface/70 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Trophy className="h-4 w-4 text-premium" aria-hidden="true" />
                  <h3 className="font-display text-sm font-semibold text-foreground">
                    {locale === "fr"
                      ? "Références Historiques d'Attribution (DuckDB)"
                      : "Matching Historical Market Awards (DuckDB)"}
                  </h3>
                </div>
                {onOpenMarket ? (
                  <button
                    type="button"
                    onClick={onOpenMarket}
                    className="inline-flex items-center gap-1 font-mono text-[11px] font-semibold text-highlight transition hover:underline"
                  >
                    <span>
                      {locale === "fr"
                        ? "Explorer dans Intelligence Marché"
                        : "Deep-dive in Market Intelligence"}
                    </span>
                    <ArrowRight className="h-3 w-3" aria-hidden="true" />
                  </button>
                ) : null}
              </div>

              <div className="mt-3 grid grid-cols-1 gap-2.5 md:grid-cols-2">
                {filteredAwards.slice(0, 6).map((aw) => (
                  <div
                    key={aw.notice_ref}
                    className="rounded-xl border border-border bg-surface-raised/70 p-3 text-xs"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-[11px] font-semibold text-highlight">
                        {aw.notice_ref}
                      </span>
                      <span className="rounded-full border border-border px-2 py-0.5 font-mono text-[10px] text-secondary">
                        {aw.buyer_country} · {aw.award_status}
                      </span>
                    </div>
                    <div className="mt-1 font-medium text-foreground">
                      {highlightMatch(aw.title, searched ?? "")}
                    </div>
                    <div className="mt-1 text-[11px] text-muted">
                      {aw.buyer_name}
                      {aw.winner_name ? ` · Winner: ${aw.winner_name}` : ""}
                      {aw.awarded_value
                        ? ` (${aw.awarded_value} ${aw.currency})`
                        : ""}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ) : null}
        </div>
      </div>
    </section>
  );
}
