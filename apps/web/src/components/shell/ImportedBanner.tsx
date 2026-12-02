"use client";

import { useEffect, useState } from "react";
import { ArrowRight, X } from "lucide-react";
import { getBidReadiness } from "@/lib/bffClient";
import { useI18n } from "@/lib/i18n";
import { nextStep, type WorkspaceTab } from "@/lib/navigation";

const STEPS = {
  sourcing: { view: "sourcing", en: "add suppliers", fr: "ajouter des fournisseurs" },
  governance: { view: "governance", en: "approve bid sections", fr: "approuver les sections" },
  export: { view: "governance", en: "export the bid", fr: "exporter le dossier" },
  workspace: { view: "workspace", en: "review the tender", fr: "examiner le dossier" },
} as const;

export function ImportedBanner({
  tenderId,
  externalRef,
  title,
  activeView,
  refreshKey,
  onNavigate,
  onDismiss,
}: {
  tenderId: string;
  externalRef: string;
  title: string;
  activeView: WorkspaceTab;
  refreshKey: number;
  onNavigate: (view: WorkspaceTab) => void;
  onDismiss: () => void;
}) {
  const { locale } = useI18n();
  const fr = locale === "fr";
  const [step, setStep] = useState<keyof typeof STEPS | null>(null);

  useEffect(() => {
    let mounted = true;
    void getBidReadiness(tenderId)
      .then((res) => {
        if (mounted) setStep(nextStep(res));
      })
      .catch(() => {
        // The workspace shows the readiness error itself.
        if (mounted) setStep("workspace");
      });
    return () => {
      mounted = false;
    };
  }, [tenderId, refreshKey]);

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
      <div className="flex items-center gap-2">
        {step && STEPS[step].view !== activeView ? (
          <button
            type="button"
            data-testid="next-step-btn"
            onClick={() => onNavigate(STEPS[step].view)}
            className="btn-cta inline-flex items-center gap-1.5 px-3.5 py-2 text-xs"
          >
            {fr ? "Étape suivante : " : "Next step: "}
            {STEPS[step][locale]}
            <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        ) : null}
        <button
          type="button"
          onClick={onDismiss}
          aria-label={fr ? "Fermer" : "Dismiss"}
          className="rounded-md p-1.5 text-muted hover:text-foreground"
        >
          <X className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}
