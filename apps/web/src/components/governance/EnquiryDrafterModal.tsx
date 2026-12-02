"use client";

import { useEffect, useState, type FormEvent } from "react";
import { Bot, CheckCircle2, MessageSquarePlus, X } from "lucide-react";
import { BffHttpError, createEnquiry, searchTenders } from "@/lib/bffClient";
import { DEFAULT_CLAUSE_ID } from "@/lib/demoConfig";
import { useI18n } from "@/lib/i18n";
import { codeLabel } from "@/lib/labels";
import type { CreateEnquiryResponse, TenderSummaryItem } from "@/lib/types";

interface EnquiryDrafterModalProps {
  tenderId: string;
  activeTender?: TenderSummaryItem;
  onDataChanged: () => void;
}

export function EnquiryDrafterModal({
  tenderId,
  activeTender,
  onDataChanged,
}: EnquiryDrafterModalProps) {
  const { locale, t } = useI18n();
  const [open, setOpen] = useState(false);
  const [clauseId, setClauseId] = useState(DEFAULT_CLAUSE_ID);
  const [draftQuestion, setDraftQuestion] = useState(
    "Please confirm whether ATEX Zone 1 certification is mandatory for auxiliary control panels or exclusively for main pump motors."
  );
  const [submitting, setSubmitting] = useState(false);
  const [saved, setSaved] = useState<CreateEnquiryResponse | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setSaved(null);
    if (activeTender && !activeTender.is_simulated_seed) {
      setDraftQuestion(
        `Regarding ${activeTender.external_ref} (${activeTender.title}): please clarify mandatory technical conformity standards and delivery acceptance criteria.`
      );
      void searchTenders(activeTender.external_ref, 5)
        .then((res) => {
          const match = res.items.find((item) => item.id === tenderId) ?? res.items[0];
          const firstClause = match?.matching_clauses?.[0];
          if (firstClause?.id) {
            setClauseId(firstClause.id);
          }
        })
        .catch(() => {
          // Non-fatal
        });
    } else {
      setClauseId(DEFAULT_CLAUSE_ID);
      setDraftQuestion(
        "Please confirm whether ATEX Zone 1 certification is mandatory for auxiliary control panels or exclusively for main pump motors."
      );
    }
  }, [tenderId, activeTender]);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      const res = await createEnquiry(tenderId, {
        clause_id: clauseId.trim() || DEFAULT_CLAUSE_ID,
        draft_question: draftQuestion.trim(),
      });
      setSaved(res);
      onDataChanged();
    } catch (err) {
      setError(err instanceof BffHttpError ? err.message : String(err));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <section
      className="glass-panel rounded-xl p-6"
      data-testid="enquiry-drafter-panel"
    >
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2.5">
            <h2 className="text-base font-semibold tracking-tight text-foreground sm:text-lg">
              {t("readiness.enquiryTitle")}
            </h2>
            <span className="inline-flex items-center gap-1 rounded-md border border-border bg-surface-raised px-2 py-0.5 font-mono text-[10px] font-semibold text-secondary">
              <Bot className="h-3 w-3 text-primary" />
              {t("header.aiDisclosure")}
            </span>
          </div>
          <p className="text-xs text-muted">
            {t("readiness.enquiryNotice")}
          </p>
        </div>

        <button
          type="button"
          onClick={() => setOpen((prev) => !prev)}
          data-testid="open-enquiry-modal-btn"
          className="btn-secondary inline-flex items-center gap-2 px-4 py-2 text-xs"
        >
          <MessageSquarePlus className="h-4 w-4 text-primary" />
          {open ? "Close Enquiry Drafter" : "Draft Official Buyer Enquiry"}
        </button>
      </div>

      {saved && (
        <div
          data-testid="enquiry-saved-card"
          className="mt-4 rounded-lg border border-success/30 bg-success/10 p-4 text-xs"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 font-semibold text-success">
              <CheckCircle2 className="h-4 w-4" />
              Draft Saved ({codeLabel(saved.status, locale)})
            </span>
            <div className="flex flex-wrap gap-2 font-mono text-[11px]">
              <span className="rounded border border-border bg-surface px-2 py-0.5 text-secondary">
                {saved.ai_disclosure}
              </span>
              <span className="rounded border border-caution/30 bg-caution/10 px-2 py-0.5 text-caution">
                requires_human_approval: {String(saved.requires_human_approval)}
              </span>
              <span className="rounded border border-success/30 bg-success/10 px-2 py-0.5 text-success">
                auto_submitted: {String(saved.auto_submitted)}
              </span>
            </div>
          </div>
          <p className="mt-2 text-foreground">{saved.draft_question}</p>
        </div>
      )}

      {open && (
        <div
          role="dialog"
          aria-label={t("readiness.enquiryTitle")}
          className="mt-4 rounded-xl border border-[var(--border-default)] bg-[var(--bg-surface)] p-5"
        >
          <div className="flex items-center justify-between border-b border-[var(--border-default)] pb-3">
            <span className="font-mono text-xs text-[var(--accent-highlight)]">
              requires_human_approval: true · auto_submitted: false · AI SYSTEM — NOT A HUMAN
            </span>
            <button
              type="button"
              onClick={() => setOpen(false)}
              aria-label="Close"
              className="rounded-full p-1 text-[var(--text-muted)] hover:text-[var(--text-primary)]"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <form onSubmit={(e) => void handleSubmit(e)} className="mt-4 space-y-3">
            <label className="block space-y-1 text-xs">
              <span className="font-medium text-[var(--text-secondary)]">
                Clause ID
              </span>
              <input
                type="text"
                value={clauseId}
                onChange={(e) => setClauseId(e.target.value)}
                required
                className="w-full rounded-lg border border-[var(--border-default)] bg-[var(--bg-surface-raised)] px-3 py-2 font-mono text-xs text-[var(--text-primary)] focus:border-[var(--accent-highlight)] focus:outline-none"
              />
            </label>

            <label className="block space-y-1 text-xs">
              <span className="font-medium text-[var(--text-secondary)]">
                Clarification Question Draft
              </span>
              <textarea
                rows={3}
                value={draftQuestion}
                onChange={(e) => setDraftQuestion(e.target.value)}
                required
                className="w-full rounded-lg border border-[var(--border-default)] bg-[var(--bg-surface-raised)] px-3 py-2 text-xs text-[var(--text-primary)] focus:border-[var(--accent-highlight)] focus:outline-none"
              />
            </label>

            {error && (
              <p className="text-xs text-rose-400">
                {t("common.error")}: {error}
              </p>
            )}

            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="rounded-full border border-[var(--border-default)] px-4 py-1.5 text-xs text-[var(--text-secondary)]"
              >
                {t("common.cancel")}
              </button>
              <button
                type="submit"
                disabled={submitting}
                data-testid="submit-enquiry-btn"
                className="btn-cta px-4 py-1.5 text-xs"
              >
                {submitting ? t("common.loading") : t("readiness.enquirySubmit")}
              </button>
            </div>
          </form>
        </div>
      )}
    </section>
  );
}
