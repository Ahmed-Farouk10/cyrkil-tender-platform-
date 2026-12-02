"use client";

import { BidSectionBoard } from "@/components/governance/BidSectionBoard";
import { EnquiryDrafterModal } from "@/components/governance/EnquiryDrafterModal";
import { EvidenceVaultPanel } from "@/components/governance/EvidenceVaultPanel";
import { ExportLockGate } from "@/components/governance/ExportLockGate";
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
      <div className="space-y-2">
        <h1 className="font-display text-xl font-bold tracking-tight text-foreground sm:text-2xl">
          {locale === "fr" ? "Gouvernance & Audit" : "Governance & Audit"}
        </h1>
        <p className="text-xs text-muted">
          {locale === "fr"
            ? "Examinez et approuvez les quatre sections de l'offre, appliquez le verrou d'export 409 sur les approbations obsolètes et vérifiez le coffre de preuves SHA-256."
            : "Review and approve all four bid sections, enforce the 409 export lock on stale approvals, and verify the SHA-256 Evidence Vault."}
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
              {locale === "fr"
                ? activeTender.is_simulated_seed
                  ? "DÉMO"
                  : "DIRECT"
                : activeTender.is_simulated_seed
                  ? "SEED"
                  : "LIVE"}
            </span>
            <span className="font-mono font-semibold text-primary">
              {activeTender.external_ref}
            </span>
            <span className="truncate text-secondary">{activeTender.title}</span>
          </div>
        ) : null}
      </div>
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
