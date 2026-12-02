"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Search, FileText } from "lucide-react";
import { AiDisclosureBadge } from "@/components/shell/AiDisclosureBadge";
import { searchTenders } from "@/lib/bffClient";
import { useI18n } from "@/lib/i18n";
import type { TenderSearchItem } from "@/lib/types";

interface ClauseSearchPanelProps {
  refreshKey: number;
}

const SUGGESTED_QUERIES = ["separately testable", "IE4", "ATEX"];

export function ClauseSearchPanel({ refreshKey }: ClauseSearchPanelProps) {
  const { locale, t } = useI18n();
  const [query, setQuery] = useState("separately testable");
  const [results, setResults] = useState<TenderSearchItem[]>([]);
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
      const res = await searchTenders(trimmed, 10);
      setResults(res.items);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Search failed");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void runSearch(query);
    // Re-run current search when tender data refreshes (e.g. after v2 ingest)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refreshKey]);

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    void runSearch(query);
  };

  return (
    <section className="glass-panel rounded-2xl p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="font-display text-lg font-semibold text-foreground">
            {t("readiness.searchTitle")}
          </h2>
          <p className="text-xs text-muted">
            {locale === "fr"
              ? "Recherche sémantique & exacte sur les clauses extraites du DCE avec citations vérifiées."
              : "Grounded clause search across tender documents with page citations and verification status."}
          </p>
        </div>
        <AiDisclosureBadge compact />
      </div>

      <form onSubmit={handleSubmit} className="mt-4 flex flex-col gap-2 sm:flex-row">
        <div className="relative flex-1">
          <Search
            className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-muted"
            aria-hidden="true"
          />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t("readiness.searchPlaceholder")}
            data-testid="clause-search-input"
            className="w-full rounded-xl border border-border bg-surface-raised py-2.5 pr-3 pl-9 text-sm text-foreground placeholder:text-muted focus:border-highlight/60 focus:outline-none"
          />
        </div>
        <button
          type="submit"
          disabled={loading}
          data-testid="clause-search-btn"
          className="btn-cta px-5 py-2.5 text-xs font-semibold"
        >
          {loading ? t("common.loading") : locale === "fr" ? "Rechercher" : "Search"}
        </button>
      </form>

      <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
        <span className="text-[11px] text-muted">
          {locale === "fr" ? "Suggestions :" : "Suggested:"}
        </span>
        {SUGGESTED_QUERIES.map((term) => (
          <button
            key={term}
            type="button"
            onClick={() => {
              setQuery(term);
              void runSearch(term);
            }}
            className="rounded-full border border-border bg-surface-raised px-2.5 py-0.5 font-mono text-[11px] text-secondary transition hover:border-highlight/50 hover:text-foreground"
          >
            {term}
          </button>
        ))}
      </div>

      {error ? (
        <div className="mt-4 rounded-xl border border-critical/40 bg-critical/10 p-3 text-xs text-critical">
          {error}
        </div>
      ) : null}

      <div className="mt-4 space-y-3">
        {results.length === 0 && !loading && !error ? (
          <p className="rounded-xl border border-border bg-surface-raised/50 p-4 text-center text-xs text-muted">
            {locale === "fr"
              ? "Aucune clause correspondante trouvée."
              : "No matching clauses found for this query."}
          </p>
        ) : null}

        {results.map((tender) => (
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
                  {tender.title}
                </span>
              </div>
              <span className="rounded-full border border-border px-2 py-0.5 font-mono text-[10px] text-secondary">
                {tender.source_portal} · {tender.buyer_country}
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
                      <FileText className="h-3.5 w-3.5 text-highlight" aria-hidden="true" />
                      <span className="font-semibold text-foreground">
                        {clause.clause_ref}
                      </span>
                      <span className="rounded bg-surface-raised px-1.5 py-0.5 text-[11px] text-secondary">
                        p. {clause.page_number}
                      </span>
                      <span className="text-[11px] text-muted">{clause.category}</span>
                    </div>
                    <AiDisclosureBadge
                      verificationStatus={clause.verification_status}
                      compact
                    />
                  </div>
                  <p className="mt-2 text-sm leading-relaxed text-secondary">
                    {clause.requirement_text}
                  </p>
                </div>
              ))}
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}
