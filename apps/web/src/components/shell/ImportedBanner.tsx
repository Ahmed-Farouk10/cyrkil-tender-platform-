"use client";

import { X } from "lucide-react";
import { useI18n } from "@/lib/i18n";

/** Confirms the import. The next step lives on the workspace below, so there is only one. */
export function ImportedBanner({
  externalRef,
  title,
  onDismiss,
}: {
  externalRef: string;
  title: string;
  onDismiss: () => void;
}) {
  const { locale } = useI18n();
  const fr = locale === "fr";

  return (
    <div
      data-testid="tender-imported-banner"
      className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-success/35 bg-success/10 px-4 py-3 text-xs"
    >
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-semibold text-success">
            {fr ? "Appel d'offres importé" : "Tender imported"}
          </span>
          <span className="font-mono font-semibold text-foreground">{externalRef}</span>
        </div>
        <p className="mt-1 truncate text-secondary">{title}</p>
      </div>
      <button
        type="button"
        onClick={onDismiss}
        aria-label={fr ? "Fermer" : "Dismiss"}
        className="rounded-md p-1.5 text-muted hover:text-foreground"
      >
        <X className="h-3.5 w-3.5" aria-hidden="true" />
      </button>
    </div>
  );
}
