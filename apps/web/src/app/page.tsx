"use client";

import { useCallback, useEffect, useState } from "react";
import { AiDocumentLabView } from "@/components/ai/AiDocumentLabView";
import { GovernanceView } from "@/components/governance/GovernanceView";
import { MarketIntelligenceView } from "@/components/market/MarketIntelligenceView";
import { AppShell, type WorkspaceTab } from "@/components/shell/AppShell";
import { SourcingView } from "@/components/sourcing/SourcingView";
import { TenderWorkspaceView } from "@/components/tender/TenderWorkspaceView";
import { getActiveActor, listWorkspaceTenders } from "@/lib/bffClient";
import { DEFAULT_DEMO_ACTOR, DEFAULT_TENDER_ID } from "@/lib/demoConfig";
import type { DemoActor, TenderSummaryItem } from "@/lib/types";

export default function HomePage() {
  const [activeTab, setActiveTab] = useState<WorkspaceTab>("workspace");
  const [refreshKey, setRefreshKey] = useState(0);
  const [actor, setActor] = useState<DemoActor>(DEFAULT_DEMO_ACTOR);
  const [selectedTenderId, setSelectedTenderId] =
    useState<string>(DEFAULT_TENDER_ID);
  const [tenders, setTenders] = useState<TenderSummaryItem[]>([]);
  const [justImportedBanner, setJustImportedBanner] = useState<{
    externalRef: string;
    title: string;
  } | null>(null);

  useEffect(() => {
    let mounted = true;
    void getActiveActor()
      .then((res) => {
        if (mounted) setActor(res);
      })
      .catch(() => {
        // Keep default actor when BFF is not yet reachable
      });
    return () => {
      mounted = false;
    };
  }, []);

  useEffect(() => {
    let mounted = true;
    void listWorkspaceTenders()
      .then((res) => {
        if (mounted) setTenders(res.items);
      })
      .catch(() => {
        // Non-fatal: keep existing list
      });
    return () => {
      mounted = false;
    };
  }, [refreshKey]);

  const handleDataChanged = useCallback(() => {
    setRefreshKey((prev) => prev + 1);
  }, []);

  const handleTenderImported = useCallback(
    (newTenderId: string, meta?: { externalRef: string; title: string }) => {
      setSelectedTenderId(newTenderId);
      setRefreshKey((prev) => prev + 1);
      if (meta) {
        setJustImportedBanner(meta);
      }
      if (typeof window !== "undefined") {
        window.scrollTo({ top: 0, behavior: "smooth" });
      }
    },
    []
  );

  const activeTender = tenders.find((t) => t.id === selectedTenderId);

  return (
    <AppShell
      activeTab={activeTab}
      onTabChange={setActiveTab}
      tenderId={selectedTenderId}
      tenders={tenders}
      onSelectTender={(id) => {
        setSelectedTenderId(id);
        setJustImportedBanner(null);
      }}
      refreshKey={refreshKey}
      actor={actor}
      onActorChange={setActor}
    >
      {justImportedBanner ? (
        <div
          data-testid="tender-imported-banner"
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-success/35 bg-success/10 px-4 py-3 text-xs"
        >
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="rounded-md border border-success/40 bg-success/15 px-2 py-0.5 font-mono text-[10px] font-semibold text-success uppercase">
                LIVE TENDER SELECTED
              </span>
              <span className="font-mono font-semibold text-foreground">
                {justImportedBanner.externalRef}
              </span>
            </div>
            <p className="mt-1 truncate text-secondary">
              {justImportedBanner.title}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => setActiveTab("sourcing")}
              className="btn-secondary px-2.5 py-1 text-[11px]"
            >
              Go to Sourcing →
            </button>
            <button
              type="button"
              onClick={() => setActiveTab("governance")}
              className="btn-secondary px-2.5 py-1 text-[11px]"
            >
              Go to Governance →
            </button>
            <button
              type="button"
              onClick={() => setActiveTab("market")}
              className="btn-secondary px-2.5 py-1 text-[11px]"
            >
              Open in Market →
            </button>
            <button
              type="button"
              onClick={() => setActiveTab("ai-lab")}
              className="btn-secondary px-2.5 py-1 text-[11px]"
            >
              Open in AI Lab →
            </button>
            <button
              type="button"
              onClick={() => setJustImportedBanner(null)}
              aria-label="Dismiss"
              className="ml-1 rounded-md px-2 py-1 text-muted hover:text-foreground"
            >
              ×
            </button>
          </div>
        </div>
      ) : null}

      {activeTab === "workspace" ? (
        <TenderWorkspaceView
          tenderId={selectedTenderId}
          refreshKey={refreshKey}
          onDataChanged={handleDataChanged}
          onNavigateTab={setActiveTab}
          onTenderImported={handleTenderImported}
        />
      ) : activeTab === "sourcing" ? (
        <SourcingView
          tenderId={selectedTenderId}
          activeTender={activeTender}
          refreshKey={refreshKey}
          onDataChanged={handleDataChanged}
        />
      ) : activeTab === "market" ? (
        <MarketIntelligenceView
          refreshKey={refreshKey}
          activeTender={activeTender}
        />
      ) : activeTab === "ai-lab" ? (
        <AiDocumentLabView
          activeTender={activeTender}
          activeTenderTitle={activeTender?.title}
        />
      ) : (
        <GovernanceView
          tenderId={selectedTenderId}
          activeTender={activeTender}
          actor={actor}
          refreshKey={refreshKey}
          onDataChanged={handleDataChanged}
        />
      )}
    </AppShell>
  );
}
