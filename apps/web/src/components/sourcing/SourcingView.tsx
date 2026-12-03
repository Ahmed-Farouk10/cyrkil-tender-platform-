"use client";

import { useState } from "react";
import { BidReadinessCard } from "@/components/sourcing/BidReadinessCard";
import { ConsortiumCoveragePanel } from "@/components/sourcing/ConsortiumCoveragePanel";
import { LandedCostCalculator } from "@/components/sourcing/LandedCostCalculator";
import { PartnerConsortiumPanel } from "@/components/sourcing/PartnerConsortiumPanel";
import { SupplierComparisonMatrix } from "@/components/sourcing/SupplierComparisonMatrix";
import { SupplierQualificationPanel } from "@/components/sourcing/SupplierQualificationPanel";
import { Button, PageHeader, StatusBadge } from "@/components/ui";
import { useI18n } from "@/lib/i18n";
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
  const { locale, t } = useI18n();
  const isFr = locale === "fr";
  const [calculatorOpen, setCalculatorOpen] = useState(false);

  return (
    <div className="space-y-6" data-testid="sourcing-view">
      <PageHeader
        title={isFr ? "Fournisseurs & coûts" : "Suppliers & costs"}
        description={
          isFr
            ? "Vérifiez les certificats fournisseurs, évaluez les partenaires locaux et calculez le coût rendu."
            : "Verify supplier certificates, score local partners, and calculate landed cost."
        }
        meta={
          activeTender ? (
            <>
              <StatusBadge
                code={activeTender.is_simulated_seed ? "SIMULATED_TRIAL_SEED" : "OFFICIAL_NOTICE"}
              />
              <span className="font-mono font-semibold text-accent-text">
                {activeTender.external_ref}
              </span>
              <span className="min-w-0 truncate text-secondary">{activeTender.title}</span>
            </>
          ) : undefined
        }
        actions={
          <Button
            variant="primary"
            data-testid="open-landed-cost-btn"
            onClick={() => setCalculatorOpen(true)}
          >
            {t("suppliers.calculate")}
          </Button>
        }
      />

      <BidReadinessCard tenderId={tenderId} refreshKey={refreshKey} />
      <SupplierComparisonMatrix
        tenderId={tenderId}
        refreshKey={refreshKey}
        onDataChanged={onDataChanged}
      />
      <PartnerConsortiumPanel tenderId={tenderId} refreshKey={refreshKey} />
      <SupplierQualificationPanel tenderId={tenderId} />
      <ConsortiumCoveragePanel tenderId={tenderId} />
      <LandedCostCalculator
        tenderId={tenderId}
        open={calculatorOpen}
        onClose={() => setCalculatorOpen(false)}
      />
    </div>
  );
}
