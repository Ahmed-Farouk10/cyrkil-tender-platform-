"use client";

import { BidSectionBoard } from "@/components/governance/BidSectionBoard";
import { EnquiryDrafterModal } from "@/components/governance/EnquiryDrafterModal";
import { EvidenceVaultPanel } from "@/components/governance/EvidenceVaultPanel";
import { ExportLockGate } from "@/components/governance/ExportLockGate";

export function GovernanceView({
  tenderId,
  refreshKey,
  onDataChanged,
}: {
  tenderId: string;
  refreshKey: number;
  onDataChanged: () => void;
}) {
  return (
    <div className="space-y-6" data-testid="governance-view">
      <div className="space-y-1">
        <h1 className="font-display text-xl font-bold tracking-tight text-foreground sm:text-2xl">
          Governance &amp; Audit
        </h1>
        <p className="text-xs text-muted">
          Review and approve all four bid sections, enforce the 409 export lock on stale approvals, and verify the SHA-256 Evidence Vault.
        </p>
      </div>
      <BidSectionBoard
        tenderId={tenderId}
        refreshKey={refreshKey}
        onDataChanged={onDataChanged}
      />
      <ExportLockGate tenderId={tenderId} onDataChanged={onDataChanged} />
      <EnquiryDrafterModal tenderId={tenderId} onDataChanged={onDataChanged} />
      <EvidenceVaultPanel tenderId={tenderId} refreshKey={refreshKey} />
    </div>
  );
}
