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
