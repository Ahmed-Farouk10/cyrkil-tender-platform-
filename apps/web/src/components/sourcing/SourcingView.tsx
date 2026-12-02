"use client";

import { BidReadinessCard } from "@/components/sourcing/BidReadinessCard";
import { LandedCostCalculator } from "@/components/sourcing/LandedCostCalculator";
import { PartnerConsortiumPanel } from "@/components/sourcing/PartnerConsortiumPanel";
import { SupplierComparisonMatrix } from "@/components/sourcing/SupplierComparisonMatrix";
import type { TenderSummaryItem } from "@/lib/types";

export function SourcingView({
  tenderId,
  activeTender,
  refreshKey,
  onDataChanged,
}: {
  tenderId: string;
  activeTender?: TenderSummaryItem;
  refreshKey: number;
  onDataChanged: () => void;
}) {
  return (
    <div className="space-y-6" data-testid="sourcing-view">
      <div className="space-y-2">
        <h1 className="font-display text-xl font-bold tracking-tight text-foreground sm:text-2xl">
          Sourcing &amp; Landed Cost
        </h1>
        <p className="text-xs text-muted">
          Verify supplier factory certificates against the active tender version, score local consortium partners, and run deterministic Incoterms 2020 landed cost math.
        </p>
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
      </div>
      <BidReadinessCard tenderId={tenderId} refreshKey={refreshKey} />
      <SupplierComparisonMatrix
        tenderId={tenderId}
        refreshKey={refreshKey}
        onDataChanged={onDataChanged}
      />
      <PartnerConsortiumPanel tenderId={tenderId} refreshKey={refreshKey} />
      <LandedCostCalculator tenderId={tenderId} />
    </div>
  );
}
