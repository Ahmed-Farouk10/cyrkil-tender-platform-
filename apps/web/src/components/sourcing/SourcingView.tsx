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
      <BidReadinessCard tenderId={tenderId} refreshKey={refreshKey} />
      <SupplierComparisonMatrix tenderId={tenderId} refreshKey={refreshKey} />
      <PartnerConsortiumPanel tenderId={tenderId} refreshKey={refreshKey} />
      <LandedCostCalculator tenderId={tenderId} />
    </div>
  );
}
