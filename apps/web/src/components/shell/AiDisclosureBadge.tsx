"use client";

import { Bot, CheckCircle2, AlertTriangle } from "lucide-react";
import { useI18n } from "@/lib/i18n";

interface AiDisclosureBadgeProps {
  verificationStatus?: string;
  compact?: boolean;
  className?: string;
}

export function AiDisclosureBadge({
  verificationStatus,
  compact = false,
  className = "",
}: AiDisclosureBadgeProps) {
  const { locale, t } = useI18n();

  const normalizedStatus = verificationStatus?.toUpperCase();
  const isVerified = normalizedStatus === "VERIFIED";
  const isNeedsReview = normalizedStatus === "NEEDS_REVIEW";

  const statusLabel = isVerified
    ? locale === "fr"
      ? "VÉRIFIÉ"
      : "VERIFIED"
    : isNeedsReview
      ? locale === "fr"
        ? "À VÉRIFIER"
        : "NEEDS_REVIEW"
      : normalizedStatus;

  return (
    <span className={`inline-flex flex-wrap items-center gap-1.5 ${className}`}>
      <span
        className="inline-flex items-center gap-1 rounded-md border border-border bg-surface-raised px-2 py-0.5 font-mono text-[10px] font-medium tracking-wide text-secondary uppercase"
        title={t("header.humanLoop")}
      >
        <Bot className="h-3 w-3 shrink-0 text-muted" aria-hidden="true" />
        <span>{compact ? "AI · NOT HUMAN" : t("header.aiDisclosure")}</span>
      </span>

      {statusLabel ? (
        <span
          className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 font-mono text-[10px] font-semibold tracking-wide uppercase ${
            isVerified
              ? "border-success/30 bg-success/10 text-success"
              : isNeedsReview
                ? "border-caution/30 bg-caution/10 text-caution"
                : "border-border bg-surface-raised text-secondary"
          }`}
        >
          {isVerified ? (
            <CheckCircle2 className="h-3 w-3 shrink-0" aria-hidden="true" />
          ) : isNeedsReview ? (
            <AlertTriangle className="h-3 w-3 shrink-0" aria-hidden="true" />
          ) : null}
          <span>{statusLabel}</span>
        </span>
      ) : null}
    </span>
  );
}
