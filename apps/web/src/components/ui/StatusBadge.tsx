"use client";

import {
  AlertTriangle,
  CheckCircle2,
  Circle,
  Clock,
  FlaskConical,
  XCircle,
} from "lucide-react";
import { useI18n } from "@/lib/i18n";
import { codeLabel } from "@/lib/labels";
import { cx } from "./cx";

export type StatusTone = "success" | "caution" | "critical" | "info" | "neutral" | "premium";

const TONE_BY_CODE: Record<string, StatusTone> = {
  APPROVED: "success",
  GO: "success",
  COMPLIANT: "success",
  CLEAR: "success",
  VERIFIED: "success",
  ELIGIBLE: "success",
  DELIVERED: "success",
  OFFICIAL_NOTICE: "success",
  NEEDS_REVIEW: "caution",
  NEEDS_REAPPROVAL: "caution",
  CONDITIONAL_GO: "caution",
  UNPUBLISHED_TIME: "caution",
  UNPUBLISHED_TIMEZONE: "caution",
  BLOCKED: "critical",
  NON_COMPLIANT: "critical",
  FLAGGED: "critical",
  FAILED: "critical",
  EXPIRED: "critical",
  INELIGIBLE: "critical",
  STALE_VERSION_APPROVAL_BLOCKED: "critical",
  IN_REVIEW: "info",
  SIMULATED_TRIAL_SEED: "premium",
};

const TONES: Record<StatusTone, { className: string; Icon: typeof Circle }> = {
  success: { className: "border-success/30 bg-success/10 text-success", Icon: CheckCircle2 },
  caution: { className: "border-caution/30 bg-caution/10 text-caution", Icon: AlertTriangle },
  critical: { className: "border-critical/30 bg-critical/10 text-critical", Icon: XCircle },
  info: { className: "border-accent-text/30 bg-accent-text/10 text-accent-text", Icon: Clock },
  neutral: { className: "border-border-strong bg-surface-raised text-secondary", Icon: Circle },
  premium: { className: "border-premium/30 bg-premium/10 text-premium", Icon: FlaskConical },
};

export interface StatusBadgeProps {
  /** Backend code, e.g. "IN_REVIEW". The label comes from `codeLabel`. */
  code: string;
  /** Show the raw code beside the label. Hidden, it stays in the DOM for tests and `title`. */
  showCode?: boolean;
  /** Override the tone derived from the code. */
  tone?: StatusTone;
  /** Override the label, for facts `codeLabel` cannot express (e.g. "Not screened yet"). */
  label?: string;
  className?: string;
  "data-testid"?: string;
}

export function StatusBadge({
  code,
  showCode = false,
  tone,
  label,
  className,
  "data-testid": testId,
}: StatusBadgeProps) {
  const { locale } = useI18n();
  const text = label ?? codeLabel(code, locale);
  const { className: toneClass, Icon } = TONES[tone ?? TONE_BY_CODE[code.toUpperCase()] ?? "neutral"];
  return (
    <span
      data-testid={testId}
      title={code}
      className={cx(
        "inline-flex max-w-full items-center gap-1.5 rounded-sm border px-2 py-0.5 text-xs font-medium",
        toneClass,
        className
      )}
    >
      <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      <span className="min-w-0">{text}</span>
      {text === code ? null : (
        <>
          {" "}
          <span
            data-code={code}
            aria-hidden={showCode ? undefined : true}
            className={showCode ? "font-mono" : "sr-only"}
          >
            {code}
          </span>
        </>
      )}
    </span>
  );
}
