"use client";

import { BidReadinessCard } from "@/components/sourcing/BidReadinessCard";
import { LandedCostCalculator } from "@/components/sourcing/LandedCostCalculator";
import { PartnerConsortiumPanel } from "@/components/sourcing/PartnerConsortiumPanel";
import { SupplierComparisonMatrix } from "@/components/sourcing/SupplierComparisonMatrix";

export function SourcingView({
  tenderId,
  refreshKey,
  onDataChanged: _onDataChanged,
}: {
  tenderId: string;
  refreshKey: number;
  onDataChanged: () => void;
}) {
  void _onDataChanged;
  return (
    <div className="space-y-6" data-testid="sourcing-view">
      <div className="space-y-1">
        <h1 className="font-display text-xl font-bold tracking-tight text-foreground sm:text-2xl">
          Sourcing &amp; Landed Cost
        </h1>
        <p className="text-xs text-muted">
          Verify supplier factory certificates against the active tender version, score local consortium partners, and run deterministic Incoterms 2020 landed cost math.
        </p>
      </div>
      <BidReadinessCard tenderId={tenderId} refreshKey={refreshKey} />
      <SupplierComparisonMatrix tenderId={tenderId} refreshKey={refreshKey} />
      <PartnerConsortiumPanel tenderId={tenderId} refreshKey={refreshKey} />
      <LandedCostCalculator tenderId={tenderId} />
    </div>
  );
}
