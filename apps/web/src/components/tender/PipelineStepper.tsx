"use client";

import { CheckCircle2, CircleDot, Clock3, ShieldAlert } from "lucide-react";
import { useI18n } from "@/lib/i18n";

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
  const isReadyForExport =
    normalizedStatus === "READY_FOR_EXPORT" || normalizedStatus === "SUBMITTED";
  const needsReapproval = normalizedStatus === "REQUIRES_REAPPROVAL";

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
      className="glass-panel rounded-2xl p-4 sm:p-5"
    >
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="font-mono text-xs font-semibold tracking-wider text-highlight uppercase">
            CYRKIL Pipeline
          </span>
          <span className="rounded-full border border-border bg-surface-raised px-2 py-0.5 font-mono text-[11px] text-secondary">
            v{currentVersionNumber}
          </span>
          <span
            className={`rounded-full border px-2.5 py-0.5 font-mono text-[11px] font-semibold uppercase ${
              needsReapproval
                ? "border-caution/40 bg-caution/10 text-caution"
                : isReadyForExport
                  ? "border-success/40 bg-success/10 text-success"
                  : "border-primary/40 bg-primary/10 text-highlight"
            }`}
          >
            {status}
          </span>
        </div>

        {recommendation ? (
          <span className="font-mono text-xs text-secondary">
            {locale === "fr" ? "Statut décision : " : "Decision: "}
            <strong className="text-foreground">{recommendation}</strong>
          </span>
        ) : null}
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {steps.map((step, index) => {
          const isDone = step.state === "done";
          const isAttention = step.state === "attention";

          return (
            <div
              key={step.key}
              className={`relative flex items-start gap-3 rounded-xl border p-3 ${
                isDone
                  ? "border-success/35 bg-success/5"
                  : isAttention
                    ? "border-caution/45 bg-caution/10"
                    : "border-highlight/35 bg-highlight/5"
              }`}
            >
              <div className="mt-0.5 shrink-0">
                {isDone ? (
                  <CheckCircle2 className="h-4 w-4 text-success" aria-hidden="true" />
                ) : isAttention ? (
                  <ShieldAlert className="h-4 w-4 text-caution" aria-hidden="true" />
                ) : index === 2 ? (
                  <Clock3 className="h-4 w-4 text-highlight" aria-hidden="true" />
                ) : (
                  <CircleDot className="h-4 w-4 text-highlight" aria-hidden="true" />
                )}
              </div>
              <div className="min-w-0">
                <div className="font-mono text-xs font-bold tracking-wider text-foreground">
                  {index + 1}. {step.label}
                </div>
                <div className="mt-0.5 text-xs text-secondary">{step.detail}</div>
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}
