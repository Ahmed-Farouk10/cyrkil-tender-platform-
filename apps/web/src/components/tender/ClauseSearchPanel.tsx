"use client";

import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { ArrowRight, Database, FileText, Globe2, Search, Trophy } from "lucide-react";
import { AiDisclosureBadge } from "@/components/shell/AiDisclosureBadge";
import { getMarketAwards, searchTenders } from "@/lib/bffClient";
import { useI18n } from "@/lib/i18n";
import type { MarketAwardRecord, TenderSearchItem } from "@/lib/types";

interface ClauseSearchPanelProps {
  refreshKey: number;
  onOpenMarket?: () => void;
}

const QUICK_CHIPS = [
  "all",
  "pump",
  "IE4",
  "ISO 9001",
  "8413.70",
  "42122220-8",
  "Lyon",
  "Grundfos",
];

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
  onOpenMarket,
}: ClauseSearchPanelProps) {
  const { locale, t } = useI18n();
  const [query, setQuery] = useState("pump");
  const [countryFilter, setCountryFilter] = useState<string>("ALL");
  const [results, setResults] = useState<TenderSearchItem[]>([]);
  const [awards, setAwards] = useState<MarketAwardRecord[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const runSearch = useCallback(async (q: string) => {
    const trimmed = q.trim();
    if (!trimmed) {
      setResults([]);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const res = await searchTenders(trimmed, 15);
      setResults(res.items);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Search failed");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void runSearch(query);
    void getMarketAwards()
      .then((res) => setAwards(res.awards))
      .catch(() => {
        // Non-fatal: active tender search still works even if analytics is unavailable
      });
    // Re-run current search when tender data refreshes (e.g. after v2 ingest)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refreshKey]);

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    void runSearch(query);
  };

  const countries = useMemo(() => {
    const set = new Set<string>();
    for (const item of results) set.add(item.buyer_country);
    for (const aw of awards) set.add(aw.buyer_country);
    return ["ALL", ...Array.from(set).sort()];
  }, [results, awards]);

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

  return (
    <section
      className="glass-panel rounded-2xl p-5 sm:p-6"
      data-testid="unified-research-hub"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <Search className="h-5 w-5 text-highlight" aria-hidden="true" />
            <h2 className="font-display text-lg font-bold text-foreground sm:text-xl">
              {locale === "fr"
                ? "Centre de Recherche Unifié — Appels d'Offres, Clauses & Historique"
                : "Unified Opportunity & Clause Research Hub"}
            </h2>
          </div>
          <p className="mt-1 text-xs text-muted">
            {locale === "fr"
              ? "Interrogez simultanément les appels d'offres actifs (PostgreSQL + RLS), les clauses sourcées et les 14 attributions historiques (DuckDB)."
              : "Search across active monitored tenders, cited clauses (PostgreSQL + RLS), and 14 historical procurement awards (DuckDB) in one query."}
          </p>
        </div>
        <AiDisclosureBadge compact />
      </div>

      {/* Search Form */}
      <form onSubmit={handleSubmit} className="mt-4 flex flex-col gap-2 sm:flex-row">
        <div className="relative flex-1">
          <Search
            className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-muted"
            aria-hidden="true"
          />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={
              locale === "fr"
                ? "Rechercher par produit, pays, acheteur, norme, code SH/CPV (ex: pump, France, 8413.70, IE4, all)…"
                : "Search by product, country, buyer, standard, HS/CPV code (e.g. pump, France, 8413.70, IE4, all)…"
            }
            data-testid="clause-search-input"
            className="w-full rounded-xl border border-border bg-surface-raised py-2.5 pr-3 pl-10 text-sm text-foreground placeholder:text-muted focus:border-highlight/60 focus:outline-none"
          />
        </div>
        <button
          type="submit"
          disabled={loading}
          data-testid="clause-search-btn"
          className="btn-cta px-5 py-2.5 text-xs font-semibold"
        >
          {loading
            ? t("common.loading")
            : locale === "fr"
              ? "Rechercher"
              : "Search"}
        </button>
      </form>

      {/* Quick Chips & Country Filter */}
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
                void runSearch(term);
              }}
              className={`rounded-full border px-2.5 py-0.5 font-mono text-[11px] transition ${
                query.trim().toLowerCase() === term.toLowerCase()
                  ? "border-highlight/60 bg-highlight/15 font-semibold text-highlight"
                  : "border-border bg-surface-raised text-secondary hover:border-highlight/50 hover:text-foreground"
              }`}
            >
              {term === "all"
                ? locale === "fr"
                  ? "tout (all)"
                  : "all"
                : term}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <Globe2 className="h-3.5 w-3.5 text-muted" aria-hidden="true" />
          {countries.map((code) => (
            <button
              key={code}
              type="button"
              onClick={() => setCountryFilter(code)}
              className={`rounded-full border px-2.5 py-0.5 font-mono text-[10px] font-semibold transition ${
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

      {/* Result Summary Strip */}
      <div className="mt-4 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
        <div className="flex items-center justify-between rounded-xl border border-border bg-surface-raised/60 px-3.5 py-2.5">
          <div className="flex items-center gap-2 text-xs text-secondary">
            <Database className="h-4 w-4 text-highlight" aria-hidden="true" />
            <span>
              {locale === "fr"
                ? "Appels d'offres actifs trouvés"
                : "Active Monitored Tenders"}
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
                ? "Attributions historiques correspondantes"
                : "Historical Market Awards"}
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

      {/* Active Tender & Clause Results */}
      <div className="mt-4 space-y-3">
        {filteredTenders.length === 0 &&
        filteredAwards.length === 0 &&
        !loading &&
        !error ? (
          <p className="rounded-xl border border-border bg-surface-raised/50 p-4 text-center text-xs text-muted">
            {locale === "fr"
              ? "Aucun résultat trouvé. Essayez « all », « pump », « IE4 » ou réinitialisez le filtre pays."
              : "No matching opportunities or awards. Try “all”, “pump”, “IE4”, or reset the country filter."}
          </p>
        ) : null}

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
