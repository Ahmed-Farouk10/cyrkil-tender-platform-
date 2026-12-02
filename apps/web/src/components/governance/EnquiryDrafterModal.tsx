"use client";

import { useState, type FormEvent } from "react";
import { Bot, CheckCircle2, MessageSquarePlus, X } from "lucide-react";
import { BffHttpError, createEnquiry } from "@/lib/bffClient";
import { DEFAULT_CLAUSE_ID } from "@/lib/demoConfig";
import { useI18n } from "@/lib/i18n";
import type { CreateEnquiryResponse } from "@/lib/types";

interface EnquiryDrafterModalProps {
  tenderId: string;
  onDataChanged: () => void;
}

export function EnquiryDrafterModal({
  tenderId,
  onDataChanged,
}: EnquiryDrafterModalProps) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [clauseId, setClauseId] = useState(DEFAULT_CLAUSE_ID);
  const [draftQuestion, setDraftQuestion] = useState(
    "Please confirm whether ATEX Zone 1 certification is mandatory for auxiliary control panels or exclusively for main pump motors."
  );
  const [submitting, setSubmitting] = useState(false);
  const [saved, setSaved] = useState<CreateEnquiryResponse | null>(null);
  const [error, setError] = useState<string | null>(null);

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
      className="glass-panel rounded-2xl p-6"
      data-testid="enquiry-drafter-panel"
    >
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2.5">
            <h2 className="text-lg font-semibold tracking-tight text-[var(--text-primary)]">
              {t("readiness.enquiryTitle")}
            </h2>
            <span className="inline-flex items-center gap-1 rounded-full border border-violet-500/40 bg-violet-500/15 px-2.5 py-0.5 font-mono text-[11px] font-semibold text-violet-300">
              <Bot className="h-3.5 w-3.5" />
              {t("header.aiDisclosure")}
            </span>
          </div>
          <p className="text-xs text-[var(--text-muted)]">
            {t("readiness.enquiryNotice")}
          </p>
        </div>

        <button
          type="button"
          onClick={() => setOpen((prev) => !prev)}
          data-testid="open-enquiry-modal-btn"
          className="inline-flex items-center gap-2 rounded-full border border-[var(--border-default)] bg-[var(--bg-surface-raised)] px-4 py-2 text-xs font-medium text-[var(--text-primary)] transition hover:border-[var(--accent-highlight)]"
        >
          <MessageSquarePlus className="h-4 w-4 text-[var(--accent-highlight)]" />
          {open ? "Close Enquiry Drafter" : "Draft Official Buyer Enquiry"}
        </button>
      </div>

      {saved && (
        <div
          data-testid="enquiry-saved-card"
          className="mt-4 rounded-xl border border-emerald-500/40 bg-emerald-500/10 p-4 text-xs"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 font-semibold text-emerald-300">
              <CheckCircle2 className="h-4 w-4" />
              Draft Saved ({saved.status})
            </span>
            <div className="flex flex-wrap gap-2 font-mono text-[11px]">
              <span className="rounded border border-violet-500/40 bg-violet-500/15 px-2 py-0.5 text-violet-300">
                {saved.ai_disclosure}
              </span>
              <span className="rounded border border-amber-500/40 bg-amber-500/15 px-2 py-0.5 text-amber-300">
                requires_human_approval: {String(saved.requires_human_approval)}
              </span>
              <span className="rounded border border-emerald-500/40 bg-emerald-500/15 px-2 py-0.5 text-emerald-300">
                auto_submitted: {String(saved.auto_submitted)}
              </span>
            </div>
          </div>
          <p className="mt-2 text-[var(--text-primary)]">{saved.draft_question}</p>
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
