"use client";

import { CheckCircle2, Circle, CircleDot, ShieldAlert } from "lucide-react";
import { pipelineSteps, type StepState } from "@/components/tender/lifecycle";
import { cx, Panel } from "@/components/ui";
import { useI18n } from "@/lib/i18n";
import type { BidReadinessResponse, Locale } from "@/lib/types";

const STATES: Record<StepState, { Icon: typeof Circle; className: string } & Record<Locale, string>> = {
  done: { Icon: CheckCircle2, className: "text-success", en: "Done", fr: "Terminé" },
  active: { Icon: CircleDot, className: "text-accent-text", en: "In progress", fr: "En cours" },
  attention: { Icon: ShieldAlert, className: "text-caution", en: "Needs attention", fr: "À traiter" },
  todo: { Icon: Circle, className: "text-muted", en: "Not started", fr: "Non commencé" },
};

export function PipelineStepper({ readiness }: { readiness: BidReadinessResponse }) {
  const { locale } = useI18n();

  return (
    <Panel title={locale === "fr" ? "Avancement" : "Progress"} data-testid="pipeline-stepper">
      <ol className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {pipelineSteps(readiness, locale).map((step) => {
          const state = STATES[step.state];
          return (
            <li key={step.key} data-state={step.state} className="flex min-w-0 items-start gap-3">
              <state.Icon className={cx("mt-0.5 h-4 w-4 shrink-0", state.className)} aria-hidden="true" />
              <div className="min-w-0">
                <p className="text-sm font-semibold text-foreground">{step.key}</p>
                <p className={cx("text-xs font-medium", state.className)}>{state[locale]}</p>
                <p className="mt-1 text-xs text-muted">{step.detail}</p>
              </div>
            </li>
          );
        })}
      </ol>
    </Panel>
  );
}
