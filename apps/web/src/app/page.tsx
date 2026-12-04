"use client";

import { Suspense, useCallback, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { AiDocumentLabView } from "@/components/ai/AiDocumentLabView";
import { AiQualityView } from "@/components/ai/AiQualityView";
import { CompaniesView } from "@/components/company/CompaniesView";
import { GovernanceView } from "@/components/governance/GovernanceView";
import { MarketIntelligenceView } from "@/components/market/MarketIntelligenceView";
import { AppShell } from "@/components/shell/AppShell";
import { ImportedBanner } from "@/components/shell/ImportedBanner";
import { InlineError } from "@/components/shell/InlineError";
import { SourcingView } from "@/components/sourcing/SourcingView";
import { CountryView } from "@/components/tender/CountryView";
import { SearchView } from "@/components/tender/SearchView";
import { TenderListView } from "@/components/tender/TenderListView";
import { TenderWorkspaceView } from "@/components/tender/TenderWorkspaceView";
import { getActiveActor, listWorkspaceTenders } from "@/lib/bffClient";
import { DEFAULT_TENDER_ID } from "@/lib/demoConfig";
import { useI18n } from "@/lib/i18n";
import { appHref, parseLocation, type WorkspaceTab } from "@/lib/navigation";
import type { DemoActor, TenderListResponse, TenderSummaryItem } from "@/lib/types";

function Home() {
  const { locale } = useI18n();
  const router = useRouter();
  const params = useSearchParams();
  const [refreshKey, setRefreshKey] = useState(0);
  const [actor, setActor] = useState<DemoActor | null>(null);
  const [actorFailed, setActorFailed] = useState(false);
  const [actorAttempt, setActorAttempt] = useState(0);
  const [list, setList] = useState<(TenderListResponse & { removed: TenderSummaryItem[] }) | null>(null);
  const [listFailed, setListFailed] = useState(false);
  const [imported, setImported] = useState<{
    tenderId: string;
    externalRef: string;
    title: string;
  } | null>(null);

  useEffect(() => {
    let mounted = true;
    setActorFailed(false);
    void getActiveActor()
      .then((res) => {
        if (mounted) setActor(res);
      })
      .catch(() => {
        if (mounted) setActorFailed(true);
      });
    return () => {
      mounted = false;
    };
  }, [actorAttempt]);

  useEffect(() => {
    let mounted = true;
    setListFailed(false);
    void Promise.all([listWorkspaceTenders(), listWorkspaceTenders(true)])
      .then(([res, archived]) => {
        if (mounted) setList({ ...res, removed: archived.items });
      })
      .catch(() => {
        if (mounted) setListFailed(true);
      });
    return () => {
      mounted = false;
    };
  }, [refreshKey]);

  const tenders = list?.items ?? [];
  const removed = list?.removed ?? [];
  const requested = params.get("tender");
  // A tender missing from complete (not truncated at 50) lists is unknown; a just-imported one
  // may not be in a list yet.
  const unknown =
    list !== null &&
    tenders.length < 50 &&
    removed.length < 50 &&
    requested !== imported?.tenderId &&
    ![...tenders, ...removed].some((t) => t.id === requested);
  const { view, tenderId: chosenTenderId } = parseLocation(
    params.get("view"),
    unknown ? null : requested
  );
  // With no tender asked for, a removed default gives way to the first listed one.
  const defaultRemoved = removed.some((t) => t.id === DEFAULT_TENDER_ID);
  const tenderId = chosenTenderId ?? ((defaultRemoved ? tenders[0]?.id : undefined) ?? DEFAULT_TENDER_ID);
  const removedCurrent = removed.find((t) => t.id === tenderId);
  const activeTender = tenders.find((t) => t.id === tenderId) ?? removedCurrent;
  // The switcher keeps a removed tender only while it is the open one, and marks it.
  const switcherTenders = removedCurrent
    ? [...tenders, { ...removedCurrent, title: `[${locale === "fr" ? "Retiré" : "Removed"}] ${removedCurrent.title}` }]
    : tenders;

  const go = (nextView: WorkspaceTab, nextTender: string | null = chosenTenderId) => {
    // Re-opening Search from Search would drop the query from the URL.
    if (nextView === "search" && view === "search") return;
    router.push(appHref(nextView, nextTender));
  };

  const handleDataChanged = useCallback(() => {
    setRefreshKey((prev) => prev + 1);
  }, []);

  const handleTenderImported = (
    newTenderId: string,
    meta?: { externalRef: string; title: string }
  ) => {
    setImported(meta ? { tenderId: newTenderId, ...meta } : null);
    handleDataChanged();
    go("workspace", newTenderId);
  };

  return (
    <AppShell
      activeTab={view}
      onTabChange={(next) => go(next)}
      tenderId={tenderId}
      tenders={switcherTenders}
      onSelectTender={(id) => {
        setImported(null);
        go(view === "tenders" || view === "search" ? "workspace" : view, id);
      }}
      onOpenTender={(id) => go("workspace", id)}
      onOpenOwnCompany={() => router.push("/?view=companies&company=own")}
      refreshKey={refreshKey}
      actor={actor}
    >
      {listFailed ? (
        <InlineError
          message={
            locale === "fr"
              ? "Impossible de charger la liste des appels d'offres."
              : "Could not load the tender list."
          }
          onRetry={handleDataChanged}
        />
      ) : null}
      {actorFailed ? (
        <InlineError
          message={
            locale === "fr"
              ? "Impossible de charger votre identité."
              : "Could not load your signed-in identity."
          }
          onRetry={() => setActorAttempt((n) => n + 1)}
        />
      ) : null}

      {imported && imported.tenderId === tenderId ? (
        <ImportedBanner externalRef={imported.externalRef} title={imported.title} onDismiss={() => setImported(null)} />
      ) : null}

      {view === "tenders" ? (
        <TenderListView
          tenders={list?.items ?? null}
          removed={removed}
          failed={listFailed}
          onOpen={(id) => go("workspace", id)}
          onSearch={() => go("search")}
          onRemoved={(id) => {
            // The open tender left the list: drop it from the URL so another one becomes current.
            if (id === chosenTenderId) router.replace(appHref("tenders", null), { scroll: false });
            handleDataChanged();
          }}
          onRestored={handleDataChanged}
          onCreated={(id) => {
            handleDataChanged();
            go("workspace", id);
          }}
        />
      ) : view === "search" ? (
        <SearchView
          initialQuery={params.get("q") ?? ""}
          initialCountry={params.get("country") ?? "ALL"}
          // replace, not push: refining a search should not add a history entry per attempt
          onSearch={(query, country) =>
            router.replace(appHref("search", chosenTenderId, { query, country }), { scroll: false })
          }
          onOpenMarket={() => go("market")}
          onTenderImported={handleTenderImported}
        />
      ) : view === "workspace" ? (
        <TenderWorkspaceView
          key={tenderId}
          tenderId={tenderId}
          refreshKey={refreshKey}
          onDataChanged={handleDataChanged}
          onNavigateTab={(next) => go(next)}
          // Pin it in the URL, so removing the default tender does not switch away from it.
          onRemoved={() => router.replace(appHref("workspace", tenderId), { scroll: false })}
        />
      ) : view === "sourcing" ? (
        <SourcingView
          key={tenderId}
          tenderId={tenderId}
          activeTender={activeTender}
          refreshKey={refreshKey}
          onDataChanged={handleDataChanged}
        />
      ) : view === "companies" ? (
        <CompaniesView focus={params.get("company")} />
      ) : view === "market" ? (
        <MarketIntelligenceView refreshKey={refreshKey} activeTender={activeTender} />
      ) : view === "countries" ? (
        <CountryView
          country={/^[A-Z]{2}$/.test(params.get("country") ?? "") ? params.get("country") : null}
          onSelectCountry={(code) => router.push(`/?view=countries${code ? `&country=${code}` : ""}`)}
          onOpenTender={(id) => go("workspace", id)}
          onSearchCountry={(code) => router.push(appHref("search", chosenTenderId, { query: "all", country: code }))}
        />
      ) : view === "ai-lab" ? (
        <AiDocumentLabView activeTender={activeTender} activeTenderTitle={activeTender?.title} />
      ) : view === "ai-quality" ? (
        <AiQualityView />
      ) : (
        <GovernanceView
          key={tenderId}
          tenderId={tenderId}
          activeTender={activeTender}
          actor={actor ?? undefined}
          refreshKey={refreshKey}
          onDataChanged={handleDataChanged}
        />
      )}
    </AppShell>
  );
}

export default function HomePage() {
  // useSearchParams needs a Suspense boundary for the static prerender.
  return (
    <Suspense>
      <Home />
    </Suspense>
  );
}
