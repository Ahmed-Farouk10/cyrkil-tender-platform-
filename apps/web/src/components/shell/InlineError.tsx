"use client";

import { AlertTriangle } from "lucide-react";
import { useI18n } from "@/lib/i18n";

export function InlineError({ message, onRetry }: { message: string; onRetry: () => void }) {
  const { locale } = useI18n();
  return (
    <div
      role="alert"
      className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-critical/35 bg-critical/10 px-3.5 py-2.5 text-xs text-critical"
    >
      <span className="flex items-center gap-2">
        <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
        {message}
      </span>
      <button type="button" onClick={onRetry} className="btn-secondary px-3 py-1 text-xs">
        {locale === "fr" ? "Réessayer" : "Retry"}
      </button>
    </div>
  );
}
