"use client";

import { useCallback, useEffect, useState } from "react";
import { AiDocumentLabView } from "@/components/ai/AiDocumentLabView";
import { GovernanceView } from "@/components/governance/GovernanceView";
import { MarketIntelligenceView } from "@/components/market/MarketIntelligenceView";
import { AppShell, type WorkspaceTab } from "@/components/shell/AppShell";
import { SourcingView } from "@/components/sourcing/SourcingView";
import { TenderWorkspaceView } from "@/components/tender/TenderWorkspaceView";
import { getActiveActor } from "@/lib/bffClient";
import { DEFAULT_DEMO_ACTOR, DEFAULT_TENDER_ID } from "@/lib/demoConfig";
import type { DemoActor } from "@/lib/types";

export default function HomePage() {
  const [activeTab, setActiveTab] = useState<WorkspaceTab>("workspace");
  const [refreshKey, setRefreshKey] = useState(0);
  const [actor, setActor] = useState<DemoActor>(DEFAULT_DEMO_ACTOR);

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

  const handleDataChanged = useCallback(() => {
    setRefreshKey((prev) => prev + 1);
  }, []);

  return (
    <AppShell
      activeTab={activeTab}
      onTabChange={setActiveTab}
      tenderId={DEFAULT_TENDER_ID}
      refreshKey={refreshKey}
      actor={actor}
      onActorChange={setActor}
    >
      {activeTab === "workspace" ? (
        <TenderWorkspaceView
          tenderId={DEFAULT_TENDER_ID}
          refreshKey={refreshKey}
          onDataChanged={handleDataChanged}
          onNavigateTab={setActiveTab}
        />
      ) : activeTab === "sourcing" ? (
        <SourcingView
          tenderId={DEFAULT_TENDER_ID}
          refreshKey={refreshKey}
          onDataChanged={handleDataChanged}
        />
      ) : activeTab === "market" ? (
        <MarketIntelligenceView refreshKey={refreshKey} />
      ) : activeTab === "ai-lab" ? (
        <AiDocumentLabView />
      ) : (
        <GovernanceView
          tenderId={DEFAULT_TENDER_ID}
          refreshKey={refreshKey}
          onDataChanged={handleDataChanged}
        />
      )}
    </AppShell>
  );
}
