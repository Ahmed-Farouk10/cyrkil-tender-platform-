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
      <div className="glass-panel rounded-2xl px-5 py-4">
        <div className="font-mono text-[11px] font-semibold tracking-wider text-highlight uppercase">
          Step 2 · Sourcing &amp; Pricing
        </div>
        <p className="mt-1 text-xs leading-relaxed text-secondary">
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
