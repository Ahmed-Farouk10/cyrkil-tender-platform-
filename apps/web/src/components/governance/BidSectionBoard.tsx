"use client";

import { useCallback, useEffect, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  ClipboardCheck,
  RefreshCw,
  Send,
  UserCheck,
} from "lucide-react";
import { BffHttpError, listBidSections, transitionBidSection } from "@/lib/bffClient";
import { useI18n } from "@/lib/i18n";
import { codeLabel, roleDeniedMessage } from "@/lib/labels";
import type { BidSectionItem, DemoActor } from "@/lib/types";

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

function sectionStatusStyle(status: string): string {
  switch (status) {
    case "APPROVED":
      return "border-success/30 bg-success/10 text-success";
    case "IN_REVIEW":
      return "border-primary/30 bg-primary/10 text-primary";
    case "NEEDS_REAPPROVAL":
      return "border-caution/30 bg-caution/10 text-caution";
    case "BLOCKED":
      return "border-critical/30 bg-critical/10 text-critical";
    default:
      return "border-border bg-surface-raised text-secondary";
  }
}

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

  const loadSections = useCallback(async () => {
    setLoading(true);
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
    clearMissingItems: boolean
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
      });
      setActionToast(
        targetStatus === "APPROVED"
          ? `${locale === "fr" ? "Approuvé" : "Signed off"}: ${codeLabel(sec.section_key, locale)} · ${actor?.name ?? "Reviewer"}`
          : `${locale === "fr" ? "Soumis en revue" : "Submitted for review"}: ${codeLabel(sec.section_key, locale)} · ${actor?.name ?? "Reviewer"}`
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
              ? "Quelqu'un d'autre a modifié cette section — rechargez."
              : "Someone else changed this section — reload.",
        });
        await loadSections();
      } else {
        setErrorBanner(err instanceof BffHttpError ? err.message : String(err));
      }
    } finally {
      setBusyId(null);
    }
  }

  const actorFirstName =
    actor?.name.split(" ")[0] ?? (locale === "fr" ? "Réviseur" : "Reviewer");
  const actorQueue = actor ? ROLE_QUEUE_MAP[actor.role] ?? [] : [];

  return (
    <section
      className="glass-panel rounded-xl p-6"
      data-testid="bid-section-board"
    >
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-border pb-4">
        <div className="flex items-center gap-2.5">
          <ClipboardCheck className="h-4 w-4 text-primary" />
          <div>
            <h2 className="text-base font-semibold tracking-tight text-foreground sm:text-lg">
              {t("governance.title")}
            </h2>
            <p className="text-xs text-muted">
              {locale === "fr"
                ? "Machine à états à verrouillage optimiste · Validation humaine requise"
                : "Optimistic-locked section state machine · Human sign-off required"}
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => void loadSections()}
          disabled={loading}
          className="btn-secondary inline-flex items-center gap-1.5 px-3 py-1.5 text-xs"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
          {t("common.refresh")}
        </button>
      </div>

      {actor ? (
        <div className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-surface-raised/60 px-3.5 py-2.5 text-xs">
          <div className="flex items-center gap-2">
            <UserCheck className="h-3.5 w-3.5 text-primary" />
            <span className="text-muted">
              {locale === "fr"
                ? "Identité de validation active :"
                : "Active Sign-Off Identity:"}
            </span>
            <strong className="text-foreground">{actor.name}</strong>
            <span className="text-secondary">· {actor.title}</span>
          </div>
          {actorQueue.length > 0 ? (
            <span className="font-mono text-[11px] text-primary">
              {locale === "fr" ? "File : " : "Queue: "}
              {actorQueue.map((key) => codeLabel(key, locale)).join(" · ")}
            </span>
          ) : null}
        </div>
      ) : null}

      {actionToast ? (
        <div className="mt-3 flex items-center justify-between gap-2 rounded-lg border border-success/30 bg-success/10 px-3.5 py-2 text-xs text-success">
          <span className="inline-flex items-center gap-1.5 font-medium">
            <CheckCircle2 className="h-3.5 w-3.5" />
            {actionToast}
          </span>
          <button
            type="button"
            onClick={() => setActionToast(null)}
            className="font-mono text-[11px] underline"
          >
            {locale === "fr" ? "Fermer" : "Dismiss"}
          </button>
        </div>
      ) : null}

      {errorBanner && (
        <div
          role="alert"
          data-testid="section-board-error"
          className="mt-4 flex items-start justify-between gap-3 rounded-lg border border-critical/35 bg-critical/10 p-3 text-xs text-critical"
        >
          <div className="flex items-start gap-2">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-critical" />
            <span>{errorBanner}</span>
          </div>
          <button
            type="button"
            onClick={() => setErrorBanner(null)}
            className="font-mono text-[11px] text-critical underline"
          >
            {locale === "fr" ? "Fermer" : "Dismiss"}
          </button>
        </div>
      )}

      {loading && sections.length === 0 ? (
        <div className="py-8 text-center text-sm text-muted">
          {t("common.loading")}
        </div>
      ) : (
        <div className="mt-5 grid gap-4 md:grid-cols-2">
          {sections.map((sec) => {
            const isBusy = busyId === sec.id;
            const canSubmitReview = sec.status === "DRAFT";
            const canApprove =
              sec.status === "IN_REVIEW" || sec.status === "NEEDS_REAPPROVAL";
            const isInQueue = actorQueue.includes(sec.section_key);
            // Keyed by version so a reloaded (changed) checklist has to be confirmed again.
            const versionKey = `${sec.id}:${sec.version}`;
            const isConfirming = canApprove && confirmKey === versionKey;

            return (
              <article
                key={sec.id}
                data-testid={`bid-section-${sec.section_key}`}
                className="flex flex-col justify-between rounded-lg border border-border bg-surface-raised/40 p-4"
              >
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <h3 className="text-sm font-semibold text-foreground" title={sec.section_key}>
                        {codeLabel(sec.section_key, locale)}
                      </h3>
                      {isInQueue ? (
                        <span className="rounded-md border border-primary/30 bg-primary/10 px-1.5 py-0.5 font-mono text-[10px] font-medium text-primary">
                          {locale === "fr" ? "Votre file" : "Your Queue"}
                        </span>
                      ) : null}
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="rounded bg-surface px-2 py-0.5 font-mono text-[11px] tabular-nums text-muted">
                        v{sec.version}
                      </span>
                      <span className="text-xs text-secondary">
                        {codeLabel(sec.status, locale)}
                      </span>
                      <span
                        className={`rounded-md border px-2 py-0.5 font-mono text-[10px] font-semibold ${sectionStatusStyle(sec.status)}`}
                      >
                        {sec.status}
                      </span>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 text-xs text-secondary">
                    <UserCheck className="h-3.5 w-3.5 text-primary" />
                    <span>
                      {locale === "fr" ? "Réviseur :" : "Reviewer:"}{" "}
                      <strong className="text-foreground">
                        {sec.assigned_reviewer_name ??
                          (locale === "fr" ? "Non assigné" : "Unassigned")}
                      </strong>
                    </span>
                  </div>

                  <div>
                    <p className="text-[11px] font-medium uppercase tracking-wider text-muted">
                      {locale === "fr"
                        ? `Liste de contrôle / Éléments manquants (${sec.missing_items_json.length})`
                        : `Checklist / Missing Items (${sec.missing_items_json.length})`}
                    </p>
                    {sec.missing_items_json.length === 0 ? (
                      <p className="mt-1 flex items-center gap-1.5 text-xs text-success">
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        {locale === "fr" ? "Aucun élément manquant" : "No missing items"}
                      </p>
                    ) : (
                      <ul className="mt-1.5 space-y-1 text-xs text-caution">
                        {sec.missing_items_json.map((item, idx) => (
                          <li
                            key={`${item}-${idx}`}
                            className="rounded border border-caution/30 bg-caution/10 px-2.5 py-1 font-mono text-[11px]"
                          >
                            {item}
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                </div>

                {(canSubmitReview || canApprove) && (
                  <div className="mt-4 space-y-2 border-t border-border pt-3">
                    <input
                      type="text"
                      value={rationales[sec.id] ?? ""}
                      onChange={(e) =>
                        setRationales((prev) => ({
                          ...prev,
                          [sec.id]: e.target.value,
                        }))
                      }
                      placeholder={t("governance.rationalePlaceholder")}
                      className="w-full rounded-lg border border-border bg-surface px-3 py-1.5 text-xs text-foreground placeholder:text-muted focus:border-primary focus:outline-none"
                    />
                    <div className="flex flex-wrap gap-2">
                      {canSubmitReview && (
                        <button
                          type="button"
                          disabled={isBusy}
                          data-testid={`submit-review-${sec.section_key}`}
                          onClick={() =>
                            void handleTransition(sec, "IN_REVIEW", false)
                          }
                          className="inline-flex items-center gap-1.5 rounded-lg border border-primary/35 bg-primary/10 px-3.5 py-1.5 text-xs font-medium text-primary transition-colors hover:bg-primary/20 disabled:opacity-50"
                        >
                          <Send className="h-3.5 w-3.5" />
                          {locale === "fr" ? "Soumettre pour revue" : "Submit for Review"}
                        </button>
                      )}
                      {canApprove && (
                        <button
                          type="button"
                          disabled={isBusy}
                          data-testid={`approve-section-${sec.section_key}`}
                          onClick={() => {
                            if (sec.missing_items_json.length > 0) setConfirmKey(versionKey);
                            else void handleTransition(sec, "APPROVED", false);
                          }}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-success/35 bg-success/10 px-3.5 py-1.5 text-xs font-medium text-success transition-colors hover:bg-success/20 disabled:opacity-50"
                        >
                          <CheckCircle2 className="h-3.5 w-3.5" />
                          {locale === "fr"
                            ? `Approuver en tant que ${actorFirstName}`
                            : `Approve as ${actorFirstName}`}
                        </button>
                      )}
                    </div>
                    {isConfirming && (
                      <div
                        role="group"
                        data-testid={`confirm-panel-${sec.section_key}`}
                        className="rounded-lg border border-caution/35 bg-caution/10 p-3 text-xs text-caution"
                      >
                        <p className="font-semibold">
                          {locale === "fr"
                            ? "Points en suspens, consignés au journal d'audit à l'approbation :"
                            : "Outstanding items, recorded in the audit log on approval:"}
                        </p>
                        <ul className="mt-1.5 list-disc space-y-0.5 pl-4">
                          {sec.missing_items_json.map((item, idx) => (
                            <li key={`${item}-${idx}`}>{item}</li>
                          ))}
                        </ul>
                        <div className="mt-2.5 flex flex-wrap gap-2">
                          <button
                            type="button"
                            disabled={isBusy}
                            data-testid={`confirm-approve-${sec.section_key}`}
                            onClick={() => void handleTransition(sec, "APPROVED", true)}
                            className="rounded-lg border border-success/35 bg-success/10 px-3 py-1.5 font-medium text-success hover:bg-success/20 disabled:opacity-50"
                          >
                            {locale === "fr"
                              ? "Je confirme que ces points sont résolus"
                              : "I confirm these are resolved"}
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmKey(null)}
                            className="btn-secondary px-3 py-1.5"
                          >
                            {locale === "fr" ? "Annuler" : "Cancel"}
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                )}
                {sectionError?.id === sec.id && (
                  <p
                    role="alert"
                    data-testid="section-transition-error"
                    className="mt-3 rounded-lg border border-critical/35 bg-critical/10 p-2.5 text-xs text-critical"
                  >
                    {sectionError.text}
                  </p>
                )}
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}
