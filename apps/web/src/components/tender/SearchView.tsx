"use client";

import { useState } from "react";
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
  const [country, setCountry] = useState<string | undefined>(undefined);
  return (
    <div className="space-y-5">
      <ClauseSearchPanel
        initialQuery={initialQuery}
        initialCountry={initialCountry}
        onSearch={onSearch}
        externalCountry={country}
        onOpenMarket={onOpenMarket}
        onTenderImported={onTenderImported}
      />
      <ConnectorRegistryPanel
        onSelectCountry={(code) => {
          setCountry(code);
          window.scrollTo({ top: 0, behavior: "smooth" });
        }}
      />
    </div>
  );
}
