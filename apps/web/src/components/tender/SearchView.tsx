"use client";

import { ClauseSearchPanel } from "@/components/tender/ClauseSearchPanel";
import { ConnectorRegistryPanel } from "@/components/tender/ConnectorRegistryPanel";

export function SearchView({
  initialQuery,
  initialCountry,
  onSearch,
  onOpenMarket,
  onTenderImported,
}: {
  initialQuery: string;
  initialCountry: string;
  onSearch: (query: string, country: string) => void;
  onOpenMarket: () => void;
  onTenderImported: (tenderId: string, meta?: { externalRef: string; title: string }) => void;
}) {
  return (
    <div className="space-y-4">
      <ClauseSearchPanel
        initialQuery={initialQuery}
        initialCountry={initialCountry}
        onSearch={onSearch}
        onOpenMarket={onOpenMarket}
        onTenderImported={onTenderImported}
      />
      <ConnectorRegistryPanel />
    </div>
  );
}
