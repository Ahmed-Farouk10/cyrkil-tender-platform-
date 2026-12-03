"use client";

import { BidSectionBoard } from "@/components/governance/BidSectionBoard";
import { EnquiryDrafterModal } from "@/components/governance/EnquiryDrafterModal";
import { EvidenceVaultPanel } from "@/components/governance/EvidenceVaultPanel";
import { ExportLockGate } from "@/components/governance/ExportLockGate";
import { PageHeader, StatusBadge } from "@/components/ui";
import { useI18n } from "@/lib/i18n";
import type { DemoActor, TenderSummaryItem } from "@/lib/types";

export function GovernanceView({
  tenderId,
  activeTender,
  actor,
  refreshKey,
  onDataChanged,
}: {
  tenderId: string;
  activeTender?: TenderSummaryItem;
  actor?: DemoActor;
  refreshKey: number;
  onDataChanged: () => void;
}) {
  const { locale } = useI18n();

  return (
    <div className="space-y-6" data-testid="governance-view">
      <PageHeader
        title={locale === "fr" ? "Validations & export" : "Sign-offs & export"}
        description={
          locale === "fr"
            ? "Approuvez les quatre sections de l'offre, exportez le dossier et vérifiez l'historique."
            : "Approve all four bid sections, export the bid package, and check its history."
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
      />
      <BidSectionBoard
        tenderId={tenderId}
        actor={actor}
        refreshKey={refreshKey}
        onDataChanged={onDataChanged}
      />
      <ExportLockGate
        tenderId={tenderId}
        activeTender={activeTender}
        actor={actor}
        refreshKey={refreshKey}
        onDataChanged={onDataChanged}
      />
      <EnquiryDrafterModal
        tenderId={tenderId}
        activeTender={activeTender}
        onDataChanged={onDataChanged}
      />
      <EvidenceVaultPanel tenderId={tenderId} refreshKey={refreshKey} />
    </div>
  );
}
