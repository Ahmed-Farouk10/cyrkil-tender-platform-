"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { BarChart3, ExternalLink, Info, Radio, RefreshCw, Search, Trophy } from "lucide-react";
import { BffHttpError, getLiveMarketAwards, getMarketAwards, getMarketDemand } from "@/lib/bffClient";
import { useI18n } from "@/lib/i18n";
import type {
  DemandDimension,
  LiveMarketAwardItem,
  MarketAwardsResponse,
  MarketDataScope,
  MarketDemandResponse,
  MarketPeriodCovered,
  TenderSummaryItem,
} from "@/lib/types";

const STOP_WORDS = new Set([
  "supply",
  "services",
  "service",
  "procurement",
  "contract",
  "project",
  "works",
  "tender",
  "france",
  "united",
  "states",
  "egypt",
  "national",
  "public",
  "general",
  "equipments",
  "equipment",
  "system",
  "systems",
]);

const CPV_DIVISION_TOPICS: Record<string, string> = {
  "09": "energy",
  "30": "office",
  "31": "electrical",
  "32": "telecom",
  "33": "medical",
  "34": "transport",
  "35": "security",
  "38": "laboratory",
  "39": "furniture",
  "42": "machinery",
  "44": "construction",
  "45": "construction",
  "48": "software",
  "50": "maintenance",
  "71": "engineering",
  "72": "it",
  "73": "research",
  "79": "consulting",
  "85": "health",
  "90": "environment",
};

function deriveTopicQuery(tender?: TenderSummaryItem): string {
  if (!tender || tender.is_simulated_seed) return "all";
  const cpvDivision = tender.sector_code?.replace(/\D/g, "").slice(0, 2);
  if (cpvDivision && CPV_DIVISION_TOPICS[cpvDivision]) {
    return CPV_DIVISION_TOPICS[cpvDivision];
  }
  const words = tender.title
    .replace(/[^a-zA-Z0-9\s]/g, " ")
    .split(/\s+/)
    .map((w) => w.trim())
    .filter((w) => w.length > 3 && !STOP_WORDS.has(w.toLowerCase()));
  return words[0]?.toLowerCase() || tender.buyer_country || "all";
}

const DIMENSIONS: Array<{ id: DemandDimension; en: string; fr: string }> = [
  { id: "buyer", en: "Buyer", fr: "Acheteur" },
  { id: "country", en: "Country", fr: "Pays" },
  { id: "season", en: "Season", fr: "Saison" },
  { id: "code", en: "HS / CPV", fr: "SH / CPV" },
];

const th = "px-3 py-2 text-left font-mono text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)]";
const td = "px-3 py-2 align-top text-xs text-[var(--text-secondary)]";
const num = "px-3 py-2 text-right font-mono text-xs tabular-nums";

function ScopeBanner({ scope, period }: { scope: MarketDataScope; period: MarketPeriodCovered }) {
  const { locale } = useI18n();
  return (
    <div
      data-testid="market-scope-banner"
      className="flex flex-wrap items-start gap-3 rounded-lg border border-caution/30 bg-caution/10 p-3 text-xs text-secondary"
    >
      <Info className="mt-0.5 h-4 w-4 shrink-0 text-caution" aria-hidden="true" />
      <div className="space-y-1">
        <div className="flex flex-wrap items-center gap-2">
          {scope.seed_badge && (
            <span className="rounded-md border border-premium/35 bg-premium/10 px-2 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-wider text-premium">
              {scope.seed_badge}
            </span>
          )}
          <span className="font-mono text-[11px] text-foreground">
            {locale === "fr" ? "Période couverte" : "Period covered"}: {period.from} → {period.to} ({period.basis})
          </span>
        </div>
        <p>
          {locale === "fr" ? "Périmètre" : "Data scope"}: {scope.record_count}{" "}
          {locale === "fr" ? "avis" : "notices"} · {scope.buyer_countries.join(", ")} · CPV{" "}
          {scope.cpv_codes.join(", ")} · HS {scope.hs_codes.join(", ")}
        </p>
        <p className="font-semibold text-caution">{scope.disclaimer}</p>
      </div>
    </div>
  );
}

export function MarketIntelligenceView({
  refreshKey,
  activeTender,
}: {
  refreshKey: number;
  activeTender?: TenderSummaryItem;
}) {
  const { locale, t } = useI18n();
  const isLiveTender = Boolean(activeTender && !activeTender.is_simulated_seed);
  const derivedTopic = useMemo(() => deriveTopicQuery(activeTender), [activeTender]);
  const [demand, setDemand] = useState<MarketDemandResponse | null>(null);
  const [awards, setAwards] = useState<MarketAwardsResponse | null>(null);
  const [dimension, setDimension] = useState<DemandDimension>("buyer");
  const [awardQuery, setAwardQuery] = useState("");
  const [countryFilter, setCountryFilter] = useState("ALL");
  const [reasonFilter, setReasonFilter] = useState<"ALL" | "PUBLISHED" | "UNPUBLISHED">("ALL");
  const [liveAwards, setLiveAwards] = useState<LiveMarketAwardItem[]>([]);
  const [liveAwardsQuery, setLiveAwardsQuery] = useState(derivedTopic);
  const [liveAwardsLoading, setLiveAwardsLoading] = useState(true);
  const [liveAwardsError, setLiveAwardsError] = useState<string | null>(null);
  const liveAwardsQueryRef = useRef(liveAwardsQuery);
  liveAwardsQueryRef.current = liveAwardsQuery;
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const fetchLiveAwards = useCallback(async (query: string) => {
    setLiveAwardsLoading(true);
    setLiveAwardsError(null);
    try {
      const res = await getLiveMarketAwards(query.trim() || "all");
      setLiveAwards(res.items);
    } catch (err) {
      setLiveAwardsError(err instanceof BffHttpError ? err.message : String(err));
    } finally {
      setLiveAwardsLoading(false);
    }
  }, []);

  useEffect(() => {
    setLiveAwardsQuery(derivedTopic);
    void fetchLiveAwards(derivedTopic);
  }, [activeTender?.id, derivedTopic, fetchLiveAwards]);

  const awardCountries = useMemo(() => {
    if (!awards) return ["ALL"];
    const set = new Set(awards.awards.map((a) => a.buyer_country));
    return ["ALL", ...Array.from(set).sort()];
  }, [awards]);

  const filteredAwards = useMemo(() => {
    if (!awards) return [];
    const tokens = awardQuery.trim().toLowerCase().split(/\s+/).filter(Boolean);
    return awards.awards.filter((a) => {
      if (countryFilter !== "ALL" && a.buyer_country !== countryFilter) return false;
      if (reasonFilter === "PUBLISHED" && !a.official_reasons_published) return false;
      if (reasonFilter === "UNPUBLISHED" && a.official_reasons_published) return false;
      if (tokens.length === 0) return true;
      const hay = [
        a.notice_ref,
        a.title,
        a.buyer_name,
        a.buyer_country,
        a.cpv_code,
        a.hs_code ?? "",
        a.winner_name ?? "",
        a.award_status,
      ]
        .join(" ")
        .toLowerCase();
      return tokens.every((tok) => hay.includes(tok));
    });
  }, [awards, awardQuery, countryFilter, reasonFilter]);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [d, a] = await Promise.all([getMarketDemand(), getMarketAwards()]);
      setDemand(d);
      setAwards(a);
      void fetchLiveAwards(liveAwardsQueryRef.current);
    } catch (err) {
      setError(err instanceof BffHttpError ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [fetchLiveAwards]);

  useEffect(() => {
    void load();
  }, [load, refreshKey]);

  const soWhatTakeaway = useMemo(() => {
    if (!awards || awards.awards.length === 0) return null;
    const totalAwards = awards.awards.length;
    const publishedCount = awards.awards.filter((a) => a.official_reasons_published).length;
    const unpublishedCount = totalAwards - publishedCount;
    const publishedPct = Math.round((publishedCount / totalAwards) * 100);
    const topCompetitor = awards.competitors.reduce<MarketAwardsResponse["competitors"][number] | null>(
      (best, cur) => (!best || cur.wins > best.wins ? cur : best),
      null,
    );
    if (locale === "fr") {
      return `À retenir : ${publishedCount} attributions sur ${totalAwards} (${publishedPct} %) publient des motifs officiels contre ${unpublishedCount} sans motif officiel publié${topCompetitor ? `, et ${topCompetitor.winner_name} mène avec ${topCompetitor.wins} attributions` : ""}.`;
    }
    return `So what: ${publishedCount} of ${totalAwards} awards (${publishedPct}%) publish official reasons vs. ${unpublishedCount} without published reasons${topCompetitor ? `, and ${topCompetitor.winner_name} leads with ${topCompetitor.wins} wins` : ""}.`;
  }, [awards, locale]);

  const liveAwardsSection = (
    <section className="glass-panel rounded-xl p-6" data-testid="live-market-awards-panel">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-4">
        <div className="flex items-center gap-2.5">
          <Radio className="h-4 w-4 text-success" aria-hidden="true" />
          <div>
            <h2 className="text-base font-semibold tracking-tight text-foreground sm:text-lg">
              {locale === "fr"
                ? "Attributions Officielles en Direct (EU TED & Banque Mondiale)"
                : "Live Official Contract Awards (EU TED & World Bank)"}
            </h2>
            <p className="font-mono text-xs text-muted">
              {isLiveTender && activeTender
                ? `Auto-filtered for ${activeTender.external_ref} (${derivedTopic})`
                : "Real-time award notices fetched directly from TED CAN & World Bank APIs"}
            </p>
          </div>
        </div>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void fetchLiveAwards(liveAwardsQuery);
          }}
          className="flex items-center gap-2"
        >
          <input
            type="text"
            value={liveAwardsQuery}
            onChange={(e) => setLiveAwardsQuery(e.target.value)}
            placeholder={
              locale === "fr"
                ? "Thème (ex. eau, solaire, all)"
                : "Topic (e.g. water, solar, all)"
            }
            className="h-8 rounded-lg border border-border bg-surface-raised px-3 text-xs text-foreground focus:border-primary focus:outline-none"
          />
          <button
            type="submit"
            disabled={liveAwardsLoading}
            className="btn-secondary h-8 px-3 font-mono text-xs disabled:opacity-50"
          >
            {liveAwardsLoading
              ? locale === "fr"
                ? "Chargement…"
                : "Loading…"
              : locale === "fr"
                ? "Actualiser"
                : "Fetch Live"}
          </button>
        </form>
      </div>

      {liveAwardsError ? (
        <div
          role="alert"
          className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-critical/35 bg-critical/10 p-3 text-xs text-critical"
        >
          <span>
            {t("common.error")}: {liveAwardsError}
          </span>
          <button
            type="button"
            onClick={() => void fetchLiveAwards(liveAwardsQuery)}
            className="rounded-md border border-critical/40 bg-critical/10 px-2.5 py-1 font-mono text-[11px] font-semibold text-critical transition-colors hover:bg-critical/20"
          >
            {locale === "fr" ? "Réessayer" : "Retry"}
          </button>
        </div>
      ) : null}

      {liveAwardsLoading && liveAwards.length === 0 ? (
        <div className="py-8 text-center text-xs text-muted">
          {locale === "fr"
            ? "Chargement des attributions officielles en direct…"
            : "Loading live official awards…"}
        </div>
      ) : !liveAwardsLoading && !liveAwardsError && liveAwards.length === 0 ? (
        <div className="mt-4 rounded-lg border border-dashed border-border bg-surface-raised/40 p-6 text-center text-xs text-muted">
          {locale === "fr"
            ? "Aucune attribution officielle en direct ne correspond à cette recherche."
            : "No live official contract awards matched this query."}
        </div>
      ) : liveAwards.length > 0 ? (
        <div
          className={`mt-4 grid gap-3 transition-opacity duration-150 md:grid-cols-2 ${
            liveAwardsLoading ? "opacity-60" : "opacity-100"
          }`}
        >
          {liveAwards.map((la) => (
          <div
            key={la.id}
            className="rounded-lg border border-border bg-surface-raised/50 p-4 text-xs"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="font-mono font-semibold text-primary">{la.notice_ref}</span>
              <span className="rounded-md border border-success/30 bg-success/10 px-2 py-0.5 font-mono text-[10px] font-semibold text-success">
                {la.portal} · {la.country}
              </span>
            </div>
            <div className="mt-1.5 font-medium text-foreground">{la.title}</div>
            <div className="mt-1 text-[11px] text-muted">
              {la.buyer_name}
              {la.winner_name ? ` · Winner: ${la.winner_name}` : ""}
              {la.awarded_value ? ` · Value: ${la.awarded_value}` : ""}
            </div>
            <div className="mt-2 flex items-center justify-between gap-2 border-t border-border pt-2">
              <span className="italic text-[11px] text-muted">{la.reason_disclosure}</span>
              <a
                href={la.official_url}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 font-mono text-[11px] font-semibold text-primary hover:underline"
              >
                <span>Official</span>
                <ExternalLink className="h-3 w-3" aria-hidden="true" />
              </a>
            </div>
          </div>
          ))}
        </div>
      ) : null}
    </section>
  );

  return (
    <div className="space-y-6" data-testid="market-intelligence-view">
      {activeTender ? (
        <div className="flex flex-wrap items-center gap-2 rounded-lg border border-border bg-surface px-3.5 py-2 text-xs">
          <span
            className={`rounded-md border px-2 py-0.5 font-mono text-[10px] font-semibold uppercase ${
              activeTender.is_simulated_seed
                ? "border-premium/35 bg-premium/10 text-premium"
                : "border-success/35 bg-success/10 text-success"
            }`}
          >
            {activeTender.is_simulated_seed ? "SEED" : "LIVE"}
          </span>
          <span className="font-mono font-semibold text-primary">
            {activeTender.external_ref}
          </span>
          <span className="truncate text-secondary">{activeTender.title}</span>
        </div>
      ) : null}

      <div className="space-y-4">
        <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-border pb-2">
          <h2 className="text-sm font-semibold uppercase tracking-wider text-foreground">
            {locale === "fr" ? "Jeu de données de référence (simulé)" : "Reference dataset (simulated)"}
          </h2>
          <p className="text-xs text-muted">
            {locale === "fr"
              ? "Analyse de la demande et registre des attributions simulés pour comparer quantités demandées, attributions prouvées et motifs."
              : "Simulated demand analysis and award register used as a baseline for requested vs. proven awarded quantities and reasons."}
          </p>
        </div>

        {soWhatTakeaway ? (
          <p className="rounded-lg border border-primary/25 bg-primary/5 px-3.5 py-2.5 text-xs text-foreground">
            {soWhatTakeaway}
          </p>
        ) : null}

        {/* Demand Analysis */}
      <section className="glass-panel rounded-xl p-6" data-testid="market-demand-panel">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-border pb-4">
          <div className="flex items-center gap-2.5">
            <BarChart3 className="h-4 w-4 text-primary" aria-hidden="true" />
            <div>
              <h2 className="text-base font-semibold tracking-tight text-foreground sm:text-lg">
                {locale === "fr" ? "Analyse de la demande" : "Demand Analysis"}
              </h2>
              <p className="font-mono text-xs text-muted">
                {locale === "fr"
                  ? "Quantités demandées ≠ quantités attribuées prouvées"
                  : "Requested quantities ≠ proven awarded quantities"}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => void load()}
            disabled={loading}
            className="btn-secondary inline-flex items-center gap-1.5 px-3 py-1.5 text-xs"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} aria-hidden="true" />
            {t("common.refresh")}
          </button>
        </div>

        {error && (
          <div role="alert" className="mt-4 rounded-lg border border-critical/35 bg-critical/10 p-3 text-xs text-critical">
            {t("common.error")}: {error}
          </div>
        )}

        {loading && !demand ? (
          <div className="py-8 text-center text-sm text-[var(--text-muted)]">{t("common.loading")}</div>
        ) : demand ? (
          <div className="mt-4 space-y-4">
            <ScopeBanner scope={demand.data_scope} period={demand.period_covered} />
            <div role="tablist" aria-label="Demand dimension" className="flex flex-wrap gap-2">
              {DIMENSIONS.map((d) => (
                <button
                  key={d.id}
                  type="button"
                  role="tab"
                  aria-selected={dimension === d.id}
                  onClick={() => setDimension(d.id)}
                  className={`rounded-full border px-3 py-1 text-xs font-medium transition ${
                    dimension === d.id
                      ? "border-[var(--accent-highlight)] bg-primary/15 text-[var(--text-primary)]"
                      : "border-[var(--border-default)] text-[var(--text-secondary)] hover:border-[var(--accent-highlight)]"
                  }`}
                >
                  {locale === "fr" ? d.fr : d.en}
                </button>
              ))}
            </div>
            <div className="overflow-x-auto rounded-xl border border-[var(--border-default)]">
              <table className="w-full min-w-[640px]">
                <thead className="bg-[var(--bg-surface-raised)]">
                  <tr>
                    <th className={th}>{DIMENSIONS.find((d) => d.id === dimension)?.[locale === "fr" ? "fr" : "en"]}</th>
                    <th className={`${th} text-right`}>{locale === "fr" ? "Avis" : "Notices"}</th>
                    <th className={`${th} text-right`} title={demand.definitions.quantity_requested_in_tenders}>
                      {locale === "fr" ? "Qté demandée (appels d'offres)" : "Qty requested in tenders"}
                    </th>
                    <th className={`${th} text-right`}>{locale === "fr" ? "Attributions publiées" : "Published awards"}</th>
                    <th className={`${th} text-right`} title={demand.definitions.quantity_proven_awarded}>
                      {locale === "fr" ? "Qté attribuée prouvée" : "Qty proven awarded"}
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-default)]">
                  {demand.breakdowns[dimension].map((r) => (
                    <tr key={`${r.group_key}-${r.quantity_unit}`}>
                      <td className={`${td} text-[var(--text-primary)]`}>{r.group_key}</td>
                      <td className={`${num} text-[var(--text-secondary)]`}>{r.tender_notices}</td>
                      <td className={`${num} text-[var(--text-secondary)]`}>
                        {r.quantity_requested_in_tenders} {r.quantity_unit}
                      </td>
                      <td className={`${num} text-[var(--text-secondary)]`}>{r.awards_with_published_quantity}</td>
                      <td className={`${num} font-semibold text-success`}>
                        <div>{r.quantity_proven_awarded} {r.quantity_unit}</div>
                        {Number(r.quantity_requested_in_tenders) > 0 ? (
                          <div className="mt-1 ml-auto h-1.5 w-24 overflow-hidden rounded-full bg-surface-raised">
                            <div
                              className="h-full rounded-full bg-success"
                              style={{
                                width: `${Math.min(
                                  100,
                                  Math.round(
                                    (Number(r.quantity_proven_awarded) /
                                      Number(r.quantity_requested_in_tenders)) *
                                      100
                                  )
                                )}%`,
                              }}
                            />
                          </div>
                        ) : null}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        ) : null}
      </section>

      {/* Award Register & Competitors */}
      {awards && (
        <section className="glass-panel rounded-2xl p-6" data-testid="market-awards-panel">
          <div className="flex items-center gap-2.5 border-b border-[var(--border-default)] pb-4">
            <Trophy className="h-5 w-5 text-[var(--accent-highlight)]" aria-hidden="true" />
            <div>
              <h2 className="text-lg font-semibold tracking-tight text-[var(--text-primary)]">
                {locale === "fr" ? "Registre des attributions & concurrents" : "Award Register & Competitor Analysis"}
              </h2>
              <p className="font-mono text-xs text-[var(--text-muted)]">
                {locale === "fr"
                  ? "Motifs officiels séparés de toute inférence analytique"
                  : "Official reasons kept separate from any analytical inference"}
              </p>
            </div>
          </div>

          <div className="mt-4 space-y-4">
            <ScopeBanner scope={awards.data_scope} period={awards.period_covered} />

            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {awards.competitors.map((c) => (
                <article key={c.winner_name} className="rounded-xl border border-[var(--border-default)] bg-[var(--bg-surface)] p-4">
                  <div className="flex items-baseline justify-between gap-2">
                    <h3 className="text-sm font-semibold text-[var(--text-primary)]">{c.winner_name}</h3>
                    <span className="font-mono text-[11px] text-[var(--text-muted)]">{c.winner_country}</span>
                  </div>
                  <p className="mt-1 font-mono text-xs text-[var(--text-secondary)]">
                    {c.wins} {locale === "fr" ? "attributions" : "wins"} ·{" "}
                    {Object.entries(c.awarded_value_by_currency)
                      .map(([cur, v]) => `${v} ${cur}`)
                      .join(" · ")}
                  </p>
                  <p className="mt-1 text-[11px] text-[var(--text-muted)]">{c.buyers.join(" · ")}</p>
                </article>
              ))}
            </div>

            <div className="rounded-xl border border-[var(--border-default)] bg-[var(--bg-surface)] p-3.5 space-y-3">
              <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
                <div className="relative flex-1">
                  <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-[var(--text-muted)]" aria-hidden="true" />
                  <input
                    type="text"
                    value={awardQuery}
                    onChange={(e) => setAwardQuery(e.target.value)}
                    placeholder={
                      locale === "fr"
                        ? "Filtrer les attributions (acheteur, gagnant, CPV, SH, référence)…"
                        : "Filter awards (buyer, winner, CPV, HS, notice ref)…"
                    }
                    className="w-full rounded-lg border border-[var(--border-default)] bg-[var(--bg-surface-raised)] py-2 pr-3 pl-9 text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent-highlight)] focus:outline-none"
                  />
                </div>
                <span className="font-mono text-[11px] text-[var(--text-muted)]">
                  {locale === "fr"
                    ? `Affichage ${filteredAwards.length} / ${awards.awards.length}`
                    : `Showing ${filteredAwards.length} of ${awards.awards.length} notices`}
                </span>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  {awardCountries.map((c) => (
                    <button
                      key={c}
                      type="button"
                      onClick={() => setCountryFilter(c)}
                      className={`rounded-full border px-2.5 py-0.5 font-mono text-[10px] font-semibold transition ${
                        countryFilter === c
                          ? "border-[var(--accent-highlight)] bg-primary/15 text-[var(--text-primary)]"
                          : "border-[var(--border-default)] text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                      }`}
                    >
                      {c}
                    </button>
                  ))}
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  {(
                    [
                      { id: "ALL", en: "All reasons", fr: "Tous motifs" },
                      { id: "PUBLISHED", en: "Official reasons", fr: "Motifs officiels" },
                      { id: "UNPUBLISHED", en: "Inference only", fr: "Inférence seule" },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setReasonFilter(opt.id)}
                      className={`rounded-full border px-2.5 py-0.5 font-mono text-[10px] transition ${
                        reasonFilter === opt.id
                          ? "border-[var(--accent-highlight)] bg-primary/15 text-[var(--text-primary)]"
                          : "border-[var(--border-default)] text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                      }`}
                    >
                      {locale === "fr" ? opt.fr : opt.en}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <ul className="space-y-3">
              {filteredAwards.map((a) => (
                <li
                  key={a.notice_ref}
                  data-testid={`award-${a.notice_ref}`}
                  className="rounded-xl border border-[var(--border-default)] bg-[var(--bg-surface)] p-4"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <p className="font-mono text-[11px] text-[var(--text-muted)]">
                        {a.notice_ref} · {a.notice_published_on} · CPV {a.cpv_code}
                        {a.hs_code ? ` · HS ${a.hs_code}` : ""}
                      </p>
                      <h3 className="text-sm font-semibold text-[var(--text-primary)]">{a.title}</h3>
                      <p className="text-xs text-[var(--text-secondary)]">
                        {a.buyer_name} ({a.buyer_country})
                      </p>
                    </div>
                    <div className="text-right">
                      <span className="rounded-full border border-[var(--border-default)] px-2 py-0.5 font-mono text-[10px] font-semibold text-[var(--text-secondary)]">
                        {a.award_status}
                      </span>
                      {a.winner_name && (
                        <p className="mt-1 text-xs text-[var(--text-primary)]">
                          {a.winner_name} ({a.winner_country})
                        </p>
                      )}
                      {a.awarded_value && (
                        <p className="font-mono text-xs tabular-nums text-success">
                          {a.awarded_value} {a.currency}
                        </p>
                      )}
                      <p className="font-mono text-[10px] text-[var(--text-muted)]">
                        {a.quantity_requested} → {a.quantity_awarded ?? "—"} {a.quantity_unit}
                        {a.bidders_count != null ? ` · ${a.bidders_count} bidders` : ""}
                      </p>
                    </div>
                  </div>

                  <dl className="mt-3 grid gap-2 text-xs md:grid-cols-2">
                    <div>
                      <dt className="font-mono text-[10px] uppercase tracking-wider text-[var(--text-muted)]">
                        {locale === "fr" ? "Motif officiel d'attribution" : "Official award reason"}
                      </dt>
                      <dd className={a.official_reasons_published ? "text-[var(--text-primary)]" : "italic text-[var(--text-muted)]"}>
                        {a.official_award_reason}
                      </dd>
                    </div>
                    <div>
                      <dt className="font-mono text-[10px] uppercase tracking-wider text-[var(--text-muted)]">
                        {locale === "fr" ? "Motifs officiels d'exclusion" : "Official exclusion reasons"}
                      </dt>
                      <dd className="text-[var(--text-secondary)]">{a.official_exclusion_reasons}</dd>
                    </div>
                  </dl>

                  {a.analytical_inference && (
                    <div className="mt-3 rounded-lg border border-dashed border-highlight/45 bg-highlight/5 p-3 text-xs">
                      <p className="font-mono text-[10px] font-semibold uppercase tracking-wider text-highlight">
                        {locale === "fr"
                          ? "Inférence analytique — non officielle"
                          : "Analytical inference — not an official reason"}
                      </p>
                      <p className="mt-1 text-[var(--text-secondary)]">{a.analytical_inference.statement}</p>
                      <details className="mt-1">
                        <summary className="cursor-pointer font-mono text-[10px] text-[var(--text-muted)]">
                          {locale === "fr" ? "Base de preuve" : "Evidence basis"} ({a.analytical_inference.evidence_basis.length})
                        </summary>
                        <p className="mt-1 text-[11px] text-[var(--text-muted)]">{a.analytical_inference.method}</p>
                        <ul className="mt-1 space-y-0.5 font-mono text-[10px] text-[var(--text-muted)]">
                          {a.analytical_inference.evidence_basis.map((e) => (
                            <li key={e}>• {e}</li>
                          ))}
                        </ul>
                      </details>
                    </div>
                  )}
                </li>
              ))}
            </ul>
          </div>
        </section>
      )}
      </div>

      {/* Live Official Contract Awards (EU TED & World Bank) */}
      <div className="space-y-4">
        <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-border pb-2">
          <h2 className="text-sm font-semibold uppercase tracking-wider text-foreground">
            {locale === "fr" ? "Attributions officielles en direct" : "Live official awards"}
          </h2>
          <p className="text-xs text-muted">
            {locale === "fr"
              ? "Avis d'attribution réels interrogés en direct depuis EU TED et la Banque mondiale selon le secteur CPV ou votre thème."
              : "Real-time award notices queried directly from EU TED and the World Bank using the CPV sector topic or your custom query."}
          </p>
        </div>
        {liveAwardsSection}
      </div>
    </div>
  );
}
