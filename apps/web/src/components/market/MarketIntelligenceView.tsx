"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ChevronDown, ChevronRight, ExternalLink, Info, RefreshCw } from "lucide-react";
import {
  Button,
  DataTable,
  EmptyState,
  Field,
  Input,
  PageHeader,
  Panel,
  Select,
  Skeleton,
  StatusBadge,
  Tabs,
  type Column,
} from "@/components/ui";
import { portalName } from "@/components/tender/lifecycle";
import { EarlySignalsPanel } from "@/components/market/EarlySignalsPanel";
import { ImportedAnalyticsPanel } from "@/components/market/ImportedAnalyticsPanel";
import { MarketShareChart } from "@/components/market/MarketShareChart";
import { BffHttpError, getLiveMarketAwards, getMarketAwards, getMarketDemand } from "@/lib/bffClient";
import { formatMoney, formatQty, formatReadableDate } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import type {
  DemandDimension,
  DemandRow,
  LiveMarketAwardItem,
  MarketAwardRecord,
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

function ScopeBanner({ scope, period }: { scope: MarketDataScope; period: MarketPeriodCovered }) {
  const { locale } = useI18n();
  return (
    <div
      data-testid="market-scope-banner"
      className="flex flex-wrap items-start gap-3 rounded-lg border border-caution/30 bg-caution/10 p-4 text-sm text-secondary"
    >
      <Info className="mt-0.5 h-4 w-4 shrink-0 text-caution" aria-hidden="true" />
      <div className="min-w-0 space-y-1">
        <div className="flex flex-wrap items-center gap-2">
          {scope.seed_badge ? <StatusBadge code="SIMULATED_TRIAL_SEED" /> : null}
          <span className="text-xs tabular-nums text-foreground">
            {locale === "fr" ? "Période couverte :" : "Period covered:"}{" "}
            {formatReadableDate(period.from, { dateOnly: true, locale })} →{" "}
            {formatReadableDate(period.to, { dateOnly: true, locale })} ({period.basis})
          </span>
        </div>
        <p className="text-xs">
          {locale === "fr" ? "Périmètre :" : "Data scope:"} {scope.record_count}{" "}
          {locale === "fr" ? "avis" : "notices"} · {scope.buyer_countries.join(", ")} · CPV{" "}
          {scope.cpv_codes.join(", ")} · HS {scope.hs_codes.join(", ")}
        </p>
        <p className="text-xs font-medium text-caution">{scope.disclaimer}</p>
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
  const isFr = locale === "fr";
  const isLiveTender = Boolean(activeTender && !activeTender.is_simulated_seed);
  const derivedTopic = useMemo(() => deriveTopicQuery(activeTender), [activeTender]);

  const [activeTab, setActiveTab] = useState<"demand" | "awards" | "live">("demand");
  const [demand, setDemand] = useState<MarketDemandResponse | null>(null);
  const [awards, setAwards] = useState<MarketAwardsResponse | null>(null);
  const [dimension, setDimension] = useState<DemandDimension>("buyer");
  const [awardQuery, setAwardQuery] = useState("");
  const [countryFilter, setCountryFilter] = useState("ALL");
  const [reasonFilter, setReasonFilter] = useState<"ALL" | "PUBLISHED" | "UNPUBLISHED">("ALL");
  const [expandedRef, setExpandedRef] = useState<string | null>(null);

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
      null
    );
    if (isFr) {
      return `À retenir : ${publishedCount} attributions sur ${totalAwards} (${publishedPct} %) publient des motifs officiels contre ${unpublishedCount} sans motif officiel publié${topCompetitor ? `, et ${topCompetitor.winner_name} mène avec ${topCompetitor.wins} attributions` : ""}.`;
    }
    return `Takeaway: ${publishedCount} of ${totalAwards} awards (${publishedPct}%) publish official reasons vs. ${unpublishedCount} without published reasons${topCompetitor ? `, and ${topCompetitor.winner_name} leads with ${topCompetitor.wins} wins` : ""}.`;
  }, [awards, isFr]);

  const demandColumns: Column<DemandRow>[] = [
    {
      key: "group",
      header: DIMENSIONS.find((d) => d.id === dimension)?.[isFr ? "fr" : "en"] ?? "",
      cell: (r) => <span className="font-medium text-foreground">{r.group_key}</span>,
    },
    {
      key: "notices",
      header: isFr ? "Avis" : "Notices",
      numeric: true,
      cell: (r) => r.tender_notices,
    },
    {
      key: "requested",
      header: isFr ? "Qté demandée (appels d'offres)" : "Qty requested in tenders",
      numeric: true,
      cell: (r) => formatQty(r.quantity_requested_in_tenders, locale, r.quantity_unit),
    },
    {
      key: "awardsCount",
      header: isFr ? "Attributions publiées" : "Published awards",
      numeric: true,
      cell: (r) => r.awards_with_published_quantity,
    },
    {
      key: "awarded",
      header: isFr ? "Qté attribuée prouvée" : "Qty proven awarded",
      numeric: true,
      cell: (r) => (
        <span className="font-semibold text-success">
          {formatQty(r.quantity_proven_awarded, locale, r.quantity_unit)}
        </span>
      ),
    },
  ];

  const awardColumns: Column<MarketAwardRecord>[] = [
    {
      key: "notice",
      header: isFr ? "Avis & acheteur" : "Notice & buyer",
      cell: (a) => {
        const expanded = expandedRef === a.notice_ref;
        return (
          <span className="inline-flex items-start gap-2">
            {expanded ? (
              <ChevronDown className="mt-0.5 h-4 w-4 shrink-0 text-muted" aria-hidden="true" />
            ) : (
              <ChevronRight className="mt-0.5 h-4 w-4 shrink-0 text-muted" aria-hidden="true" />
            )}
            <span className="min-w-0">
              <span className="block font-medium text-foreground">{a.title}</span>
              <span className="block text-xs text-muted">
                <span className="font-mono">{a.notice_ref}</span> · {a.buyer_name} ({a.buyer_country}) ·{" "}
                {formatReadableDate(a.notice_published_on, { dateOnly: true, locale })}
              </span>
            </span>
          </span>
        );
      },
    },
    {
      key: "status",
      header: t("common.status"),
      cell: (a) => <StatusBadge code={a.award_status} />,
    },
    {
      key: "winner",
      header: isFr ? "Attributaire & montant" : "Winner & value",
      numeric: true,
      cell: (a) => (
        <div className="space-y-0.5 text-right">
          <div className="text-foreground">
            {a.winner_name ? `${a.winner_name} (${a.winner_country ?? "—"})` : "—"}
          </div>
          <div className="font-medium tabular-nums text-foreground">
            {a.awarded_value && a.currency
              ? formatMoney(a.awarded_value, a.currency, locale)
              : "—"}
          </div>
        </div>
      ),
    },
    {
      key: "reasons",
      header: isFr ? "Motifs" : "Reasons",
      cell: (a) => {
        const expanded = expandedRef === a.notice_ref;
        return (
          <div className="space-y-2">
            {a.official_reasons_published ? (
              <StatusBadge
                code="OFFICIAL_NOTICE"
                label={isFr ? "Motifs officiels" : "Official reasons"}
              />
            ) : (
              <div className="space-y-1 text-xs">
                <span className="block font-medium text-caution">
                  {isFr ? "Motifs d'attribution non publiés" : "Award reasons not published"}
                </span>
                {a.analytical_inference ? (
                  <span className="block text-muted">
                    {isFr
                      ? "Inférence analytique — non officielle"
                      : "Analytical inference — not an official reason"}
                  </span>
                ) : null}
              </div>
            )}

            {expanded ? (
              <div className="space-y-2 border-t border-border pt-2 text-xs text-secondary">
                <div>
                  <span className="font-medium text-foreground">
                    {isFr ? "Motif officiel d'attribution : " : "Official award reason: "}
                  </span>
                  <span>{a.official_award_reason}</span>
                </div>
                <div>
                  <span className="font-medium text-foreground">
                    {isFr ? "Motifs d'exclusion : " : "Exclusion reasons: "}
                  </span>
                  <span>{a.official_exclusion_reasons}</span>
                </div>
                <div className="tabular-nums text-muted">
                  {isFr ? "Quantités : " : "Quantities: "}
                  {formatQty(a.quantity_requested, locale, a.quantity_unit)} →{" "}
                  {a.quantity_awarded
                    ? formatQty(a.quantity_awarded, locale, a.quantity_unit)
                    : "—"}
                  {a.bidders_count != null
                    ? ` · ${a.bidders_count} ${isFr ? "soumissionnaires" : "bidders"}`
                    : ""}
                </div>
                {a.analytical_inference ? (
                  <div className="rounded-md border border-border bg-surface-raised p-3">
                    <p className="font-medium text-foreground">
                      {isFr
                        ? "Inférence analytique — non officielle"
                        : "Analytical inference — not an official reason"}
                    </p>
                    <p className="mt-1">{a.analytical_inference.statement}</p>
                    <p className="mt-1 text-muted">{a.analytical_inference.method}</p>
                    {a.analytical_inference.evidence_basis.length > 0 ? (
                      <ul className="mt-1 list-disc pl-4 font-mono text-muted">
                        {a.analytical_inference.evidence_basis.map((eb) => (
                          <li key={eb}>{eb}</li>
                        ))}
                      </ul>
                    ) : null}
                  </div>
                ) : null}
              </div>
            ) : null}
          </div>
        );
      },
    },
  ];

  const liveColumns: Column<LiveMarketAwardItem>[] = [
    {
      key: "notice",
      header: isFr ? "Avis officiel" : "Official notice",
      cell: (la) => (
        <div className="min-w-0 space-y-1">
          <div className="font-medium text-foreground">{la.title}</div>
          <div className="text-xs text-muted">
            <span className="font-mono">{la.notice_ref}</span> · {portalName(la.portal)} · {la.country} ·{" "}
            {la.buyer_name}
          </div>
          <p className="text-xs text-muted">{la.reason_disclosure}</p>
        </div>
      ),
    },
    {
      key: "published",
      header: isFr ? "Publication" : "Published",
      cell: (la) => (
        <span className="tabular-nums text-xs text-secondary">
          {formatReadableDate(la.published_on, { dateOnly: true, locale })}
        </span>
      ),
    },
    {
      key: "winner",
      header: isFr ? "Attributaire & montant" : "Winner & value",
      numeric: true,
      cell: (la) => (
        <div className="space-y-0.5 text-right">
          <div className="text-foreground">{la.winner_name ?? "—"}</div>
          <div className="text-xs tabular-nums text-secondary">{la.awarded_value ? (la.currency ? formatMoney(la.awarded_value, la.currency, locale) : la.awarded_value) : "—"}</div>
        </div>
      ),
    },
    {
      key: "link",
      header: isFr ? "Source" : "Source",
      cell: (la) => (
        <a
          href={la.official_url}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1 text-xs font-medium text-accent-text hover:underline"
        >
          <span>{isFr ? "Avis officiel" : "Official notice"}</span>
          <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
        </a>
      ),
    },
  ];

  return (
    <div className="space-y-6" data-testid="market-intelligence-view">
      <PageHeader
        title={isFr ? "Analyse du marché" : "Market intelligence"}
        description={
          isFr
            ? "Comparez les quantités demandées, les attributions passées et les avis officiels en direct."
            : "Compare requested quantities, past awards, and live official award notices."
        }
        meta={
          activeTender ? (
            <>
              <StatusBadge
                code={activeTender.is_simulated_seed ? "SIMULATED_TRIAL_SEED" : "OFFICIAL_NOTICE"}
              />
              <span className="font-mono font-semibold text-accent-text">
                {activeTender.external_ref}
              </span>
              <span className="min-w-0 truncate text-secondary">{activeTender.title}</span>
            </>
          ) : undefined
        }
        actions={
          <Button size="sm" loading={loading} onClick={() => void load()}>
            <RefreshCw className="h-4 w-4 motion-safe:animate-none" aria-hidden="true" />
            {t("common.refresh")}
          </Button>
        }
      />

      <Tabs
        label={isFr ? "Vues marché" : "Market views"}
        value={activeTab}
        onChange={setActiveTab}
        items={[
          { id: "demand", label: isFr ? "Demande" : "Demand", testId: "market-tab-demand" },
          { id: "awards", label: isFr ? "Attributions" : "Awards", testId: "market-tab-awards" },
          {
            id: "live",
            label: isFr ? "Attributions officielles en direct" : "Live official awards",
            testId: "market-tab-live",
          },
        ]}
      >
        {activeTab === "demand" ? (
          <div className="space-y-4" data-testid="market-demand-panel">
            <ImportedAnalyticsPanel />
            <MarketShareChart />
            <div className="space-y-1">
              <h2 className="text-base font-semibold text-foreground">
                {isFr ? "Jeu de données de référence (simulé)" : "Reference dataset (simulated)"}
              </h2>
              <p className="text-sm text-secondary">
                {isFr
                  ? "Base simulée pour comparer les quantités demandées aux quantités attribuées prouvées."
                  : "Simulated baseline used to compare requested quantities against proven awarded quantities."}
              </p>
            </div>

            {soWhatTakeaway ? (
              <p className="rounded-md border border-border bg-surface p-4 text-sm text-foreground">
                {soWhatTakeaway}
              </p>
            ) : null}

            {error ? (
              <EmptyState
                tone="error"
                title={isFr ? "Impossible de charger l'analyse" : "Could not load demand analysis"}
                description={error}
                action={
                  <Button onClick={() => void load()}>
                    {isFr ? "Réessayer" : "Retry"}
                  </Button>
                }
              />
            ) : loading && !demand ? (
              <Panel>
                <Skeleton lines={4} />
              </Panel>
            ) : demand ? (
              <>
                <ScopeBanner scope={demand.data_scope} period={demand.period_covered} />
                <Panel
                  flush
                  title={isFr ? "Analyse de la demande" : "Demand analysis"}
                  description={
                    isFr
                      ? "Quantités demandées ≠ quantités attribuées prouvées"
                      : "Requested quantities ≠ proven awarded quantities"
                  }
                  actions={
                    <div role="tablist" aria-label={isFr ? "Dimension" : "Demand dimension"} className="flex flex-wrap gap-2">
                      {DIMENSIONS.map((d) => (
                        <Button
                          key={d.id}
                          size="sm"
                          variant={dimension === d.id ? "primary" : "secondary"}
                          role="tab"
                          aria-selected={dimension === d.id}
                          onClick={() => setDimension(d.id)}
                        >
                          {isFr ? d.fr : d.en}
                        </Button>
                      ))}
                    </div>
                  }
                >
                  <DataTable
                    caption={isFr ? "Analyse de la demande" : "Demand analysis"}
                    columns={demandColumns}
                    rows={demand.breakdowns[dimension]}
                    rowKey={(r) => `${r.group_key}-${r.quantity_unit}`}
                  />
                </Panel>
              </>
            ) : null}
          </div>
        ) : null}

        {activeTab === "awards" ? (
          <div className="space-y-4" data-testid="market-awards-panel">
            <div className="space-y-1">
              <h2 className="text-base font-semibold text-foreground">
                {isFr ? "Jeu de données de référence (simulé)" : "Reference dataset (simulated)"}
              </h2>
              <p className="text-sm text-secondary">
                {isFr
                  ? "Registre simulé des attributions : motifs officiels séparés de toute inférence analytique."
                  : "Simulated award register: official reasons are kept separate from any analytical inference."}
              </p>
            </div>

            {error ? (
              <EmptyState
                tone="error"
                title={isFr ? "Impossible de charger les attributions" : "Could not load awards"}
                description={error}
                action={
                  <Button onClick={() => void load()}>
                    {isFr ? "Réessayer" : "Retry"}
                  </Button>
                }
              />
            ) : loading && !awards ? (
              <Panel>
                <Skeleton lines={4} />
              </Panel>
            ) : awards ? (
              <>
                <ScopeBanner scope={awards.data_scope} period={awards.period_covered} />

                <Panel
                  flush
                  title={isFr ? "Principaux attributaires" : "Top winners"}
                >
                  <div className="divide-y divide-border">
                    {awards.competitors.map((c) => (
                      <div
                        key={c.winner_name}
                        className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-sm sm:px-6"
                      >
                        <div className="min-w-0">
                          <span className="font-medium text-foreground">{c.winner_name}</span>
                          {c.winner_country ? (
                            <span className="ml-2 text-xs text-muted">({c.winner_country})</span>
                          ) : null}
                          <p className="text-xs text-muted">{c.buyers.join(" · ")}</p>
                        </div>
                        <div className="text-right tabular-nums">
                          <div className="font-medium text-foreground">
                            {Object.entries(c.awarded_value_by_currency)
                              .map(([cur, v]) => formatMoney(v, cur, locale))
                              .join(" · ")}
                          </div>
                          <div className="text-xs text-muted">
                            {c.wins} {isFr ? "attributions" : "wins"}
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                </Panel>

                <Panel
                  flush
                  title={isFr ? "Registre des attributions" : "Award register"}
                  description={
                    isFr
                      ? `${filteredAwards.length} sur ${awards.awards.length} avis · Cliquez sur une ligne pour voir les motifs complets.`
                      : `${filteredAwards.length} of ${awards.awards.length} notices · Click a row to inspect full reasons.`
                  }
                >
                  <div className="grid gap-3 border-b border-border p-4 sm:grid-cols-3 sm:px-6">
                    <Field label={isFr ? "Rechercher" : "Filter awards"} id="award-filter-query">
                      <Input
                        value={awardQuery}
                        onChange={(e) => setAwardQuery(e.target.value)}
                        placeholder={
                          isFr ? "Acheteur, attributaire, CPV, réf…" : "Buyer, winner, CPV, ref…"
                        }
                      />
                    </Field>
                    <Field label={isFr ? "Pays" : "Country"} id="award-filter-country">
                      <Select
                        value={countryFilter}
                        onChange={(e) => setCountryFilter(e.target.value)}
                      >
                        {awardCountries.map((c) => (
                          <option key={c} value={c}>
                            {c === "ALL" ? (isFr ? "Tous les pays" : "All countries") : c}
                          </option>
                        ))}
                      </Select>
                    </Field>
                    <Field label={isFr ? "Motifs" : "Reasons"} id="award-filter-reason">
                      <Select
                        value={reasonFilter}
                        onChange={(e) =>
                          setReasonFilter(e.target.value as "ALL" | "PUBLISHED" | "UNPUBLISHED")
                        }
                      >
                        <option value="ALL">{isFr ? "Tous motifs" : "All reasons"}</option>
                        <option value="PUBLISHED">
                          {isFr ? "Motifs officiels" : "Official reasons"}
                        </option>
                        <option value="UNPUBLISHED">
                          {isFr ? "Inférence seule" : "Inference only"}
                        </option>
                      </Select>
                    </Field>
                  </div>

                  <DataTable
                    caption={isFr ? "Registre des attributions" : "Award register"}
                    columns={awardColumns}
                    rows={filteredAwards}
                    rowKey={(a) => a.notice_ref}
                    rowTestId={(a) => `award-${a.notice_ref}`}
                    onRowClick={(a) =>
                      setExpandedRef((prev) => (prev === a.notice_ref ? null : a.notice_ref))
                    }
                    empty={
                      <EmptyState
                        title={
                          isFr
                            ? "Aucune attribution ne correspond à ce filtre"
                            : "No awards match this filter"
                        }
                      />
                    }
                  />
                </Panel>
              </>
            ) : null}
          </div>
        ) : null}

        {activeTab === "live" ? (
          <div className="space-y-4" data-testid="live-market-awards-panel">
            <div className="space-y-1">
              <h2 className="text-base font-semibold text-foreground">
                {isFr ? "Attributions officielles en direct" : "Live official awards"}
              </h2>
              <p className="text-sm text-secondary">
                {isLiveTender && activeTender
                  ? isFr
                    ? `Avis réels interrogés depuis EU TED, la Banque mondiale et AusTender pour ${activeTender.external_ref} (${derivedTopic}).`
                    : `Real-time award notices queried from EU TED, the World Bank and AusTender for ${activeTender.external_ref} (${derivedTopic}).`
                  : isFr
                    ? "Avis d'attribution réels interrogés en direct depuis EU TED, la Banque mondiale et AusTender."
                    : "Real-time award notices queried directly from EU TED, the World Bank and AusTender."}
              </p>
            </div>

            <Panel
              flush
              title={isFr ? "Recherche en direct" : "Live search"}
              actions={
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    void fetchLiveAwards(liveAwardsQuery);
                  }}
                  className="flex flex-wrap items-center gap-2"
                >
                  <Input
                    type="text"
                    aria-label={isFr ? "Thème de recherche" : "Search topic"}
                    value={liveAwardsQuery}
                    onChange={(e) => setLiveAwardsQuery(e.target.value)}
                    placeholder={isFr ? "ex. eau, solaire, all" : "e.g. water, solar, all"}
                    className="sm:w-56"
                  />
                  <Button type="submit" variant="primary" loading={liveAwardsLoading}>
                    {isFr ? "Actualiser" : "Fetch live"}
                  </Button>
                </form>
              }
            >
              {liveAwardsError ? (
                <div className="p-4 sm:p-6">
                  <EmptyState
                    tone="error"
                    title={
                      isFr
                        ? "Impossible de charger les attributions en direct"
                        : "Could not load live official awards"
                    }
                    description={liveAwardsError}
                    action={
                      <Button onClick={() => void fetchLiveAwards(liveAwardsQuery)}>
                        {isFr ? "Réessayer" : "Retry"}
                      </Button>
                    }
                  />
                </div>
              ) : liveAwardsLoading && liveAwards.length === 0 ? (
                <div className="p-4 sm:p-6">
                  <Skeleton lines={4} />
                </div>
              ) : (
                <DataTable
                  caption={
                    isFr ? "Attributions officielles en direct" : "Live official awards"
                  }
                  columns={liveColumns}
                  rows={liveAwards}
                  rowKey={(la) => la.id}
                  empty={
                    <EmptyState
                      title={
                        isFr
                          ? "Aucune attribution officielle en direct ne correspond"
                          : "No live official awards matched this query"
                      }
                    />
                  }
                />
              )}
            </Panel>
          </div>
        ) : null}
      </Tabs>

      <EarlySignalsPanel />
    </div>
  );
}
