"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Bot, CheckCircle2, MessageSquarePlus, X } from "lucide-react";
import { BffHttpError, createEnquiry } from "@/lib/bffClient";
import { useI18n } from "@/lib/i18n";
import { codeLabel } from "@/lib/labels";
import type { CreateEnquiryResponse, TenderSummaryItem } from "@/lib/types";

interface TenderClauseItem {
  id: string;
  clause_ref: string;
  page: number;
  category: string;
  requirement_text: string;
  verification_status: string;
}

interface TenderClausesResponse {
  tender_id: string;
  total: number;
  items: TenderClauseItem[];
}

interface EnquiryItem {
  id: string;
  tender_id: string;
  clause_id: string;
  clause_ref: string | null;
  draft_question: string;
  status: string;
  official_reply: string | null;
  requires_human_approval: boolean;
  auto_submitted: boolean;
  ai_disclosure: string;
}

interface EnquiryListResponse {
  tender_id: string;
  total: number;
  items: EnquiryItem[];
}

interface EnquiryDrafterModalProps {
  tenderId: string;
  activeTender?: TenderSummaryItem;
  onDataChanged: () => void;
}

async function fetchJsonOrThrow<T>(url: string): Promise<T> {
  const res = await fetch(url, {
    cache: "no-store",
    headers: { Accept: "application/json" },
  });
  const text = await res.text();
  let parsed: unknown = null;
  if (text) {
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = { detail: text };
    }
  }
  if (!res.ok) {
    const detail =
      typeof parsed === "object" && parsed !== null && "detail" in parsed
        ? (parsed as { detail: unknown }).detail
        : parsed;
    throw new BffHttpError(res.status, detail, parsed);
  }
  return parsed as T;
}

export function EnquiryDrafterModal({
  tenderId,
  activeTender,
  onDataChanged,
}: EnquiryDrafterModalProps) {
  const { locale, t } = useI18n();
  const [open, setOpen] = useState(false);
  const [clauses, setClauses] = useState<TenderClauseItem[]>([]);
  const [loadingClauses, setLoadingClauses] = useState(false);
  const [clauseId, setClauseId] = useState("");
  const [enquiries, setEnquiries] = useState<EnquiryItem[]>([]);
  const [loadingEnquiries, setLoadingEnquiries] = useState(false);
  const [draftQuestion, setDraftQuestion] = useState(
    "Please confirm whether ATEX Zone 1 certification is mandatory for auxiliary control panels or exclusively for main pump motors."
  );
  const [submitting, setSubmitting] = useState(false);
  const [saved, setSaved] = useState<CreateEnquiryResponse | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadEnquiries = useCallback(async () => {
    setLoadingEnquiries(true);
    try {
      const data = await fetchJsonOrThrow<EnquiryListResponse>(
        `/api/bff/tenders/${encodeURIComponent(tenderId)}/enquiries`
      );
      setEnquiries(data.items);
    } catch {
      setEnquiries([]);
    } finally {
      setLoadingEnquiries(false);
    }
  }, [tenderId]);

  useEffect(() => {
    setSaved(null);
    setError(null);
    if (activeTender && !activeTender.is_simulated_seed) {
      setDraftQuestion(
        locale === "fr"
          ? `Concernant ${activeTender.external_ref} (${activeTender.title}) : merci de préciser les normes de conformité technique obligatoires et les critères d'acceptation de livraison.`
          : `Regarding ${activeTender.external_ref} (${activeTender.title}): please clarify mandatory technical conformity standards and delivery acceptance criteria.`
      );
    } else {
      setDraftQuestion(
        locale === "fr"
          ? "Veuillez confirmer si la certification ATEX Zone 1 est obligatoire pour les armoires de commande auxiliaires ou uniquement pour les moteurs de pompes principaux."
          : "Please confirm whether ATEX Zone 1 certification is mandatory for auxiliary control panels or exclusively for main pump motors."
      );
    }

    let cancelled = false;
    setLoadingClauses(true);
    void fetchJsonOrThrow<TenderClausesResponse>(
      `/api/bff/tenders/${encodeURIComponent(tenderId)}/clauses`
    )
      .then((res) => {
        if (cancelled) return;
        setClauses(res.items);
        setClauseId((prev) =>
          res.items.some((c) => c.id === prev) ? prev : (res.items[0]?.id ?? "")
        );
      })
      .catch(() => {
        if (cancelled) return;
        setClauses([]);
        setClauseId("");
      })
      .finally(() => {
        if (!cancelled) setLoadingClauses(false);
      });

    void loadEnquiries();

    return () => {
      cancelled = true;
    };
  }, [tenderId, activeTender, loadEnquiries]);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!clauseId) return;
    setSubmitting(true);
    setError(null);
    try {
      const res = await createEnquiry(tenderId, {
        clause_id: clauseId,
        draft_question: draftQuestion.trim(),
      });
      setSaved(res);
      await loadEnquiries();
      onDataChanged();
    } catch (err) {
      setError(err instanceof BffHttpError ? err.message : String(err));
    } finally {
      setSubmitting(false);
    }
  }

  const canSave = !submitting && !loadingClauses && clauses.length > 0 && Boolean(clauseId);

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
          {open ? t("readiness.enquiryCloseBtn") : t("readiness.enquiryOpenBtn")}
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
              {t("readiness.enquiryDraftSaved")} ({codeLabel(saved.status, locale)})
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
              requires_human_approval: true · auto_submitted: false
            </span>
            <button
              type="button"
              onClick={() => setOpen(false)}
              aria-label={t("common.cancel")}
              className="rounded-full p-1 text-[var(--text-muted)] hover:text-[var(--text-primary)]"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <form onSubmit={(e) => void handleSubmit(e)} className="mt-4 space-y-3">
            <label className="block space-y-1 text-xs">
              <span className="font-medium text-[var(--text-secondary)]">
                {t("readiness.enquiryClauseLabel")}
              </span>
              {loadingClauses ? (
                <p className="rounded-lg border border-[var(--border-default)] bg-[var(--bg-surface-raised)] px-3 py-2 text-xs text-muted">
                  {t("common.loading")}
                </p>
              ) : clauses.length === 0 ? (
                <p
                  data-testid="enquiry-no-clauses"
                  className="rounded-lg border border-caution/30 bg-caution/10 px-3 py-2 text-xs text-caution"
                >
                  {t("readiness.enquiryNoClauses")}
                </p>
              ) : (
                <select
                  value={clauseId}
                  onChange={(e) => setClauseId(e.target.value)}
                  required
                  data-testid="enquiry-clause-select"
                  className="w-full rounded-lg border border-[var(--border-default)] bg-[var(--bg-surface-raised)] px-3 py-2 text-xs text-[var(--text-primary)] focus:border-[var(--accent-highlight)] focus:outline-none"
                >
                  {clauses.map((clause) => (
                    <option key={clause.id} value={clause.id}>
                      {`${clause.clause_ref} — ${clause.requirement_text} (${codeLabel(clause.verification_status, locale)})`}
                    </option>
                  ))}
                </select>
              )}
            </label>

            <label className="block space-y-1 text-xs">
              <span className="font-medium text-[var(--text-secondary)]">
                {t("readiness.enquiryQuestionLabel")}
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
                disabled={!canSave}
                data-testid="submit-enquiry-btn"
                className="btn-cta px-4 py-1.5 text-xs disabled:cursor-not-allowed disabled:opacity-50"
              >
                {submitting ? t("common.loading") : t("readiness.enquirySubmit")}
              </button>
            </div>
          </form>
        </div>
      )}

      <div className="mt-5 border-t border-border pt-4" data-testid="saved-enquiries-list">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-secondary">
            {t("readiness.enquirySavedHeading")} ({enquiries.length})
          </h3>
        </div>
        {loadingEnquiries ? (
          <p className="mt-2 text-xs text-muted">{t("common.loading")}</p>
        ) : enquiries.length === 0 ? (
          <p className="mt-2 text-xs text-muted">{t("readiness.enquirySavedEmpty")}</p>
        ) : (
          <ul className="mt-3 space-y-2.5">
            {enquiries.map((item) => (
              <li
                key={item.id}
                className="rounded-lg border border-border bg-surface p-3 text-xs"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-mono text-[11px] font-semibold text-primary">
                    {item.clause_ref ?? item.clause_id}
                  </span>
                  <div className="flex flex-wrap items-center gap-2 font-mono text-[10px]">
                    <span className="rounded border border-border bg-surface-raised px-2 py-0.5 text-secondary">
                      {codeLabel(item.status, locale)}
                    </span>
                    <span className="rounded border border-caution/30 bg-caution/10 px-2 py-0.5 text-caution">
                      requires_human_approval: {String(item.requires_human_approval)}
                    </span>
                  </div>
                </div>
                <p className="mt-1.5 text-foreground">{item.draft_question}</p>
                {item.official_reply && (
                  <p className="mt-1.5 border-t border-border pt-1.5 text-secondary">
                    <span className="font-semibold">{t("readiness.enquiryReplyLabel")}: </span>
                    {item.official_reply}
                  </p>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}
