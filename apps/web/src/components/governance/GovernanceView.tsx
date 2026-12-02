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
      <div className="glass-panel rounded-2xl px-5 py-4">
        <div className="font-mono text-[11px] font-semibold tracking-wider text-highlight uppercase">
          Step 3 · Human Sign-Off &amp; Export Gate
        </div>
        <p className="mt-1 text-xs leading-relaxed text-secondary">
          Review and approve all four bid sections, test the hard 409 export lock whenever an addendum invalidates prior approvals, and verify the immutable SHA-256 Evidence Vault.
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
