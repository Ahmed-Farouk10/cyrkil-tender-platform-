"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { ArrowRight, Check, ChevronDown, Copy, Download, MessageSquareText, Package, Search } from "lucide-react";
import { AiDisclosureBadge } from "@/components/shell/AiDisclosureBadge";
import { ExternalTextLink } from "@/components/tender/NoticeFacts";
import { ProductSearchPanel } from "@/components/tender/ProductSearchPanel";
import { SavedSearchesPanel } from "@/components/tender/SavedSearchesPanel";
import { calendarDay, portalName, portalSearchUrl, relativeDay, SOURCE_PORTALS, type SourceKey } from "@/components/tender/lifecycle";
import { reimportedTenders } from "@/components/tender/reimported";
import { Button, EmptyState, Input, PageHeader, Panel, Select, Skeleton, StatusBadge } from "@/components/ui";
import {
  askCyrkilLive,
  BffHttpError,
  getMarketAwards,
  fetchLivePortalPage,
  importLiveTender,
  searchLivePortals,
  searchTenders,
} from "@/lib/bffClient";
import { formatMoney, formatReadableDate } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import { useRegionNames } from "@/lib/useRegionNames";
import { ISO2_CODES } from "@/lib/portalNormalize";
import { FIRST_PAGE_SIZE, isPageablePortal, pageCount, pageRange } from "@/lib/livePaging";
import { foldText, noticeMatchesSector, SECTORS } from "@/lib/sectors";
import { buildSavedSearchQuery } from "@/lib/savedSearches";
import type {
  AskGroundedResponse,
  LivePortalNotice,
  LivePortalSearchResponse,
  Locale,
  MarketAwardRecord,
  TenderSearchItem,
} from "@/lib/types";

// Last complete search, so coming Back shows it at once. A page reload searches again.
let lastSearch: {
  key: string;
  filters: { sector: string; buyer: string };
  results: TenderSearchItem[];
  live: LivePortalSearchResponse;
} | null = null;

/** SAM.gov quota pause: the time it resumes, in UTC, with the date only when it is not today. */
function samQuotaMessage(availableAtIso: string, fr: boolean): string {
  const at = availableAtIso.slice(0, 16).replace("T", " ");
  const when = at.slice(0, 10) === new Date().toISOString().slice(0, 10) ? at.slice(11) : at;
  return fr
    ? `Limite quotidienne de SAM.gov atteinte ; de nouveau disponible à ${when} UTC`
    : `SAM.gov daily limit reached; available again at ${when} UTC`;
}

/** One portal's pager state. On a SAM.gov quota error the last good page stays on screen. */
interface PortalPageState {
  page: number;
  total: number;
  items: LivePortalNotice[];
  loading: boolean;
  error: "SAM_QUOTA" | "FAILED" | null;
}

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
  "Which fertiliser tenders are open in Africa this month?",
];

const COUNTRIES = ISO2_CODES;

const SOURCE_KEYS = Object.keys(SOURCE_PORTALS) as SourceKey[];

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
  return text.split(regex).map((part, idx) =>
    idx % 2 === 1 ? (
      <mark key={idx} className="rounded-sm bg-accent-text/10 text-accent-text">
        {part}
      </mark>
    ) : (
      part
    )
  );
}

/** A cited reference links to its official notice when that notice is among the results. */
function renderBracketCitations(text: string, links: Map<string, string>) {
  return text
    .replace(/\*\*/g, "")
    .replace(/\s*\|\s*https?:\/\/\S+/g, "")
    .replace(/\b(TED_EU|BOAMP_FR|WORLD_BANK|SAM_GOV)\b/g, portalName)
    .split(/(\[[A-Za-z0-9._/-]+\])/g)
    .map((part, idx) =>
      /^\[[A-Za-z0-9._/-]+\]$/.test(part) ? (
        <span key={idx} className="font-mono text-xs font-medium text-accent-text">
          {links.has(part.slice(1, -1)) ? <ExternalTextLink href={links.get(part.slice(1, -1))!}>{part}</ExternalTextLink> : part}
        </span>
      ) : (
        part
      )
    );
}

/** The listing fallbacks are written by code; only a model's own answer carries the AI badge. */
const isModelAnswer = (res: AskGroundedResponse) =>
  !["deterministic", "offline_fixture"].includes(res.provider) &&
  !["DETERMINISTIC_FALLBACK", "NO_MATCHING_NOTICES"].includes(res.grounding_status);

function GroundedAnswerLines({ answer, notices }: { answer: string; notices: LivePortalNotice[] }) {
  const links = new Map(notices.map((n) => [n.external_ref, n.official_url]));
  const lines = answer
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  return (
    <div className="space-y-2 text-sm text-secondary [overflow-wrap:anywhere]">
      {lines.map((line, idx) =>
        /^[-•*]\s+/.test(line) ? (
          <p key={idx} className="border-t border-border pt-2">
            {renderBracketCitations(line.replace(/^[-•*]\s+/, ""), links)}
          </p>
        ) : (
          <p key={idx} className="font-medium text-foreground">
            {renderBracketCitations(line, links)}
          </p>
        )
      )}
    </div>
  );
}

function noticeDates(notice: LivePortalNotice, locale: Locale): string {
  const fr = locale === "fr";
  const date = (iso: string) => formatReadableDate(calendarDay(iso), { dateOnly: true, timeZone: "UTC", locale });
  const published = notice.published_on ? `${fr ? "Publié le" : "Published"} ${date(notice.published_on)}` : "";
  const relative = notice.deadline ? relativeDay(calendarDay(notice.deadline), locale) : "";
  const deadline = notice.deadline
    ? `${fr ? "Date limite" : "Deadline"} ${date(notice.deadline)}${relative ? ` (${relative})` : ""}`
    : fr
      ? "Date limite dans l'avis"
      : "Deadline in the notice";
  return [published, deadline].filter(Boolean).join(" · ");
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
  const [mode, setMode] = useState<"search" | "ask" | "product">("search");
  const startQuery = initialQuery.trim();
  const startCountry = COUNTRIES.includes(initialCountry)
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
  const [sectorFilter, setSectorFilter] = useState(restored?.filters.sector ?? "");
  const [buyerFilter, setBuyerFilter] = useState(restored?.filters.buyer ?? "");
  const [results, setResults] = useState<TenderSearchItem[]>(restored?.results ?? []);
  const [liveData, setLiveData] = useState<LivePortalSearchResponse | null>(
    restored?.live ?? null
  );
  const [askResult, setAskResult] = useState<AskGroundedResponse | null>(null);
  const [awards, setAwards] = useState<MarketAwardRecord[]>([]);
  const [loading, setLoading] = useState(false);
  const [importingId, setImportingId] = useState<string | null>(null);
  const [copiedAnswer, setCopiedAnswer] = useState(false);
  const [failed, setFailed] = useState<{ portals: boolean; list: boolean }>({ portals: false, list: false });
  const [importFailed, setImportFailed] = useState<{ id: string; status: number } | null>(null);
  // Portals the user paged; a portal not here shows the first search's notices.
  const [portalPages, setPortalPages] = useState<Partial<Record<SourceKey, PortalPageState>>>({});
  const pagesInFlight = useRef(new Set<SourceKey>());

  const filters = { sector: sectorFilter, buyer: buyerFilter };

  const runSearch = useCallback(
    async (q: string, country: string, filters: { sector: string; buyer: string }) => {
      const narrowed = { sector: filters.sector, buyer: filters.buyer.trim() };
      const trimmed = q.trim() || (narrowed.sector || narrowed.buyer ? "all" : "");
      if (!trimmed) return;
      const seq = ++searchSeq.current;
      onSearch(trimmed, country);
      setLoading(true);
      setFailed({ portals: false, list: false });
      setPortalPages({});
      pagesInFlight.current.clear();
      const [localRes, liveRes] = await Promise.allSettled([
        searchTenders(trimmed, 15, { ...narrowed, country }),
        searchLivePortals(trimmed, country, FIRST_PAGE_SIZE, narrowed, FIRST_PAGE_SIZE),
      ]);
      if (seq !== searchSeq.current) return; // a newer search replaced this one

      setResults(localRes.status === "fulfilled" ? localRes.value.items : []);
      setLiveData(liveRes.status === "fulfilled" ? liveRes.value : null);
      setSearched(trimmed);
      if (localRes.status === "fulfilled" && liveRes.status === "fulfilled") {
        lastSearch = {
          key: searchKey(trimmed, country),
          filters: narrowed,
          results: localRes.value.items,
          live: liveRes.value,
        };
      }
      setFailed({ portals: liveRes.status === "rejected", list: localRes.status === "rejected" });
      setLoading(false);
    },
    [onSearch]
  );

  /** Loads one numbered page of one portal and replaces that portal's list. A click while it loads is ignored. */
  const goToPage = async (key: SourceKey, page: number, query: string, country: string) => {
    if (pagesInFlight.current.has(key)) return;
    pagesInFlight.current.add(key);
    const seq = searchSeq.current;
    setPortalPages((prev) => {
      const before: PortalPageState = prev[key] ?? { page: 1, total: 0, items: [], loading: false, error: null };
      return { ...prev, [key]: { ...before, loading: true, error: null } };
    });
    try {
      const res = await fetchLivePortalPage(query, country, SOURCE_PORTALS[key], page);
      if (seq !== searchSeq.current) return; // a newer search replaced this one
      setPortalPages((prev) => {
        const before: PortalPageState = prev[key] ?? { page: 1, total: 0, items: [], loading: false, error: null };
        if (res.error === "SAM_QUOTA") return { ...prev, [key]: { ...before, loading: false, error: "SAM_QUOTA" } };
        return { ...prev, [key]: { page, total: res.total, items: res.items, loading: false, error: null } };
      });
    } catch {
      if (seq !== searchSeq.current) return;
      setPortalPages((prev) => {
        const before: PortalPageState = prev[key] ?? { page: 1, total: 0, items: [], loading: false, error: null };
        return { ...prev, [key]: { ...before, loading: false, error: "FAILED" } };
      });
    } finally {
      if (seq === searchSeq.current) pagesInFlight.current.delete(key);
    }
  };

  const runAsk = useCallback(
    async (qText: string) => {
      const trimmed = qText.trim();
      if (trimmed.length < 2) return;
      setLoading(true);
      setFailed({ portals: false, list: false });
      try {
        const res = await askCyrkilLive(
          trimmed,
          locale === "fr" ? "FR" : "EN"
        );
        setAskResult(res);
      } catch {
        setAskResult(null);
        setFailed({ portals: true, list: false });
      } finally {
        setLoading(false);
      }
    },
    [locale]
  );

  useEffect(() => {
    if (!restored) void runSearch(startQuery, startCountry, { sector: "", buyer: "" }); // no-op without a query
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
      void runSearch(nextQ, externalCountry, filters);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [externalCountry]);

  const handleImportLive = async (notice: LivePortalNotice) => {
    setImportingId(notice.id);
    setImportFailed(null);
    try {
      const res = await importLiveTender(notice);
      if (res.already_imported) {
        reimportedTenders.add(res.tender_id);
        onTenderImported?.(res.tender_id);
      } else {
        onTenderImported?.(res.tender_id, { externalRef: notice.external_ref, title: notice.title });
      }
    } catch (err: unknown) {
      setImportFailed({ id: notice.id, status: err instanceof BffHttpError ? err.status : 0 });
    } finally {
      setImportingId(null);
    }
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (mode === "ask") {
      void runAsk(question);
    } else {
      void runSearch(query, countryFilter, filters);
    }
  };

  const handleCountryClick = (code: string) => {
    setCountryFilter(code);
    void runSearch(query, code, filters);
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
      if (sectorFilter && !noticeMatchesSector([aw.cpv_code], aw.title, sectorFilter)) return false;
      if (!foldText(aw.buyer_name).includes(foldText(buyerFilter))) return false;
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
  }, [awards, searched, countryFilter, sectorFilter, buyerFilter]);

  const liveItems: LivePortalNotice[] =
    mode === "ask" && askResult ? askResult.notices : (liveData?.items ?? []);
  const hasResults = searched !== null || (mode === "ask" && askResult !== null);
  const stale = loading && hasResults;
  const fr = locale === "fr";
  const regionName = useRegionNames(locale);
  const countryOptions = COUNTRIES.map((code) => ({ code, name: regionName(code) })).sort((a, b) =>
    a.name.localeCompare(b.name, locale)
  );
  const highlight = mode === "ask" ? (askResult?.extracted_query ?? "") : (searched ?? "");
  const count = (value: number) => value.toLocaleString(fr ? "fr-FR" : "en-GB");
  const shownLive = mode === "search" ? liveData : null;
  const unavailable = SOURCE_KEYS.filter((key) => shownLive?.sources[key] === "error");
  const answered = SOURCE_KEYS.filter((key) => shownLive?.sources[key] === "ok");
  const nothingFound =
    hasResults && !loading && !failed.portals && !failed.list &&
    liveItems.length === 0 && filteredTenders.length === 0 && filteredAwards.length === 0;
  // Search results grouped by portal in source order; a portal the user paged shows that page.
  const liveGroups: Array<{ key: SourceKey; items: LivePortalNotice[] }> = SOURCE_KEYS.map((key) => ({
    key,
    items: portalPages[key]?.items ?? (liveData?.items ?? []).filter((n) => n.portal === SOURCE_PORTALS[key]),
  })).filter((group) => group.items.length > 0 || portalPages[group.key] !== undefined);
  const displayGroups: Array<{ key: SourceKey | null; items: LivePortalNotice[] }> =
    mode === "ask" ? [{ key: null, items: liveItems }] : liveGroups;
  // Paging is for the plain search: a sector or buyer filter is applied after each fetch, so pages would not add up.
  const pagingAllowed = !sectorFilter && buyerFilter.trim() === "";

  const renderGroupFooter = (key: SourceKey) => {
    const state = portalPages[key];
    const name = portalName(SOURCE_PORTALS[key]);
    const total = state?.total ?? shownLive?.[`total_${key}`] ?? 0;
    const count = pagingAllowed && shownLive && isPageablePortal(SOURCE_PORTALS[key]) ? pageCount(SOURCE_PORTALS[key], total) : 0;
    const current = state?.page ?? 1;
    const busy = state?.loading === true;
    const go = (page: number) => {
      if (shownLive) void goToPage(key, page, shownLive.query, shownLive.country);
    };
    return (
      <>
        {state?.error === "SAM_QUOTA" ? (
          <p role="status" className="px-4 pb-3 text-sm text-caution sm:px-6">{t("live.samLimit")}</p>
        ) : null}
        {state?.error === "FAILED" ? (
          <p role="status" className="px-4 pb-3 text-sm text-caution sm:px-6">{t("live.unavailable").replace("{portal}", name)}</p>
        ) : null}
        {count >= 2 ? (
          <nav
            aria-label={t("live.pager.label").replace("{portal}", name)}
            data-testid={`live-pager-${key}`}
            className="flex flex-wrap items-center gap-1 px-4 py-3 sm:px-6"
          >
            <Button size="sm" variant="secondary" disabled={busy || current <= 1} aria-label={t("live.pager.prev")} onClick={() => go(current - 1)}>
              ‹
            </Button>
            {pageRange(current, count).map((p, i) =>
              p === null ? (
                <span key={`gap-${i}`} aria-hidden="true" className="px-1 text-muted">…</span>
              ) : (
                <Button
                  key={p}
                  size="sm"
                  variant={p === current ? "primary" : "secondary"}
                  aria-current={p === current ? "page" : undefined}
                  aria-label={t("live.pager.page").replace("{page}", String(p))}
                  disabled={busy || p === current}
                  onClick={() => go(p)}
                >
                  {p}
                </Button>
              )
            )}
            <Button size="sm" variant="secondary" disabled={busy || current >= count} aria-label={t("live.pager.next")} onClick={() => go(current + 1)}>
              ›
            </Button>
          </nav>
        ) : null}
      </>
    );
  };

  const retry = (
    <Button onClick={() => void (mode === "ask" ? runAsk(question) : runSearch(query, countryFilter, filters))}>
      {fr ? "Réessayer" : "Retry"}
    </Button>
  );
  const importError = (status: number) =>
    status === 502
      ? fr
        ? "Le portail n'a pas répondu. Réessayez dans un instant."
        : "The portal did not answer. Try again in a moment."
      : status === 422
        ? fr
          ? "Avis introuvable à la source. Ouvrez l'avis officiel pour vérifier."
          : "The notice was not found at its source. Open the official notice to check."
        : fr
          ? "L'import a échoué. Réessayez."
          : "Import failed. Try again.";

  return (
    <div id="unified-research-hub" className="space-y-4" data-testid="unified-research-hub">
      <PageHeader
        title={fr ? "Trouver des appels d'offres" : "Find tenders"}
        description={
          fr
            ? "Cherchez les avis publics et votre liste, puis importez ceux à étudier."
            : "Search public notices and your own list, then import the ones worth a bid."
        }
        actions={
          <>
          <Button variant="ghost" data-testid="product-mode-btn" onClick={() => setMode(mode === "product" ? "search" : "product")}>
            {mode === "product" ? (
              <Search className="h-4 w-4" aria-hidden="true" />
            ) : (
              <Package className="h-4 w-4" aria-hidden="true" />
            )}
            {mode === "product" ? (fr ? "Recherche par mots-clés" : "Search by keyword") : fr ? "Recherche par produit" : "Search by product"}
          </Button>
          <Button variant="ghost" data-testid="ask-mode-btn" onClick={() => setMode(mode === "ask" ? "search" : "ask")}>
            {mode === "ask" ? (
              <Search className="h-4 w-4" aria-hidden="true" />
            ) : (
              <MessageSquareText className="h-4 w-4" aria-hidden="true" />
            )}
            {mode === "ask" ? (fr ? "Recherche par mots-clés" : "Search by keyword") : fr ? "Poser une question" : "Ask a question"}
          </Button>
          </>
        }
      />

      {mode === "product" ? <ProductSearchPanel /> : (
      <>
      <Panel>
        <form onSubmit={handleSubmit} className="flex flex-col gap-2 sm:flex-row">
          <div className="min-w-0 flex-1">
            {mode === "ask" ? (
              <Input
                type="text"
                aria-label={fr ? "Votre question" : "Your question"}
                value={question}
                onChange={(e) => setQuestion(e.target.value)}
                data-testid="ask-question-input"
              />
            ) : (
              <Input
                type="search"
                autoFocus
                aria-label={fr ? "Rechercher des appels d'offres" : "Search tenders"}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={fr ? "Que vendez-vous ? Ex. pompes à eau" : "What do you sell? e.g. water pumps"}
                data-testid="clause-search-input"
              />
            )}
          </div>
          {mode === "search" ? (
            <div className="sm:w-48">
              <Select
                aria-label={fr ? "Pays" : "Country"}
                value={countryFilter}
                onChange={(e) => handleCountryClick(e.target.value)}
              >
                <option value="ALL">{fr ? "Tous les pays" : "All countries"}</option>
                {countryOptions.map(({ code, name }) => (
                  <option key={code} value={code}>
                    {name}
                  </option>
                ))}
              </Select>
            </div>
          ) : null}
          <Button type="submit" variant="primary" loading={loading} data-testid="clause-search-btn">
            {mode === "ask" ? (fr ? "Demander" : "Ask") : fr ? "Rechercher" : "Search"}
          </Button>
        </form>
        {mode === "search" ? (
          <form onSubmit={handleSubmit} className="mt-2 flex flex-col gap-2 sm:flex-row">
            <div className="min-w-0 sm:w-72">
              <Select
                aria-label={fr ? "Secteur" : "Sector"}
                data-testid="search-sector-filter"
                value={sectorFilter}
                onChange={(e) => {
                  setSectorFilter(e.target.value);
                  void runSearch(query, countryFilter, { ...filters, sector: e.target.value });
                }}
              >
                <option value="">{fr ? "Tous les secteurs" : "All sectors"}</option>
                {SECTORS.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s[locale]}
                  </option>
                ))}
              </Select>
            </div>
            <div className="min-w-0 flex-1">
              <Input
                type="text"
                aria-label={fr ? "Acheteur" : "Buyer"}
                placeholder={fr ? "Acheteur (une partie du nom), puis Entrée" : "Buyer (part of the name), then Enter"}
                value={buyerFilter}
                onChange={(e) => setBuyerFilter(e.target.value)}
                data-testid="search-buyer-filter"
              />
            </div>
          </form>
        ) : null}
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <span className="text-xs text-muted">{fr ? "Exemples :" : "Examples:"}</span>
          {(mode === "ask" ? QUESTION_CHIPS : EXAMPLE_QUERIES[locale]).map((term) => (
            <Button
              key={term}
              size="sm"
              className="max-w-full text-left"
              onClick={() => {
                if (mode === "ask") {
                  setQuestion(term);
                  void runAsk(term);
                } else {
                  setQuery(term);
                  void runSearch(term, countryFilter, filters);
                }
              }}
            >
              {term}
            </Button>
          ))}
        </div>
      </Panel>

      {/* Stale results stay visible but dimmed while the next search loads */}
      <div
        aria-busy={loading}
        data-testid="search-results"
        className={`space-y-4 transition-opacity duration-200 ease-out ${stale ? "pointer-events-none opacity-50" : ""}`}
      >
        {unavailable.map((key) => (
          <p key={key} role="status" className="text-sm text-caution">
            {key === "sam" && shownLive?.sam_available_at
              ? samQuotaMessage(shownLive.sam_available_at, fr)
              : `${portalName(SOURCE_PORTALS[key])} ${fr ? "indisponible" : "unavailable"}`}
          </p>
        ))}

        {failed.portals ? (
          <Panel>
            <EmptyState
              tone="error"
              title={fr ? "La recherche sur les portails a échoué" : "The portal search failed"}
              description={fr ? "Les portails n'ont pas répondu. Réessayez." : "The portals did not answer. Try again."}
              action={retry}
            />
          </Panel>
        ) : null}
        {failed.list && !failed.portals ? (
          <p role="alert" className="text-sm text-critical">
            {fr ? "Votre liste n'a pas pu être interrogée. Relancez la recherche." : "Your tender list could not be searched. Search again."}
          </p>
        ) : null}

        {mode === "search" ? (
          <SavedSearchesPanel
            current={searched === null ? null : buildSavedSearchQuery(searched, countryFilter, sectorFilter)}
          />
        ) : null}

        {mode === "ask" && askResult ? (
          <Panel
            data-testid="grounded-ask-card"
            title={fr ? "Réponse" : "Answer"}
            description={
              askResult.grounding_status === "NO_MATCHING_NOTICES"
                ? fr
                  ? "Aucun avis correspondant."
                  : "No matching notices."
                : fr
                  ? "Établie à partir des avis listés ci-dessous. Vérifiez chaque avis officiel."
                  : "Based on the notices listed below. Check each official notice."
            }
            actions={
              <>
                {isModelAnswer(askResult) ? <AiDisclosureBadge /> : null}
                <Button
                  size="sm"
                  onClick={() => {
                    void navigator.clipboard?.writeText(askResult.answer);
                    setCopiedAnswer(true);
                    setTimeout(() => setCopiedAnswer(false), 2000);
                  }}
                >
                  {copiedAnswer ? <Check className="h-4 w-4" aria-hidden="true" /> : <Copy className="h-4 w-4" aria-hidden="true" />}
                  {copiedAnswer ? (fr ? "Copié" : "Copied") : fr ? "Copier" : "Copy"}
                </Button>
              </>
            }
          >
            {askResult.applied_filters ? (
              <p className="mb-3 text-sm text-secondary" data-testid="ask-applied-filters">
                {fr ? "Filtres appliqués : " : "Filters applied: "}
                {askResult.applied_filters}
              </p>
            ) : null}
            <GroundedAnswerLines answer={askResult.answer} notices={askResult.notices} />
          </Panel>
        ) : null}

        {loading && liveItems.length === 0 ? (
          <Panel>
            <Skeleton lines={3} className="h-16 w-full" />
          </Panel>
        ) : null}

        {liveItems.length > 0 || answered.length > 0 ? (
          <Panel
            flush
            data-testid="live-portal-results"
            title={fr ? "Avis publics" : "Public notices"}
            description={
              fr
                ? "« Importer » ajoute l'avis à votre liste d'appels d'offres."
                : "Import tender adds the notice to your tender list."
            }
          >
            {displayGroups.map((group) => (
              <section key={group.key ?? "ask"} className="border-t border-border first:border-t-0">
                {group.key ? (
                  <p className="px-4 pt-3 text-xs font-semibold text-muted sm:px-6">{portalName(SOURCE_PORTALS[group.key])}</p>
                ) : null}
                {group.key && portalPages[group.key]?.loading ? (
                  <div aria-busy="true" className="px-4 py-4 sm:px-6">
                    <p role="status" className="sr-only">
                      {t("live.pager.loading").replace("{portal}", portalName(SOURCE_PORTALS[group.key]))}
                    </p>
                    <Skeleton lines={3} className="h-16 w-full" />
                  </div>
                ) : (
                  <ul className="divide-y divide-border">
                    {group.items.map((notice) => (
                <li key={notice.id} className="flex flex-col gap-3 px-4 py-4 sm:px-6 md:flex-row md:items-start md:justify-between">
                  <div className="min-w-0 [overflow-wrap:anywhere]">
                    <p className="text-sm font-semibold text-foreground">{highlightMatch(notice.title, highlight)}</p>
                    <p className="mt-1 text-xs text-secondary">
                      {notice.buyer_name} · {notice.country}
                    </p>
                    <p className="mt-1 text-xs text-muted">
                      {portalName(notice.portal)} · <span className="font-mono">{notice.external_ref}</span>
                    </p>
                    <p className="mt-1 text-xs text-muted tabular-nums">{noticeDates(notice, locale)}</p>
                    {importFailed?.id === notice.id ? (
                      <p role="alert" className="mt-2 text-sm font-medium text-critical">
                        {importError(importFailed.status)}
                      </p>
                    ) : null}
                  </div>
                  <div className="flex shrink-0 flex-wrap items-center gap-3 md:flex-col md:items-end md:gap-1">
                    <Button
                      size="sm"
                      data-testid={`import-live-btn-${notice.external_ref}`}
                      loading={importingId === notice.id}
                      disabled={importingId !== null}
                      onClick={() => void handleImportLive(notice)}
                    >
                      <Download className="h-4 w-4" aria-hidden="true" />
                      {fr ? "Importer" : "Import tender"}
                    </Button>
                    <span className="text-xs">
                      <ExternalTextLink href={notice.official_url}>{fr ? "Avis officiel" : "Official notice"}</ExternalTextLink>
                    </span>
                  </div>
                </li>
                    ))}
                  </ul>
                )}
                {group.key ? renderGroupFooter(group.key) : null}
              </section>
            ))}
            {shownLive && answered.length > 0 ? (
              <ul className="divide-y divide-border border-t border-border text-xs">
                {answered.map((key) => {
                  const shown = portalPages[key]?.items.length ?? shownLive.items.filter((n) => n.portal === SOURCE_PORTALS[key]).length;
                  const total = shownLive[`total_${key}`];
                  const name = portalName(SOURCE_PORTALS[key]);
                  return (
                    <li key={key} className="flex flex-wrap items-center justify-between gap-x-3 px-4 py-1 sm:px-6 sm:py-2">
                      <span className="text-muted tabular-nums">
                        {name}:{" "}
                        {total === 0
                          ? fr
                            ? "aucun résultat"
                            : "no matches"
                          : fr
                            ? `${count(shown)} affichés sur ${count(total)}`
                            : `showing ${count(shown)} of ${count(total)}`}
                      </span>
                      {total > shown ? (
                        <ExternalTextLink href={portalSearchUrl(key, shownLive.query)}>
                          {fr ? `Tous les résultats sur ${name}` : `All results on ${name}`}
                        </ExternalTextLink>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            ) : null}
          </Panel>
        ) : null}

        {nothingFound ? (
          <Panel>
            <EmptyState
              title={fr ? "Aucun résultat" : "No matching notices or awards"}
              description={fr ? "Essayez d'autres mots ou « Tous les pays »." : "Try other words, or All countries."}
            />
          </Panel>
        ) : null}

        {mode === "search" && filteredTenders.length > 0 ? (
          <Panel flush title={fr ? "Dans votre liste" : "In your tender list"}>
            <ul className="divide-y divide-border">
              {filteredTenders.map((tender) => (
                <li key={tender.id} className="px-4 py-4 sm:px-6 [overflow-wrap:anywhere]">
                  <p className="text-sm font-semibold text-foreground">{highlightMatch(tender.title, searched ?? "")}</p>
                  <p className="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted">
                    <span className="font-mono">{tender.external_ref}</span>
                    <span>
                      {portalName(tender.source_portal)} · {tender.buyer_country}
                    </span>
                    {tender.is_simulated_seed ? <StatusBadge code="SIMULATED_TRIAL_SEED" /> : null}
                  </p>
                  <ul className="mt-2 space-y-3">
                    {tender.matching_clauses.map((clause) => (
                      <li key={clause.id}>
                        <p className="flex flex-wrap items-center gap-2 text-xs text-muted">
                          <span className="font-semibold text-foreground">Clause {clause.clause_ref}</span>
                          <span>p. {clause.page_number}</span>
                          <StatusBadge code={clause.category} />
                          <StatusBadge code={clause.verification_status} />
                        </p>
                        <p className="mt-1 max-w-[75ch] text-sm text-secondary">
                          {highlightMatch(clause.requirement_text, searched ?? "")}
                        </p>
                      </li>
                    ))}
                  </ul>
                </li>
              ))}
            </ul>
          </Panel>
        ) : null}

        {mode === "search" && searched !== null && filteredAwards.length > 0 ? (
          <Panel flush>
            <details className="group" data-testid="search-past-awards">
              <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 rounded-lg px-4 py-3 sm:px-6">
                <span className="flex flex-wrap items-center gap-2">
                  <span className="text-base font-semibold text-foreground">
                    {fr ? "Attributions passées" : "Past awards"} ({filteredAwards.length})
                  </span>
                  {filteredAwards.some((aw) => aw.seed_badge) ? <StatusBadge code="SIMULATED_TRIAL_SEED" /> : null}
                </span>
                <ChevronDown className="h-4 w-4 shrink-0 text-muted group-open:rotate-180" aria-hidden="true" />
              </summary>
              <ul className="divide-y divide-border border-t border-border">
                {filteredAwards.slice(0, 6).map((aw) => (
                  <li key={aw.notice_ref} className="px-4 py-3 sm:px-6 [overflow-wrap:anywhere]">
                    <p className="text-sm font-medium text-foreground">{highlightMatch(aw.title, searched)}</p>
                    <p className="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted">
                      <span className="font-mono">{aw.notice_ref}</span>
                      <span>
                        {aw.buyer_name} · {aw.buyer_country}
                      </span>
                      <StatusBadge code={aw.award_status} />
                    </p>
                    {aw.winner_name || aw.awarded_value ? (
                      <p className="mt-1 text-xs text-secondary tabular-nums">
                        {[
                          aw.winner_name ? `${fr ? "Attributaire" : "Winner"}: ${aw.winner_name}` : "",
                          aw.awarded_value ? formatMoney(aw.awarded_value, aw.currency ?? "", locale) : "",
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                      </p>
                    ) : null}
                  </li>
                ))}
              </ul>
              {onOpenMarket ? (
                <div className="border-t border-border px-4 py-3 sm:px-6">
                  <Button variant="ghost" size="sm" onClick={onOpenMarket}>
                    {fr ? "Voir toutes les attributions dans Marché" : "See all awards in Market"}
                    <ArrowRight className="h-4 w-4" aria-hidden="true" />
                  </Button>
                </div>
              ) : null}
            </details>
          </Panel>
        ) : null}
      </div>
      </>
      )}
    </div>
  );
}
