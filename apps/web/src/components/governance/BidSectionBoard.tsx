"use client";

import { useCallback, useEffect, useState } from "react";
import { CheckCircle2, RefreshCw } from "lucide-react";
import { Button, EmptyState, Field, Input, Panel, Skeleton, StatusBadge } from "@/components/ui";
import { BffHttpError, listBidSections, transitionBidSection, uploadTenderDocument } from "@/lib/bffClient";
import { useI18n } from "@/lib/i18n";
import { codeLabel, roleDeniedMessage } from "@/lib/labels";
import type { BidSectionItem, DemoActor, DocumentUploadResult } from "@/lib/types";

interface BidSectionBoardProps {
  tenderId: string;
  actor?: DemoActor;
  refreshKey: number;
  onDataChanged: () => void;
}

const ROLE_QUEUE_MAP: Record<string, string[]> = {
  TECHNICAL_BID_LEAD: ["TECHNICAL_OFFER", "SUPPLIER_SELECTION"],
  COMMERCIAL_LEAD: ["FINANCIAL_OFFER"],
  AUTHORIZED_SIGNATORY: ["ADMINISTRATIVE_FILE"],
};

export function BidSectionBoard({
  tenderId,
  actor,
  refreshKey,
  onDataChanged,
}: BidSectionBoardProps) {
  const { locale, t } = useI18n();
  const [sections, setSections] = useState<BidSectionItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [actionToast, setActionToast] = useState<string | null>(null);
  const [rationales, setRationales] = useState<Record<string, string>>({});
  const [confirmKey, setConfirmKey] = useState<string | null>(null);
  const [sectionError, setSectionError] = useState<{ id: string; text: string } | null>(null);
  // Evidence chosen for the missing-items confirm, per section. The server checks each file's hash.
  const [evidence, setEvidence] = useState<Record<string, DocumentUploadResult[]>>({});
  const [uploadingId, setUploadingId] = useState<string | null>(null);

  const loadSections = useCallback(async () => {
    setLoading(true);
    setErrorBanner(null);
    try {
      const res = await listBidSections(tenderId);
      setSections(res.sections);
    } catch (err) {
      setErrorBanner(err instanceof BffHttpError ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [tenderId]);

  useEffect(() => {
    void loadSections();
  }, [loadSections, refreshKey]);

  async function handleTransition(
    sec: BidSectionItem,
    targetStatus: "IN_REVIEW" | "APPROVED",
    clearMissingItems: boolean,
    evidenceIds: string[] = []
  ) {
    setBusyId(sec.id);
    setErrorBanner(null);
    setSectionError(null);
    setConfirmKey(null);
    setActionToast(null);
    const customRationale = rationales[sec.id]?.trim();
    const actorLabel = actor ? `${actor.name} (${actor.title})` : "Human reviewer";
    const rationale =
      customRationale ||
      (targetStatus === "IN_REVIEW"
        ? `${actorLabel} submitted ${sec.section_key} for governance review.`
        : `${actorLabel} verified and approved ${sec.section_key}.`);

    try {
      await transitionBidSection(tenderId, sec.id, {
        target_status: targetStatus,
        expected_version: sec.version,
        rationale,
        clear_missing_items: clearMissingItems,
        ...(clearMissingItems ? { evidence_document_ids: evidenceIds } : {}),
      });
      setEvidence((prev) => ({ ...prev, [sec.id]: [] }));
      setActionToast(
        targetStatus === "APPROVED"
          ? `${locale === "fr" ? "Approuvé" : "Approved"}: ${codeLabel(sec.section_key, locale)} · ${actor?.name ?? "Reviewer"}`
          : `${locale === "fr" ? "Soumis pour revue" : "Submitted for review"}: ${codeLabel(sec.section_key, locale)} · ${actor?.name ?? "Reviewer"}`
      );
      await loadSections();
      onDataChanged();
    } catch (err) {
      const detail = err instanceof BffHttpError ? err.detail : null;
      const denied = roleDeniedMessage(detail, locale);
      if (denied) {
        setSectionError({ id: sec.id, text: denied });
      } else if ((detail as { code?: string } | null)?.code === "OPTIMISTIC_LOCK_CONFLICT") {
        setSectionError({
          id: sec.id,
          text:
            locale === "fr"
              ? "Quelqu'un d'autre a modifié cette section — actualisez et réessayez."
              : "Someone else changed this section — refresh and try again.",
        });
        await loadSections();
      } else {
        setErrorBanner(err instanceof BffHttpError ? err.message : String(err));
      }
    } finally {
      setBusyId(null);
    }
  }

  async function handleEvidenceFile(sec: BidSectionItem, file: File) {
    setUploadingId(sec.id);
    setSectionError(null);
    try {
      const uploaded = await uploadTenderDocument(tenderId, file);
      setEvidence((prev) => {
        const current = prev[sec.id] ?? [];
        if (current.some((d) => d.document_id === uploaded.document_id)) return prev;
        return { ...prev, [sec.id]: [...current, uploaded] };
      });
    } catch (err) {
      setSectionError({
        id: sec.id,
        text:
          err instanceof BffHttpError
            ? err.message
            : locale === "fr"
              ? "Le téléversement a échoué."
              : "The upload failed.",
      });
    } finally {
      setUploadingId(null);
    }
  }

  const actorQueue = actor ? ROLE_QUEUE_MAP[actor.role] ?? [] : [];

  return (
    <div className="space-y-4" data-testid="bid-section-board">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-border pb-3">
        <div>
          <h2 className="text-base font-semibold text-foreground">{t("governance.title")}</h2>
          <p className="mt-1 text-sm text-secondary">
            {locale === "fr"
              ? "Chaque section nécessite une validation humaine avant l'export du dossier."
              : "Each section requires human approval before the bid can be exported."}
          </p>
        </div>
        <Button
          size="sm"
          loading={loading}
          onClick={() => void loadSections()}
        >
          <RefreshCw className="h-4 w-4 motion-safe:animate-none" aria-hidden="true" />
          {t("common.refresh")}
        </Button>
      </div>

      {actor ? (
        <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-secondary">
          <div>
            <span className="text-muted">
              {locale === "fr" ? "Identité active : " : "Signing off as: "}
            </span>
            <strong className="font-medium text-foreground">{actor.name}</strong>
            <span> · {codeLabel(actor.role, locale)}</span>
          </div>
          {actorQueue.length > 0 ? (
            <span className="text-xs text-accent-text">
              {locale === "fr" ? "Votre file : " : "Your queue: "}
              {actorQueue.map((key) => codeLabel(key, locale)).join(" · ")}
            </span>
          ) : null}
        </div>
      ) : null}

      {actionToast ? (
        <div
          role="status"
          className="flex items-center justify-between gap-2 rounded-lg border border-success/30 bg-success/10 px-4 py-3 text-sm text-success"
        >
          <span className="inline-flex items-center gap-2 font-medium">
            <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
            {actionToast}
          </span>
          <Button variant="ghost" size="sm" onClick={() => setActionToast(null)}>
            {locale === "fr" ? "Fermer" : "Dismiss"}
          </Button>
        </div>
      ) : null}

      {errorBanner ? (
        <div data-testid="section-board-error">
          <EmptyState
            tone="error"
            title={locale === "fr" ? "Impossible de charger les sections" : "Could not load sign-off sections"}
            description={errorBanner}
            action={<Button onClick={() => void loadSections()}>{locale === "fr" ? "Réessayer" : "Retry"}</Button>}
          />
        </div>
      ) : null}

      {loading && sections.length === 0 ? (
        <Panel>
          <Skeleton lines={4} />
        </Panel>
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {sections.map((sec) => {
            const isBusy = busyId === sec.id;
            const canSubmitReview = sec.status === "DRAFT";
            const canApprove =
              sec.status === "IN_REVIEW" || sec.status === "NEEDS_REAPPROVAL";
            const isInQueue = actorQueue.includes(sec.section_key);
            const versionKey = `${sec.id}:${sec.version}`;
            const isConfirming = canApprove && confirmKey === versionKey;

            return (
              <Panel
                key={sec.id}
                data-testid={`bid-section-${sec.section_key}`}
                title={
                  <span className="flex flex-wrap items-center gap-2">
                    <span>{codeLabel(sec.section_key, locale)}</span>
                    {isInQueue ? (
                      <span className="text-xs font-medium text-accent-text">
                        · {locale === "fr" ? "Votre file" : "Your queue"}
                      </span>
                    ) : null}
                  </span>
                }
                actions={
                  <div className="flex items-center gap-2">
                    <span className="text-xs tabular-nums text-muted">v{sec.version}</span>
                    <StatusBadge code={sec.status} />
                  </div>
                }
              >
                <div className="space-y-4">
                  <div className="text-sm text-secondary">
                    {locale === "fr" ? "Réviseur : " : "Reviewer: "}
                    <strong className="font-medium text-foreground">
                      {sec.assigned_reviewer_name ??
                        (locale === "fr" ? "Non assigné" : "Unassigned")}
                    </strong>
                  </div>

                  <div>
                    <p className="text-xs font-medium text-muted">
                      {locale === "fr"
                        ? `Éléments en suspens (${sec.missing_items_json.length})`
                        : `Checklist (${sec.missing_items_json.length} missing)`}
                    </p>
                    {sec.missing_items_json.length === 0 ? (
                      <p className="mt-1 text-sm text-success">
                        {locale === "fr" ? "Aucun élément manquant" : "No missing items"}
                      </p>
                    ) : (
                      <ul className="mt-2 divide-y divide-border rounded-md border border-border">
                        {sec.missing_items_json.map((item, idx) => (
                          <li
                            key={`${item}-${idx}`}
                            className="px-3 py-2 text-sm text-caution"
                          >
                            {item}
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>

                  {(canSubmitReview || canApprove) && (
                    <div className="space-y-3 border-t border-border pt-4">
                      <Field
                        label={locale === "fr" ? "Note de revue" : "Review note"}
                        id={`rationale-${sec.id}`}
                      >
                        <Input
                          value={rationales[sec.id] ?? ""}
                          onChange={(e) =>
                            setRationales((prev) => ({
                              ...prev,
                              [sec.id]: e.target.value,
                            }))
                          }
                          placeholder={t("governance.rationalePlaceholder")}
                        />
                      </Field>
                      <div className="flex flex-wrap gap-2">
                        {canSubmitReview ? (
                          <Button
                            variant="secondary"
                            loading={isBusy}
                            data-testid={`submit-review-${sec.section_key}`}
                            onClick={() => void handleTransition(sec, "IN_REVIEW", false)}
                          >
                            {locale === "fr" ? "Soumettre pour revue" : "Submit for review"}
                          </Button>
                        ) : null}
                        {canApprove ? (
                          <Button
                            variant={isInQueue ? "primary" : "secondary"}
                            loading={isBusy}
                            data-testid={`approve-section-${sec.section_key}`}
                            onClick={() => {
                              if (sec.missing_items_json.length > 0) setConfirmKey(versionKey);
                              else void handleTransition(sec, "APPROVED", false);
                            }}
                          >
                            {locale === "fr" ? "Approuver la section" : "Approve section"}
                          </Button>
                        ) : null}
                      </div>

                      {isConfirming ? (
                        <div
                          role="group"
                          data-testid={`confirm-panel-${sec.section_key}`}
                          className="space-y-3 rounded-lg border border-caution/30 bg-caution/10 p-4 text-sm text-caution"
                        >
                          <p className="font-semibold">
                            {locale === "fr"
                              ? "Points en suspens consignés au journal d'audit à l'approbation :"
                              : "Outstanding items, recorded in the audit log on approval:"}
                          </p>
                          <ul className="list-disc space-y-1 pl-5">
                            {sec.missing_items_json.map((item, idx) => (
                              <li key={`${item}-${idx}`}>{item}</li>
                            ))}
                          </ul>
                          <div className="space-y-2 rounded-md border border-caution/30 bg-background/60 p-3 text-foreground">
                            <p className="text-sm">
                              {locale === "fr"
                                ? "Une approbation avec des éléments en suspens exige une preuve : téléversez le document qui justifie ces éléments. Son contenu est haché et vérifié avant l'approbation."
                                : "Approving with outstanding items requires evidence: upload the document that proves them. Its content is hashed and checked before approval."}
                            </p>
                            <label className="inline-flex cursor-pointer items-center gap-2 text-sm font-medium text-accent-text">
                              <span>{locale === "fr" ? "Téléverser une preuve" : "Upload evidence"}</span>
                              <input
                                type="file"
                                accept=".pdf,.docx,.txt,.png,.jpg,.jpeg"
                                disabled={uploadingId === sec.id || isBusy}
                                data-testid={`evidence-file-${sec.section_key}`}
                                className="text-sm"
                                onChange={(e) => {
                                  const file = e.target.files?.[0];
                                  e.target.value = "";
                                  if (file) void handleEvidenceFile(sec, file);
                                }}
                              />
                            </label>
                            {uploadingId === sec.id ? (
                              <p className="text-xs text-muted">
                                {locale === "fr" ? "Téléversement…" : "Uploading…"}
                              </p>
                            ) : null}
                            {(evidence[sec.id] ?? []).length === 0 ? (
                              <p className="text-xs text-muted" data-testid={`evidence-none-${sec.section_key}`}>
                                {locale === "fr" ? "Aucune preuve choisie." : "No evidence chosen yet."}
                              </p>
                            ) : (
                              <ul
                                className="divide-y divide-border rounded-md border border-border"
                                data-testid={`evidence-list-${sec.section_key}`}
                              >
                                {(evidence[sec.id] ?? []).map((doc) => (
                                  <li
                                    key={doc.document_id}
                                    className="flex items-center justify-between gap-2 px-3 py-2 text-xs"
                                  >
                                    <span className="truncate">{doc.filename}</span>
                                    <span className="shrink-0 font-mono text-muted">{doc.sha256.slice(0, 12)}</span>
                                  </li>
                                ))}
                              </ul>
                            )}
                          </div>
                          <div className="flex flex-wrap gap-2">
                            <Button
                              variant="primary"
                              loading={isBusy}
                              disabled={(evidence[sec.id] ?? []).length === 0 || uploadingId === sec.id}
                              data-testid={`confirm-approve-${sec.section_key}`}
                              onClick={() =>
                                void handleTransition(
                                  sec,
                                  "APPROVED",
                                  true,
                                  (evidence[sec.id] ?? []).map((d) => d.document_id)
                                )
                              }
                            >
                              {locale === "fr"
                                ? "Confirmer l'approbation"
                                : "I confirm these are resolved"}
                            </Button>
                            <Button
                              variant="secondary"
                              onClick={() => setConfirmKey(null)}
                            >
                              {t("common.cancel")}
                            </Button>
                          </div>
                        </div>
                      ) : null}
                    </div>
                  )}

                  {sectionError?.id === sec.id ? (
                    <p
                      role="alert"
                      data-testid="section-transition-error"
                      className="rounded-md border border-critical/30 bg-critical/10 p-3 text-sm text-critical"
                    >
                      {sectionError.text}
                    </p>
                  ) : null}
                </div>
              </Panel>
            );
          })}
        </div>
      )}
    </div>
  );
}
