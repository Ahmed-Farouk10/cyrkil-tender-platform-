"use client";

import { Suspense, useCallback, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { AiDocumentLabView } from "@/components/ai/AiDocumentLabView";
import { GovernanceView } from "@/components/governance/GovernanceView";
import { MarketIntelligenceView } from "@/components/market/MarketIntelligenceView";
import { AppShell } from "@/components/shell/AppShell";
import { ImportedBanner } from "@/components/shell/ImportedBanner";
import { InlineError } from "@/components/shell/InlineError";
import { SourcingView } from "@/components/sourcing/SourcingView";
import { SearchView } from "@/components/tender/SearchView";
import { TenderListView } from "@/components/tender/TenderListView";
import { TenderWorkspaceView } from "@/components/tender/TenderWorkspaceView";
import { getActiveActor, listWorkspaceTenders } from "@/lib/bffClient";
import { DEFAULT_DEMO_ACTOR, DEFAULT_TENDER_ID } from "@/lib/demoConfig";
import { useI18n } from "@/lib/i18n";
import { appHref, parseLocation, type WorkspaceTab } from "@/lib/navigation";
import type { DemoActor, TenderListResponse } from "@/lib/types";

function Home() {
  const { locale } = useI18n();
  const router = useRouter();
  const params = useSearchParams();
  const [refreshKey, setRefreshKey] = useState(0);
  const [actor, setActor] = useState<DemoActor>(DEFAULT_DEMO_ACTOR);
  const [actorFailed, setActorFailed] = useState(false);
  const [actorAttempt, setActorAttempt] = useState(0);
  const [list, setList] = useState<TenderListResponse | null>(null);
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
    void listWorkspaceTenders()
      .then((res) => {
        if (mounted) setList(res);
      })
      .catch(() => {
        if (mounted) setListFailed(true);
      });
    return () => {
      mounted = false;
    };
  }, [refreshKey]);

  const tenders = list?.items ?? [];
  const requested = params.get("tender");
  // A tender missing from a complete (not truncated at 50) list is unknown; a just-imported one
  // may not be in the list yet.
  const unknown =
    list !== null &&
    list.items.length < 50 &&
    requested !== imported?.tenderId &&
    !list.items.some((t) => t.id === requested);
  const { view, tenderId: chosenTenderId } = parseLocation(
    params.get("view"),
    unknown ? null : requested
  );
  const tenderId = chosenTenderId ?? DEFAULT_TENDER_ID;
  const activeTender = tenders.find((t) => t.id === tenderId);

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
      tenders={tenders}
      onSelectTender={(id) => {
        setImported(null);
        go(view === "tenders" || view === "search" ? "workspace" : view, id);
      }}
      refreshKey={refreshKey}
      actor={actor}
      onActorChange={(next) => {
        setActor(next);
        setActorFailed(false);
      }}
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
              ? `Impossible de charger votre identité de réviseur ; affichage de ${actor.name}.`
              : `Could not load your reviewer identity; showing ${actor.name}.`
          }
          onRetry={() => setActorAttempt((n) => n + 1)}
        />
      ) : null}

      {imported && imported.tenderId === tenderId ? (
        <ImportedBanner
          {...imported}
          activeView={view}
          refreshKey={refreshKey}
          onNavigate={(next) => go(next)}
          onDismiss={() => setImported(null)}
        />
      ) : null}

      {view === "tenders" ? (
        <TenderListView
          tenders={list?.items ?? null}
          failed={listFailed}
          onOpen={(id) => go("workspace", id)}
          onSearch={() => go("search")}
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
        />
      ) : view === "sourcing" ? (
        <SourcingView
          key={tenderId}
          tenderId={tenderId}
          activeTender={activeTender}
          refreshKey={refreshKey}
          onDataChanged={handleDataChanged}
        />
      ) : view === "market" ? (
        <MarketIntelligenceView refreshKey={refreshKey} activeTender={activeTender} />
      ) : view === "ai-lab" ? (
        <AiDocumentLabView activeTender={activeTender} activeTenderTitle={activeTender?.title} />
      ) : (
        <GovernanceView
          key={tenderId}
          tenderId={tenderId}
          activeTender={activeTender}
          actor={actor}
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
