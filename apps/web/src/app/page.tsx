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

  const handleTenderImported = useCallback((newTenderId: string) => {
    setSelectedTenderId(newTenderId);
    setRefreshKey((prev) => prev + 1);
  }, []);

  const activeTender = tenders.find((t) => t.id === selectedTenderId);

  return (
    <AppShell
      activeTab={activeTab}
      onTabChange={setActiveTab}
      tenderId={selectedTenderId}
      tenders={tenders}
      onSelectTender={setSelectedTenderId}
      refreshKey={refreshKey}
      actor={actor}
      onActorChange={setActor}
    >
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
          refreshKey={refreshKey}
          onDataChanged={handleDataChanged}
        />
      ) : activeTab === "market" ? (
        <MarketIntelligenceView refreshKey={refreshKey} />
      ) : activeTab === "ai-lab" ? (
        <AiDocumentLabView activeTenderTitle={activeTender?.title} />
      ) : (
        <GovernanceView
          tenderId={selectedTenderId}
          refreshKey={refreshKey}
          onDataChanged={handleDataChanged}
        />
      )}
    </AppShell>
  );
}
