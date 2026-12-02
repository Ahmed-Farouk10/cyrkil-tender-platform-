"use client";

import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import {
  ArrowRight,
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

interface ClauseSearchPanelProps {
  refreshKey: number;
  externalCountry?: string;
  onOpenMarket?: () => void;
  onTenderImported?: (tenderId: string) => void;
}

const QUICK_CHIPS = [
  "all",
  "electronics",
  "solar",
  "water",
  "medical",
  "pump",
  "IE4",
  "8413.70",
];

const QUESTION_CHIPS = [
  "Which water tenders are open in Egypt?",
  "What electronics tenders are open in the US?",
  "What solar tenders are open in France?",
];

const COUNTRY_PILLS = [
  "ALL",
  "FR",
  "DE",
  "ES",
  "IT",
  "US",
  "EG",
  "MA",
  "KE",
  "NG",
  "IN",
  "BR",
  "PL",
  "NL",
];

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

export function ClauseSearchPanel({
  refreshKey,
  externalCountry,
  onOpenMarket,
  onTenderImported,
}: ClauseSearchPanelProps) {
  const { locale, t } = useI18n();
  const [mode, setMode] = useState<"search" | "ask">("search");
  const [query, setQuery] = useState("pump");
  const [question, setQuestion] = useState(QUESTION_CHIPS[0]);
  const [countryFilter, setCountryFilter] = useState<string>("ALL");
  const [results, setResults] = useState<TenderSearchItem[]>([]);
  const [liveData, setLiveData] = useState<LivePortalSearchResponse | null>(
    null
  );
  const [askResult, setAskResult] = useState<AskGroundedResponse | null>(null);
  const [awards, setAwards] = useState<MarketAwardRecord[]>([]);
  const [loading, setLoading] = useState(false);
  const [importingId, setImportingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const runSearch = useCallback(async (q: string, country: string) => {
    const trimmed = q.trim();
    if (!trimmed) {
      setResults([]);
      setLiveData(null);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const [localRes, liveRes] = await Promise.allSettled([
        searchTenders(trimmed, 15),
        searchLivePortals(trimmed, country, 12),
      ]);

      setResults(localRes.status === "fulfilled" ? localRes.value.items : []);
      setLiveData(liveRes.status === "fulfilled" ? liveRes.value : null);

      if (localRes.status === "rejected" && liveRes.status === "rejected") {
        setError("Search failed. Please try again.");
      }
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Search failed");
    } finally {
      setLoading(false);
    }
  }, []);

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
    void runSearch(query, countryFilter);
    void getMarketAwards()
      .then((res) => setAwards(res.awards))
      .catch(() => {
        // Non-fatal
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refreshKey]);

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
      onTenderImported?.(res.tender_id);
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
    const clean = query.trim().toLowerCase();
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
  }, [awards, query, countryFilter]);

  const liveItems: LivePortalNotice[] =
    mode === "ask" && askResult ? askResult.notices : (liveData?.items ?? []);
  const totalLiveCount =
    (liveData?.total_ted ?? 0) +
    (liveData?.total_boamp ?? 0) +
    (liveData?.total_worldbank ?? 0) +
    (liveData?.total_sam ?? 0);

  return (
    <section
      id="unified-research-hub"
      className="glass-panel rounded-2xl p-5 sm:p-6"
      data-testid="unified-research-hub"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <Search className="h-5 w-5 text-highlight" aria-hidden="true" />
            <h2 className="font-display text-lg font-bold text-foreground sm:text-xl">
              {locale === "fr"
                ? "Centre de Recherche Unifié — 4 Portails en Direct & Q&R Zéro Hallucination"
                : "Unified Opportunity & Clause Research Hub"}
            </h2>
          </div>
          <p className="mt-1 text-xs text-muted">
            {locale === "fr"
              ? "Interrogez en direct EU TED, BOAMP France, Banque Mondiale & SAM.gov (USA), votre dossier actif et les attributions historiques."
              : "Search live EU TED, BOAMP France, World Bank & SAM.gov (US), ask natural questions with zero-hallucination citations, and import any notice into Neon."}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-full border border-border bg-surface-raised p-0.5 text-[11px] font-semibold">
            <button
              type="button"
              onClick={() => setMode("search")}
              className={`rounded-full px-3 py-1 transition ${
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
              className={`inline-flex items-center gap-1 rounded-full px-3 py-1 transition ${
                mode === "ask"
                  ? "bg-primary text-white"
                  : "text-secondary hover:text-foreground"
              }`}
            >
              <MessageSquareText className="h-3 w-3" aria-hidden="true" />
              <span>{locale === "fr" ? "Question IA Directe" : "Ask Live Q&A"}</span>
            </button>
          </div>
          <AiDisclosureBadge compact />
        </div>
      </div>

      {/* Search / Ask Form */}
      <form onSubmit={handleSubmit} className="mt-4 flex flex-col gap-2 sm:flex-row">
        <div className="relative flex-1">
          <Search
            className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-muted"
            aria-hidden="true"
          />
          {mode === "ask" ? (
            <input
              type="text"
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              placeholder="Ask e.g. Which water tenders are open in Egypt?"
              data-testid="ask-question-input"
              className="w-full rounded-xl border border-border bg-surface-raised py-2.5 pr-3 pl-10 text-sm text-foreground placeholder:text-muted focus:border-highlight/60 focus:outline-none"
            />
          ) : (
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={
                locale === "fr"
                  ? "Rechercher : electronics, solar, water, pump, IE4, 8413.70, all…"
                  : "Search any topic: electronics, solar, water, pump, IE4, 8413.70, all…"
              }
              data-testid="clause-search-input"
              className="w-full rounded-xl border border-border bg-surface-raised py-2.5 pr-3 pl-10 text-sm text-foreground placeholder:text-muted focus:border-highlight/60 focus:outline-none"
            />
          )}
        </div>
        <button
          type="submit"
          disabled={loading}
          data-testid="clause-search-btn"
          className="btn-cta px-5 py-2.5 text-xs font-semibold"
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

      {/* Chips & Country Filter */}
      {mode === "ask" ? (
        <div className="mt-3 flex flex-wrap items-center gap-1.5">
          <span className="text-[11px] text-muted">
            {locale === "fr" ? "Questions :" : "Ask:"}
          </span>
          {QUESTION_CHIPS.map((qText) => (
            <button
              key={qText}
              type="button"
              onClick={() => {
                setQuestion(qText);
                void runAsk(qText);
              }}
              className="rounded-full border border-border bg-surface-raised px-3 py-1 text-[11px] text-secondary transition hover:border-highlight/50 hover:text-foreground"
            >
              {qText}
            </button>
          ))}
        </div>
      ) : (
        <div className="mt-3 flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] text-muted">
              {locale === "fr" ? "Exemples :" : "Try:"}
            </span>
            {QUICK_CHIPS.map((term) => (
              <button
                key={term}
                type="button"
                onClick={() => {
                  setQuery(term);
                  void runSearch(term, countryFilter);
                }}
                className={`rounded-full border px-2.5 py-0.5 font-mono text-[11px] transition ${
                  query.trim().toLowerCase() === term.toLowerCase()
                    ? "border-highlight/60 bg-highlight/15 font-semibold text-highlight"
                    : "border-border bg-surface-raised text-secondary hover:border-highlight/50 hover:text-foreground"
                }`}
              >
                {term}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-1">
            <Globe2 className="mr-1 h-3.5 w-3.5 text-muted" aria-hidden="true" />
            {COUNTRY_PILLS.map((code) => (
              <button
                key={code}
                type="button"
                onClick={() => handleCountryClick(code)}
                className={`rounded-full border px-2 py-0.5 font-mono text-[10px] font-semibold transition ${
                  countryFilter === code
                    ? "border-primary/60 bg-primary/20 text-foreground"
                    : "border-border bg-surface-raised text-muted hover:text-foreground"
                }`}
              >
                {code}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Grounded Q&A Answer Card */}
      {mode === "ask" && askResult ? (
        <div
          className="mt-4 rounded-xl border border-highlight/40 bg-surface-raised/80 p-4 text-xs"
          data-testid="grounded-ask-card"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-2.5">
            <div className="flex items-center gap-2 font-mono">
              <ShieldCheck className="h-4 w-4 text-success" aria-hidden="true" />
              <span className="font-semibold text-success">
                {askResult.grounding_status}
              </span>
              <span className="text-muted">
                · query=&quot;{askResult.extracted_query}&quot; · country={askResult.extracted_country}
              </span>
            </div>
            <span className="font-mono text-[10px] text-muted">
              {askResult.provider.toUpperCase()} · {askResult.ai_disclosure}
            </span>
          </div>
          <p className="mt-3 whitespace-pre-line text-sm leading-relaxed text-foreground">
            {askResult.answer}
          </p>
        </div>
      ) : null}

      {/* 3-Column Result Summary Strip */}
      <div className="mt-4 grid grid-cols-1 gap-2.5 sm:grid-cols-3">
        <div className="flex items-center justify-between rounded-xl border border-success/30 bg-success/5 px-3.5 py-2.5">
          <div className="flex items-center gap-2 text-xs text-secondary">
            <Radio className="h-4 w-4 text-success" aria-hidden="true" />
            <span>
              {locale === "fr"
                ? "4 Portails Officiels en Direct"
                : "4 Live Global Portals"}
            </span>
          </div>
          <span className="font-mono text-sm font-bold text-success">
            {totalLiveCount.toLocaleString()}
          </span>
        </div>

        <div className="flex items-center justify-between rounded-xl border border-border bg-surface-raised/60 px-3.5 py-2.5">
          <div className="flex items-center gap-2 text-xs text-secondary">
            <Database className="h-4 w-4 text-highlight" aria-hidden="true" />
            <span>
              {locale === "fr"
                ? "Dossier Suivi (Workspace)"
                : "Active Workspace"}
            </span>
          </div>
          <span className="font-mono text-sm font-bold text-foreground">
            {filteredTenders.length}
          </span>
        </div>

        <div className="flex items-center justify-between rounded-xl border border-border bg-surface-raised/60 px-3.5 py-2.5">
          <div className="flex items-center gap-2 text-xs text-secondary">
            <Trophy className="h-4 w-4 text-premium" aria-hidden="true" />
            <span>
              {locale === "fr"
                ? "Attributions Historiques"
                : "Historical Awards"}
            </span>
          </div>
          <span className="font-mono text-sm font-bold text-foreground">
            {filteredAwards.length}
          </span>
        </div>
      </div>

      {error ? (
        <div className="mt-4 rounded-xl border border-critical/40 bg-critical/10 p-3 text-xs text-critical">
          {error}
        </div>
      ) : null}

      <div className="mt-4 space-y-4">
        {/* Live Public Tenders */}
        {liveItems.length > 0 ? (
          <div
            className="rounded-xl border border-success/25 bg-surface/70 p-4"
            data-testid="live-portal-results"
          >
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-2.5">
              <div className="flex items-center gap-2">
                <Radio className="h-4 w-4 text-success" aria-hidden="true" />
                <h3 className="font-display text-sm font-semibold text-foreground">
                  {locale === "fr"
                    ? "Appels d'Offres Publics en Direct (TED · BOAMP · Banque Mondiale · SAM.gov)"
                    : "Live Public Tenders (EU TED · BOAMP · World Bank · SAM.gov)"}
                </h3>
                <span className="rounded-full border border-success/40 bg-success/10 px-2 py-0.5 font-mono text-[10px] font-semibold text-success uppercase">
                  LIVE OFFICIAL
                </span>
              </div>
              {liveData ? (
                <span className="font-mono text-[11px] text-muted">
                  TED: {liveData.total_ted.toLocaleString()} · BOAMP:{" "}
                  {liveData.total_boamp.toLocaleString()} · WB:{" "}
                  {liveData.total_worldbank.toLocaleString()} · SAM:{" "}
                  {liveData.total_sam.toLocaleString()}
                </span>
              ) : null}
            </div>

            <div className="mt-3 grid grid-cols-1 gap-2.5 md:grid-cols-2">
              {liveItems.map((notice) => (
                <div
                  key={notice.id}
                  className="flex flex-col justify-between rounded-xl border border-border bg-surface-raised/70 p-3.5 text-xs transition hover:border-highlight/40"
                >
                  <div>
                    <div className="flex flex-wrap items-center justify-between gap-1.5">
                      <span className="font-mono text-[11px] font-semibold text-highlight">
                        {notice.external_ref}
                      </span>
                      <span className="rounded-full border border-border px-2 py-0.5 font-mono text-[10px] text-secondary">
                        {portalBadgeLabel(notice.portal)} · {notice.country}
                      </span>
                    </div>

                    <div className="mt-1.5 font-medium leading-snug text-foreground">
                      {highlightMatch(
                        notice.title,
                        mode === "ask" ? (askResult?.extracted_query ?? "") : query
                      )}
                    </div>

                    <div className="mt-1 text-[11px] text-muted">
                      {notice.buyer_name}
                    </div>
                  </div>

                  <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-border/60 pt-2 text-[11px]">
                    <div className="font-mono text-muted">
                      {notice.published_on ? `Pub: ${notice.published_on}` : ""}
                      {notice.deadline
                        ? ` · Due: ${notice.deadline.slice(0, 10)}`
                        : " · Deadline in notice"}
                    </div>
                    <div className="flex items-center gap-2.5">
                      <button
                        type="button"
                        data-testid={`import-live-btn-${notice.external_ref}`}
                        disabled={importingId !== null}
                        onClick={() => void handleImportLive(notice)}
                        className="inline-flex items-center gap-1 rounded-full border border-highlight/45 bg-highlight/10 px-2.5 py-0.5 font-mono text-[10px] font-semibold text-highlight transition hover:bg-highlight/20 disabled:opacity-50"
                      >
                        <Download className="h-3 w-3" aria-hidden="true" />
                        <span>
                          {importingId === notice.id
                            ? locale === "fr"
                              ? "Import IA…"
                              : "Importing AI…"
                            : locale === "fr"
                              ? "Importer & Analyser"
                              : "Import & Analyze Live"}
                        </span>
                      </button>
                      <a
                        href={notice.official_url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 font-mono text-[11px] font-semibold text-highlight hover:underline"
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
        {liveItems.length === 0 &&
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
                  {highlightMatch(tender.title, query)}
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
                    {highlightMatch(clause.requirement_text, query)}
                  </p>
                </div>
              ))}
            </div>
          </div>
        ))}

        {/* Matching Historical Awards Preview */}
        {filteredAwards.length > 0 ? (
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
                    {highlightMatch(aw.title, query)}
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
    </section>
  );
}
