"use client";

import { useCallback, useEffect, useState } from "react";
import { ArrowRight, FileUp } from "lucide-react";
import { Button, Dialog, EmptyState, Panel, Skeleton, StatusBadge } from "@/components/ui";
import { BffHttpError, getTenderDiff, ingestAddendum } from "@/lib/bffClient";
import { CANONICAL_ADDENDUM_V2_PAYLOAD } from "@/lib/demoConfig";
import { useI18n } from "@/lib/i18n";
import { codeLabel } from "@/lib/labels";
import type { TenderDiffResponse } from "@/lib/types";

interface AddendumDiffPanelProps {
  tenderId: string;
  currentVersionNumber: number;
  refreshKey: number;
  userTimezone: string;
  onIngestSuccess: () => void;
}

/** What applying the corrigendum changes in core-api (modules/diff/service.py). */
const RESETS = {
  en: [
    "Sections already approved or in review must be approved again.",
    "Suppliers are checked again against the new requirements (motor class IE4).",
    "The deadline moves and the pending deadline reminders are replaced.",
    "The tender moves to version 2. There is no undo.",
  ],
  fr: [
    "Les sections approuvées ou en revue devront être approuvées à nouveau.",
    "Les fournisseurs sont recontrôlés selon les nouvelles exigences (moteur IE4).",
    "La date limite change et les rappels en attente sont remplacés.",
    "Le dossier passe en version 2. Aucun retour en arrière.",
  ],
};

function highlightIe4(text: string | null) {
  if (!text) return "—";
  const marker = "IEC 60034-30-1 IE4";
  const idx = text.indexOf(marker);
  if (idx === -1) return text;
  return (
    <>
      {text.slice(0, idx)}
      <mark className="rounded-sm bg-accent-text/10 px-1 font-semibold text-accent-text">{marker}</mark>
      {text.slice(idx + marker.length)}
    </>
  );
}

export function AddendumDiffPanel({
  tenderId,
  currentVersionNumber,
  refreshKey,
  userTimezone,
  onIngestSuccess,
}: AddendumDiffPanelProps) {
  const { locale, t } = useI18n();
  const fr = locale === "fr";
  const [diff, setDiff] = useState<TenderDiffResponse | null>(null);
  const [loadingDiff, setLoadingDiff] = useState(false);
  const [diffFailed, setDiffFailed] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [ingesting, setIngesting] = useState(false);
  const [ingestFailed, setIngestFailed] = useState(false);

  const loadDiff = useCallback(async () => {
    if (currentVersionNumber < 2) {
      setDiff(null);
      return;
    }
    setLoadingDiff(true);
    setDiffFailed(false);
    try {
      const res = await getTenderDiff(tenderId, 1, 2, userTimezone);
      setDiff(res.diff);
    } catch (err: unknown) {
      if (err instanceof BffHttpError && err.status === 404) setDiff(null);
      else setDiffFailed(true);
    } finally {
      setLoadingDiff(false);
    }
  }, [tenderId, currentVersionNumber, userTimezone]);

  useEffect(() => {
    void loadDiff();
  }, [loadDiff, refreshKey]);

  const handleIngestV2 = async () => {
    setIngesting(true);
    setIngestFailed(false);
    try {
      await ingestAddendum(tenderId, CANONICAL_ADDENDUM_V2_PAYLOAD);
      setConfirming(false);
      onIngestSuccess();
    } catch {
      setIngestFailed(true);
    } finally {
      setIngesting(false);
    }
  };

  const applied = currentVersionNumber >= 2;

  return (
    <Panel
      title={t("addenda.title")}
      actions={
        applied ? (
          <StatusBadge code="ADDENDUM_INGESTED" tone="success" />
        ) : (
          <Button
            data-testid="ingest-addendum-btn"
            onClick={() => {
              setIngestFailed(false);
              setConfirming(true);
            }}
          >
            <FileUp className="h-4 w-4" aria-hidden="true" />
            {t("addenda.ingestBtn")}
          </Button>
        )
      }
    >
      <Dialog
        open={confirming}
        onClose={() => setConfirming(false)}
        title={fr ? "Appliquer le rectificatif COR1 (v2) ?" : "Apply corrigendum COR1 (v2)?"}
        data-testid="addendum-confirm-dialog"
        footer={
          <>
            <Button onClick={() => setConfirming(false)}>{t("common.cancel")}</Button>
            <Button
              variant="primary"
              data-testid="confirm-ingest-addendum"
              loading={ingesting}
              onClick={() => void handleIngestV2()}
            >
              {fr ? "Appliquer et redemander les validations" : "Apply and reset sign-offs"}
            </Button>
          </>
        }
      >
        <ul className="list-disc space-y-2 pl-4 text-sm text-secondary">
          {RESETS[locale].map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
        {ingestFailed ? (
          <p role="alert" className="mt-4 text-sm font-medium text-critical">
            {fr
              ? "Le rectificatif n'a pas pu être appliqué. Réessayez."
              : "The corrigendum could not be applied. Try again."}
          </p>
        ) : null}
      </Dialog>

      {!applied ? (
        <p className="text-sm text-secondary">
          {fr
            ? "Version 1 en cours. Le rectificatif COR1 n'a pas encore été appliqué."
            : "Version 1 is current. Corrigendum COR1 has not been applied yet."}
        </p>
      ) : loadingDiff ? (
        <Skeleton lines={3} className="h-12 w-full" />
      ) : diffFailed ? (
        <EmptyState
          tone="error"
          title={fr ? "Impossible de charger les changements" : "Could not load what changed"}
          action={<Button onClick={() => void loadDiff()}>{fr ? "Réessayer" : "Retry"}</Button>}
        />
      ) : diff ? (
        <div className="divide-y divide-border [&>*]:py-4 [&>*:first-child]:pt-0 [&>*:last-child]:pb-0">
          {diff.deadline_delta.changed ? (
            <p className="flex flex-wrap items-center gap-2 text-sm tabular-nums">
              <span className="font-medium text-foreground">{fr ? "Date limite" : "Deadline"}</span>
              <span className="text-muted line-through">
                {diff.deadline_delta.from_closing_display ?? diff.deadline_delta.from_closing_at_utc}
              </span>
              <ArrowRight className="h-4 w-4 text-muted" aria-hidden="true" />
              <span className="font-semibold text-foreground">
                {diff.deadline_delta.to_closing_display ?? diff.deadline_delta.to_closing_at_utc}
              </span>
              {typeof diff.deadline_delta.delta_days === "number" ? (
                <span className="text-secondary">
                  +{diff.deadline_delta.delta_days} {fr ? "j" : "days"}
                </span>
              ) : null}
            </p>
          ) : null}

          <div>
            <h3 className="text-sm font-semibold text-foreground">{t("addenda.clauseDiffs")}</h3>
            <ul className="mt-2 divide-y divide-border">
              {diff.clause_diffs.map((clause) => (
                <li key={clause.clause_ref} className="py-3">
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <span className="font-mono font-semibold text-foreground">{clause.clause_ref}</span>
                    <StatusBadge code={clause.category} />
                    <StatusBadge code={clause.change_kind} tone={clause.change_kind === "UNCHANGED" ? "neutral" : "caution"} />
                  </div>
                  <div className="mt-2 grid grid-cols-1 gap-3 text-sm md:grid-cols-2">
                    <div className="min-w-0">
                      <p className="text-xs text-muted">{fr ? "Avant (v1)" : "Before (v1)"}</p>
                      <p className="mt-1 text-secondary [overflow-wrap:anywhere]">
                        {clause.from_requirement_text ?? "—"}
                      </p>
                    </div>
                    <div className="min-w-0">
                      <p className="text-xs text-muted">{fr ? "Après (v2)" : "After (v2)"}</p>
                      <p className="mt-1 text-foreground [overflow-wrap:anywhere]">
                        {highlightIe4(clause.to_requirement_text)}
                      </p>
                    </div>
                  </div>
                </li>
              ))}
            </ul>
          </div>

          <div>
            <h3 className="text-sm font-semibold text-foreground">{t("addenda.supplierDeltas")}</h3>
            <ul className="mt-2 divide-y divide-border">
              {diff.supplier_compliance_deltas.map((supplier) => (
                <li key={supplier.supplier_id} className="py-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-sm font-medium text-foreground [overflow-wrap:anywhere]">
                      {supplier.legal_name}
                    </span>
                    <span className="flex flex-wrap items-center gap-2">
                      {supplier.from_status ? <StatusBadge code={supplier.from_status} tone="neutral" /> : "—"}
                      <ArrowRight className="h-4 w-4 text-muted" aria-hidden="true" />
                      {supplier.to_status ? <StatusBadge code={supplier.to_status} /> : "—"}
                    </span>
                  </div>
                  {supplier.gap_reasons.length > 0 ? (
                    <ul className="mt-2 list-disc space-y-1 pl-4 text-xs text-critical">
                      {supplier.gap_reasons.map((reason) => (
                        <li key={reason}>{reason}</li>
                      ))}
                    </ul>
                  ) : null}
                </li>
              ))}
            </ul>
          </div>

          <div>
            <h3 className="text-sm font-semibold text-foreground">{t("addenda.reapproval")}</h3>
            {diff.needs_reapproval_sections.length === 0 ? (
              <p className="mt-2 text-sm text-muted">
                {fr ? "Aucune section à approuver à nouveau." : "No section needs approving again."}
              </p>
            ) : (
              <ul className="mt-2 divide-y divide-border">
                {diff.needs_reapproval_sections.map((section) => (
                  <li key={section.section_id} className="flex flex-wrap items-center justify-between gap-2 py-3">
                    <div className="min-w-0">
                      <p className="text-sm text-foreground">{codeLabel(section.section_key, locale)}</p>
                      <p className="text-xs text-muted">
                        {section.assigned_reviewer_name ?? (fr ? "Aucun relecteur désigné" : "No reviewer assigned")}
                      </p>
                    </div>
                    <StatusBadge code={section.status} />
                  </li>
                ))}
              </ul>
            )}
          </div>

          {diff.eforms_tags.length > 0 ? (
            <details className="text-xs text-muted">
              <summary className="min-h-11 cursor-pointer content-center sm:min-h-6">
                {fr ? "Détails techniques" : "Technical details"}
              </summary>
              <p className="mt-1">
                {fr ? "Champs eForms modifiés : " : "Changed eForms fields: "}
                <span className="font-mono">{diff.eforms_tags.join(", ")}</span>
              </p>
            </details>
          ) : null}
        </div>
      ) : null}
    </Panel>
  );
}
