"use client";

import { CheckCircle2, CircleDot, Clock3, ShieldAlert } from "lucide-react";
import { useI18n } from "@/lib/i18n";
import { codeLabel } from "@/lib/labels";

interface PipelineStepperProps {
  currentVersionNumber: number;
  status: string;
  recommendation?: string;
}

export function PipelineStepper({
  currentVersionNumber,
  status,
  recommendation,
}: PipelineStepperProps) {
  const { locale } = useI18n();
  const normalizedStatus = status.toUpperCase();
  const isReadyForExport = normalizedStatus === "APPROVED";
  const needsReapproval = normalizedStatus === "NEEDS_REAPPROVAL";

  const steps = [
    {
      key: "INGEST",
      label: "INGEST",
      detail:
        currentVersionNumber >= 2
          ? locale === "fr"
            ? `v${currentVersionNumber} COR1 ingéré`
            : `v${currentVersionNumber} COR1 ingested`
          : locale === "fr"
            ? "v1 DCE indexé"
            : "v1 Tender indexed",
      state: "done" as const,
    },
    {
      key: "RETRIEVE",
      label: "RETRIEVE",
      detail:
        locale === "fr"
          ? "Clauses & preuves vérifiées"
          : "Clauses & evidence grounded",
      state: "done" as const,
    },
    {
      key: "ACT",
      label: "ACT",
      detail: needsReapproval
        ? locale === "fr"
          ? "Ré-approbation requise"
          : "Re-approval required"
        : isReadyForExport
          ? locale === "fr"
            ? "Sections approuvées"
            : "Sections approved"
          : locale === "fr"
            ? "Revue humaine en cours"
            : "Human review active",
      state: isReadyForExport
        ? ("done" as const)
        : needsReapproval
          ? ("attention" as const)
          : ("active" as const),
    },
    {
      key: "AUDIT",
      label: "AUDIT",
      detail: isReadyForExport
        ? locale === "fr"
          ? "Prêt pour export SHA-256"
          : "SHA-256 export ready"
        : locale === "fr"
          ? "Chaîne immuable active"
          : "Immutable chain active",
      state: isReadyForExport ? ("done" as const) : ("active" as const),
    },
  ];

  return (
    <section
      aria-label="CYRKIL Pipeline Progress"
      className="glass-panel rounded-xl p-4"
    >
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="font-mono text-[11px] font-semibold tracking-wider text-muted uppercase">
            Pipeline
          </span>
          <span className="rounded-md border border-border bg-surface-raised px-2 py-0.5 font-mono text-[11px] text-secondary">
            v{currentVersionNumber}
          </span>
          <span
            title={status}
            className={`rounded-md border px-2 py-0.5 text-[11px] font-semibold ${
              needsReapproval
                ? "border-caution/30 bg-caution/10 text-caution"
                : isReadyForExport
                  ? "border-success/30 bg-success/10 text-success"
                  : "border-primary/30 bg-primary/10 text-primary"
            }`}
          >
            {codeLabel(status, locale)}
          </span>
        </div>

        {recommendation ? (
          <span className="font-mono text-xs text-secondary">
            {locale === "fr" ? "Statut décision : " : "Decision: "}
            <strong className="text-foreground" title={recommendation}>
              {codeLabel(recommendation, locale)}
            </strong>
          </span>
        ) : null}
      </div>

      <div className="grid grid-cols-1 divide-y divide-border rounded-lg border border-border bg-surface-raised/50 sm:grid-cols-2 lg:grid-cols-4 lg:divide-x lg:divide-y-0">
        {steps.map((step, index) => {
          const isDone = step.state === "done";
          const isAttention = step.state === "attention";

          return (
            <div key={step.key} className="flex items-start gap-2.5 p-3">
              <div className="mt-0.5 shrink-0">
                {isDone ? (
                  <CheckCircle2 className="h-4 w-4 text-success" aria-hidden="true" />
                ) : isAttention ? (
                  <ShieldAlert className="h-4 w-4 text-caution" aria-hidden="true" />
                ) : index === 2 ? (
                  <Clock3 className="h-4 w-4 text-primary" aria-hidden="true" />
                ) : (
                  <CircleDot className="h-4 w-4 text-primary" aria-hidden="true" />
                )}
              </div>
              <div className="min-w-0">
                <div className="font-mono text-[11px] font-semibold tracking-wider text-foreground">
                  {index + 1}. {step.label}
                </div>
                <div className="mt-0.5 text-xs text-muted">{step.detail}</div>
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}
