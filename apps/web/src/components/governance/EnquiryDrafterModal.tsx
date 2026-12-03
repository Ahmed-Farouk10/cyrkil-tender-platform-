"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { CheckCircle2 } from "lucide-react";
import { AiDisclosureBadge } from "@/components/shell/AiDisclosureBadge";
import {
  Button,
  Dialog,
  EmptyState,
  Field,
  Panel,
  Select,
  Skeleton,
  StatusBadge,
  Textarea,
} from "@/components/ui";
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
  }, [tenderId, activeTender, loadEnquiries, locale]);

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
      setOpen(false);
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
    <Panel
      data-testid="enquiry-drafter-panel"
      title={t("readiness.enquiryTitle")}
      description={t("readiness.enquiryNotice")}
      actions={
        <Button
          variant="secondary"
          data-testid="open-enquiry-modal-btn"
          onClick={() => setOpen(true)}
        >
          {t("readiness.enquiryOpenBtn")}
        </Button>
      }
    >
      <div className="space-y-4">
        {saved ? (
          <div
            data-testid="enquiry-saved-card"
            className="space-y-2 rounded-lg border border-success/30 bg-success/10 p-4 text-sm"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="inline-flex items-center gap-2 font-semibold text-success">
                <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
                {t("readiness.enquiryDraftSaved")}
              </span>
              <div className="flex flex-wrap items-center gap-2">
                <StatusBadge code={saved.status} />
                <AiDisclosureBadge compact />
              </div>
            </div>
            <p className="text-foreground">{saved.draft_question}</p>
            <p className="text-xs text-secondary">
              {locale === "fr"
                ? "Validation humaine requise avant envoi officiel."
                : "Requires human approval before official submission."}
            </p>
          </div>
        ) : null}

        <div data-testid="saved-enquiries-list">
          <h3 className="text-xs font-medium text-muted">
            {t("readiness.enquirySavedHeading")} ({enquiries.length})
          </h3>
          {loadingEnquiries ? (
            <div className="mt-3">
              <Skeleton lines={2} />
            </div>
          ) : enquiries.length === 0 ? (
            <div className="mt-2">
              <EmptyState title={t("readiness.enquirySavedEmpty")} />
            </div>
          ) : (
            <ul className="mt-2 divide-y divide-border rounded-md border border-border">
              {enquiries.map((item) => (
                <li key={item.id} className="space-y-2 p-4 text-sm">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-mono text-xs font-semibold text-accent-text">
                      {item.clause_ref ?? item.clause_id}
                    </span>
                    <div className="flex flex-wrap items-center gap-2">
                      <StatusBadge code={item.status} />
                      <span className="text-xs text-muted">
                        {locale === "fr"
                          ? "Validation humaine requise"
                          : "Human approval required"}
                      </span>
                    </div>
                  </div>
                  <p className="text-foreground">{item.draft_question}</p>
                  {item.official_reply ? (
                    <p className="border-t border-border pt-2 text-secondary">
                      <span className="font-medium">{t("readiness.enquiryReplyLabel")}: </span>
                      {item.official_reply}
                    </p>
                  ) : null}
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>

      <Dialog
        open={open}
        onClose={() => setOpen(false)}
        size="md"
        title={t("readiness.enquiryTitle")}
        description={t("readiness.enquiryNotice")}
        footer={
          <>
            <Button variant="secondary" onClick={() => setOpen(false)}>
              {t("common.cancel")}
            </Button>
            <Button
              type="submit"
              form="enquiry-draft-form"
              variant="primary"
              disabled={!canSave}
              loading={submitting}
              data-testid="submit-enquiry-btn"
            >
              {t("readiness.enquirySubmit")}
            </Button>
          </>
        }
      >
        <form
          id="enquiry-draft-form"
          onSubmit={(e) => void handleSubmit(e)}
          className="space-y-4"
        >
          {loadingClauses ? (
            <Skeleton lines={2} />
          ) : clauses.length === 0 ? (
            <p
              data-testid="enquiry-no-clauses"
              className="rounded-md border border-caution/30 bg-caution/10 p-3 text-sm text-caution"
            >
              {t("readiness.enquiryNoClauses")}
            </p>
          ) : (
            <Field label={t("readiness.enquiryClauseLabel")} id="enquiry-clause-select">
              <Select
                value={clauseId}
                onChange={(e) => setClauseId(e.target.value)}
                required
                data-testid="enquiry-clause-select"
              >
                {clauses.map((clause) => (
                  <option key={clause.id} value={clause.id}>
                    {`${clause.clause_ref} — ${clause.requirement_text} (${codeLabel(clause.verification_status, locale)})`}
                  </option>
                ))}
              </Select>
            </Field>
          )}

          <Field label={t("readiness.enquiryQuestionLabel")} id="enquiry-question">
            <Textarea
              rows={4}
              value={draftQuestion}
              onChange={(e) => setDraftQuestion(e.target.value)}
              required
            />
          </Field>

          {error ? (
            <p role="alert" className="text-sm text-critical">
              {t("common.error")}: {error}
            </p>
          ) : null}
        </form>
      </Dialog>
    </Panel>
  );
}
