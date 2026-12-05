"use client";

import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import {
  Button,
  buttonClass,
  CitationChip,
  DataTable,
  Dialog,
  EmptyState,
  Field,
  Panel,
  Select,
  Skeleton,
  StatusBadge,
  SwotMatrix,
  Textarea,
  type Column,
} from "@/components/ui";
import {
  addExecPoint,
  approveExecBrief,
  BffHttpError,
  execBriefFileUrl,
  getExecBrief,
  hideExecBullet,
  listEarlySignals,
  listSignalReviews,
} from "@/lib/bffClient";
import { confirmedSignalCountries, registryContext } from "@/lib/execBriefContext";
import { useI18n } from "@/lib/i18n";
import type {
  ExecBriefBullet,
  ExecBriefCompliance,
  ExecBriefContext,
  ExecBriefQuadrant,
  ExecBriefResponse,
} from "@/lib/types";

interface ExecutiveBriefPanelProps {
  tenderId: string;
  /** ISO 3166 alpha-2 code of the buyer's country, from the tender. */
  buyerCountry: string;
  refreshKey: number;
  onDataChanged?: () => void;
}

const QUADRANTS: ExecBriefQuadrant[] = ["STRENGTH", "WEAKNESS", "OPPORTUNITY", "THREAT"];

/** Replaces {name} placeholders in a translated sentence with the rule's params. */
function fill(template: string, params: Record<string, string | number | null | undefined>): string {
  return template.replace(/\{(\w+)\}/g, (match, key: string) => (params[key] == null ? match : String(params[key])));
}

function zoneTime(iso: string, zone: string, fr: boolean): string {
  try {
    return new Intl.DateTimeFormat(fr ? "fr-FR" : "en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: zone }).format(
      new Date(iso)
    );
  } catch {
    return iso;
  }
}

export function ExecutiveBriefPanel({ tenderId, buyerCountry, refreshKey, onDataChanged }: ExecutiveBriefPanelProps) {
  const { t, locale } = useI18n();
  const fr = locale === "fr";
  const [brief, setBrief] = useState<ExecBriefResponse | null>(null);
  // Confirmed signals' countries, read from the early-signal feed. Null until read, so the brief is not loaded with a
  // context still being built. If the feed fails this becomes an empty list, which can flip an approved brief to
  // NEEDS_REAPPROVAL until the feed answers again.
  // Start with no signal countries so the brief loads at once; the World Bank feed can take ~30 s and only adds bullets.
  const [signalCountries, setSignalCountries] = useState<ExecBriefContext["signal_countries"]>([]);
  const context = useMemo<ExecBriefContext | null>(
    () => ({ registry: registryContext(buyerCountry), signal_countries: signalCountries }),
    [buyerCountry, signalCountries]
  );
  const [loadFailed, setLoadFailed] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [hideTarget, setHideTarget] = useState<ExecBriefBullet | null>(null);
  const [hideReason, setHideReason] = useState("");
  const [addOpen, setAddOpen] = useState(false);
  const [addQuadrant, setAddQuadrant] = useState<ExecBriefQuadrant>("WEAKNESS");
  const [addText, setAddText] = useState("");
  const [addSource, setAddSource] = useState("");
  const [pdfLang, setPdfLang] = useState<"en" | "fr">(fr ? "fr" : "en");
  const [previewVersion, setPreviewVersion] = useState(0);
  const [fullscreen, setFullscreen] = useState(false);
  const [userZone] = useState(() => {
    try {
      return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
    } catch {
      return "UTC";
    }
  });

  useEffect(() => {
    let current = true;
    Promise.all([listEarlySignals(), listSignalReviews()])
      .then(([signals, reviews]) => {
        if (current) setSignalCountries(confirmedSignalCountries(signals.items, reviews.items));
      })
      .catch(() => {
        if (current) setSignalCountries([]);
      });
    return () => {
      current = false;
    };
  }, [refreshKey]);

  const load = useCallback(async () => {
    if (!context) return;
    try {
      setBrief(await getExecBrief(tenderId, context));
      setLoadFailed(false);
    } catch {
      setLoadFailed(true);
    }
  }, [tenderId, context]);

  useEffect(() => {
    void load();
  }, [load, refreshKey]);

  async function run(action: () => Promise<unknown>, after?: () => void) {
    setBusy(true);
    setActionError(null);
    try {
      await action();
      after?.();
      await load();
      setPreviewVersion((v) => v + 1);
      onDataChanged?.();
    } catch (err: unknown) {
      setActionError(
        err instanceof BffHttpError && err.status === 403 ? t("brief.signoff.signatoryOnly") : t("brief.error.save")
      );
    } finally {
      setBusy(false);
    }
  }

  if (!brief || !context) {
    return (
      <Panel title={t("brief.title")}>
        {loadFailed ? (
          <EmptyState
            tone="error"
            title={t("brief.error.load")}
            action={
              <Button variant="primary" onClick={() => void load()}>
                {t("brief.retry")}
              </Button>
            }
          />
        ) : (
          <Skeleton lines={4} className="h-10 w-full" />
        )}
      </Panel>
    );
  }

  // Labels for the sources a point can cite, so an added point and its chip read as words, not ids.
  const sourceLabels = new Map<string, { label: string; kind: string; page: number | null; quote: string | null }>();
  for (const row of brief.compliance) {
    sourceLabels.set(row.clause_id, { label: row.clause_ref, kind: t("brief.kind.CLAUSE"), page: row.page, quote: row.requirement });
    if (row.evidence) sourceLabels.set(row.evidence.id, { label: row.evidence.label, kind: t("brief.kind.CERT"), page: null, quote: null });
  }
  for (const doc of brief.documents) {
    sourceLabels.set(doc.id, { label: doc.label, kind: t("brief.kind.DOCUMENT"), page: null, quote: null });
  }
  for (const figure of brief.confirmed_sector_fields) {
    sourceLabels.set(figure.id, {
      label: `${figure.verbatim_quote} · ${figure.document_name}`,
      kind: t(`sector.field.${figure.field}`),
      page: figure.page,
      quote: figure.verbatim_quote,
    });
  }
  const sourceOptions = [...sourceLabels.entries()].map(([id, source]) => ({ id, label: source.label }));

  const bulletText = (bullet: ExecBriefBullet) => fill(
    t(`brief.code.${bullet.code}`),
    bullet.code === "WEAKNESS_SUPPLIER_NOT_SCREENED"
      ? { ...bullet.params, status: t(`sanctions.status.${bullet.params.status}`) }
      : bullet.code === "WEAKNESS_OPEN_ITEM"
        ? { ...bullet.params, item: t(String(bullet.params.item)) }
        : bullet.params,
  );
  const pdfUrl = (kind: "pdf" | "typ") => `${execBriefFileUrl(tenderId, kind, pdfLang, context)}&v=${previewVersion}`;
  const closed = brief.summary.closing_utc;

  const hiddenKeys = new Set(brief.hidden.map((h) => `${h.code}|${h.ref_id}`));
  const visibleBullets = brief.swot.filter((b) => !hiddenKeys.has(`${b.code}|${b.citation.ref_id}`));

  const quadrantItems = (quadrant: ExecBriefQuadrant) => {
    const bullets = visibleBullets
      .filter((b) => b.quadrant === quadrant)
      // shortcut: open-item points share code and cited version, so their id repeats; hiding one hides all of them.
      .map((b, index) => (
        <li key={`${b.id}-${index}`} className="space-y-1.5 text-sm" data-testid={`swot-point-${b.code}`}>
          <p className="text-foreground">{bulletText(b)}</p>
          <div className="flex flex-wrap items-center gap-2">
            <CitationChip label={b.citation.label} kind={t(`brief.kind.${b.citation.kind}`)} page={b.citation.page} quote={b.citation.quote} />
            <StatusBadge code={b.status} />
            <Button
              variant="ghost"
              size="sm"
              disabled={busy}
              onClick={() => {
                setHideTarget(b);
                setHideReason("");
              }}
            >
              {t("brief.hide")}
            </Button>
          </div>
        </li>
      ));
    const added = brief.added
      .filter((a) => a.quadrant === quadrant)
      .map((a, index) => {
        const source = sourceLabels.get(a.citation_ref);
        return (
          <li key={`added-${quadrant}-${index}`} className="space-y-1.5 text-sm" data-testid="swot-point-added">
            <p className="text-foreground">{a.text}</p>
            <div className="flex flex-wrap items-center gap-2">
              <CitationChip
                label={source?.label ?? t("brief.added.source")}
                kind={source?.kind ?? t("brief.kind.FACT")}
                page={source?.page ?? null}
                quote={source?.quote ?? null}
              />
              <span className="text-xs text-muted">{t("brief.added.by")}</span>
            </div>
          </li>
        );
      });
    return [...bullets, ...added];
  };

  const approvedAt = brief.sign_off.approved_at
    ? new Date(brief.sign_off.approved_at).toLocaleString(fr ? "fr-FR" : "en-GB")
    : null;

  const left: ReactNode = (
    <div className="min-w-0 space-y-6">
      <Panel title={t("brief.summary.title")}>
        <dl className="grid gap-3 text-sm sm:grid-cols-2">
          <div>
            <dt className="text-muted">{t("brief.summary.decision")}</dt>
            <dd className="font-medium text-foreground" data-testid="brief-decision">
              {brief.summary.decision === "BID"
                ? t("brief.summary.bid")
                : brief.summary.decision === "NO_BID"
                  ? t("brief.summary.noBid")
                  : t("brief.summary.noDecision")}
            </dd>
          </div>
          <div>
            <dt className="text-muted">{t("brief.summary.openItems")}</dt>
            <dd className="font-medium tabular-nums text-foreground">{brief.summary.open_items.length}</dd>
          </div>
          {brief.summary.sanctions_status && (
            <div>
              <dt className="text-muted">{t("sanctions.title")}</dt>
              <dd className="font-medium text-foreground">{t(`sanctions.status.${brief.summary.sanctions_status}`)}</dd>
            </div>
          )}
          <div className="sm:col-span-2">
            <dt className="text-muted">{t("brief.summary.closing")}</dt>
            <dd className="space-y-1 text-foreground">
              {closed && brief.summary.closing_time_published ? (
                <>
                  <p>
                    {t("brief.summary.buyerTime")}:{" "}
                    {brief.summary.buyer_timezone
                      ? `${zoneTime(closed, brief.summary.buyer_timezone, fr)} (${brief.summary.buyer_timezone})`
                      : t("brief.summary.noZone")}
                  </p>
                  <p>
                    {t("brief.summary.yourTime")}: {zoneTime(closed, userZone, fr)} ({userZone})
                  </p>
                </>
              ) : (
                <p>{t("brief.summary.notPublished")}</p>
              )}
            </dd>
          </div>
        </dl>
      </Panel>

      <Panel title={t("brief.swot.title")}>
        <p className="mb-3 max-w-[70ch] text-sm text-secondary">{t("brief.swot.intro")}</p>
        <SwotMatrix
          cells={QUADRANTS.map((quadrant) => {
            const items = quadrantItems(quadrant);
            return {
              key: quadrant.toLowerCase(),
              title: t(`brief.swot.${quadrant}`),
              empty: t("brief.swot.empty"),
              count: items.length,
              children: items,
            };
          })}
        />
        {brief.hidden.length > 0 ? (
          <details className="mt-3 text-sm text-secondary">
            <summary className="cursor-pointer">{fill(t("brief.hidden.summary"), { count: brief.hidden.length })}</summary>
            <ul className="mt-2 space-y-1">
              {brief.hidden.map((h) => (
                <li key={`${h.code}-${h.ref_id}`}>{h.reason}</li>
              ))}
            </ul>
          </details>
        ) : null}
        <div className="mt-4">
          {addOpen ? (
            <form
              className="grid gap-3 rounded-md border border-border p-3 sm:grid-cols-2"
              onSubmit={(event) => {
                event.preventDefault();
                if (!addSource || addText.trim().length < 3) return;
                void run(
                  () =>
                    addExecPoint(
                      tenderId,
                      { quadrant: addQuadrant, text: addText.trim(), citation_ref: addSource, context },
                      crypto.randomUUID()
                    ),
                  () => {
                    setAddOpen(false);
                    setAddText("");
                    setAddSource("");
                  }
                );
              }}
            >
              <Field label={t("brief.add.quadrant")}>
                <Select value={addQuadrant} onChange={(e) => setAddQuadrant(e.target.value as ExecBriefQuadrant)}>
                  {QUADRANTS.map((q) => (
                    <option key={q} value={q}>
                      {t(`brief.swot.${q}`)}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label={t("brief.add.source")} hint={t("brief.add.sourceHint")}>
                <Select value={addSource} onChange={(e) => setAddSource(e.target.value)}>
                  <option value="">{t("brief.add.chooseSource")}</option>
                  {sourceOptions.map((option) => (
                    <option key={option.id} value={option.id}>
                      {option.label}
                    </option>
                  ))}
                </Select>
              </Field>
              <div className="sm:col-span-2">
                <Field label={t("brief.add.text")}>
                  <Textarea rows={2} maxLength={300} value={addText} onChange={(e) => setAddText(e.target.value)} />
                </Field>
              </div>
              <div className="flex flex-wrap gap-2 sm:col-span-2">
                <Button type="submit" variant="primary" loading={busy} disabled={!addSource || addText.trim().length < 3}>
                  {t("brief.add.submit")}
                </Button>
                <Button variant="ghost" onClick={() => setAddOpen(false)}>
                  {t("brief.cancel")}
                </Button>
              </div>
            </form>
          ) : (
            <Button variant="secondary" size="sm" onClick={() => setAddOpen(true)}>
              {t("brief.add.button")}
            </Button>
          )}
        </div>
      </Panel>

      <Panel title={t("brief.compliance.title")}>
        <DataTable<ExecBriefCompliance>
          caption={t("brief.compliance.title")}
          columns={complianceColumns(t)}
          rows={brief.compliance}
          rowKey={(row) => row.clause_id}
          empty={<EmptyState title={t("brief.compliance.empty")} />}
        />
      </Panel>

      <Panel title={t("brief.documents.title")}>
        {(["NOTICE", "CERTIFICATE"] as const).map((group) => {
          const docs = brief.documents.filter((d) => d.group === group);
          return (
            <div key={group} className="mb-4 last:mb-0">
              <h3 className="mb-2 text-sm font-semibold text-foreground">{t(`brief.documents.${group}`)}</h3>
              {docs.length === 0 ? (
                <p className="text-sm text-muted">{t("brief.notRecorded")}</p>
              ) : (
                <ul className="space-y-1 text-sm">
                  {docs.map((doc) => (
                    <li key={doc.id} className="flex flex-wrap items-center gap-2">
                      <span className="min-w-0 break-words text-foreground">{doc.label}</span>
                      <StatusBadge code={doc.status} />
                      <span className="text-muted">{doc.date ?? t("brief.notRecorded")}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          );
        })}
      </Panel>

      <Panel title={t("brief.signoff.title")}>
        <div className="space-y-3 text-sm">
          <div className="flex flex-wrap items-center gap-2">
            <StatusBadge code={brief.status} label={t(`brief.signoff.status.${brief.status}`)} />
            {approvedAt && brief.sign_off.approved_by_name ? (
              <span className="text-secondary">
                {fill(t("brief.signoff.approvedBy"), { who: brief.sign_off.approved_by_name, when: approvedAt })}
              </span>
            ) : (
              <span className="text-secondary">{t("brief.signoff.notApproved")}</span>
            )}
          </div>
          {brief.status === "NEEDS_REAPPROVAL" ? <p className="text-critical">{t("brief.signoff.changed")}</p> : null}
          {brief.summary.decision === null ? <p className="text-secondary">{t("brief.signoff.needsDecision")}</p> : null}
          <Button
            variant="primary"
            loading={busy}
            disabled={busy || brief.summary.decision === null}
            onClick={() =>
              void run(() =>
                approveExecBrief(tenderId, { lang: fr ? "fr" : "en", context }, crypto.randomUUID())
              )
            }
          >
            {t("brief.signoff.approve")}
          </Button>
        </div>
      </Panel>

      {actionError ? (
        <p role="alert" className="text-sm text-critical">
          {actionError}
        </p>
      ) : null}
    </div>
  );

  const preview = (
    <Panel title={t("brief.pdf.title")}>
      <div className="mb-3 flex flex-wrap items-end gap-2">
        <Field label={t("brief.pdf.lang")}>
          <Select value={pdfLang} onChange={(e) => setPdfLang(e.target.value as "en" | "fr")}>
            <option value="en">English</option>
            <option value="fr">Français</option>
          </Select>
        </Field>
        <Button variant="secondary" size="sm" onClick={() => setFullscreen(true)}>
          {t("brief.pdf.fullscreen")}
        </Button>
        <a className={buttonClass("secondary", "sm")} href={pdfUrl("pdf")} download="executive-brief.pdf">
          {t("brief.pdf.download")}
        </a>
        <a className={buttonClass("secondary", "sm")} href={pdfUrl("typ")} download="executive-brief.typ">
          {t("brief.pdf.downloadSource")}
        </a>
        <Button
          variant="ghost"
          size="sm"
          onClick={() => {
            void load();
            setPreviewVersion((v) => v + 1);
          }}
        >
          {t("brief.pdf.regenerate")}
        </Button>
      </div>
      <p className="mb-3 text-xs text-muted">
        {brief.status === "APPROVED" ? t("brief.pdf.approvedNote") : t("brief.pdf.draftNote")}
      </p>
      <iframe
        key={`${pdfLang}-${previewVersion}`}
        src={pdfUrl("pdf")}
        title={t("brief.pdf.frameTitle")}
        className="h-[75vh] w-full rounded-md border border-border bg-surface"
        data-testid="exec-brief-preview"
      />
    </Panel>
  );

  return (
    <div className="space-y-4" data-testid="exec-brief-panel">
      <div>
        <h2 className="text-lg font-semibold text-foreground">{t("brief.title")}</h2>
        <p className="max-w-[70ch] text-sm text-secondary">{t("brief.intro")}</p>
      </div>
      <div className="grid gap-6 xl:grid-cols-2">
        {left}
        <div className="min-w-0 xl:sticky xl:top-4 xl:self-start">{preview}</div>
      </div>

      {fullscreen ? (
        <div className="fixed inset-0 z-50 flex flex-col gap-3 bg-background p-4" role="dialog" aria-modal="true" aria-label={t("brief.pdf.frameTitle")}>
          <div className="flex justify-end">
            <Button variant="secondary" size="sm" onClick={() => setFullscreen(false)}>
              {t("brief.pdf.exitFullscreen")}
            </Button>
          </div>
          <iframe src={pdfUrl("pdf")} title={t("brief.pdf.frameTitle")} className="min-h-0 flex-1 w-full rounded-md border border-border" />
        </div>
      ) : null}

      <Dialog
        open={hideTarget !== null}
        onClose={() => setHideTarget(null)}
        title={t("brief.hideTitle")}
        description={hideTarget ? bulletText(hideTarget) : undefined}
        footer={
          <>
            <Button variant="ghost" onClick={() => setHideTarget(null)}>
              {t("brief.cancel")}
            </Button>
            <Button
              variant="primary"
              loading={busy}
              disabled={busy || hideReason.trim().length < 3}
              onClick={() => {
                if (!hideTarget) return;
                const target = hideTarget;
                void run(
                  () =>
                    hideExecBullet(
                      tenderId,
                      { code: target.code, ref_id: target.citation.ref_id, reason: hideReason.trim(), context },
                      crypto.randomUUID()
                    ),
                  () => setHideTarget(null)
                );
              }}
            >
              {t("brief.hideConfirm")}
            </Button>
          </>
        }
      >
        <Field label={t("brief.hideReason")} hint={t("brief.hideReasonHint")}>
          <Textarea rows={3} maxLength={500} value={hideReason} onChange={(e) => setHideReason(e.target.value)} />
        </Field>
      </Dialog>
    </div>
  );
}

function complianceColumns(t: (key: string) => string): Column<ExecBriefCompliance>[] {
  return [
    { key: "clause", header: t("brief.compliance.clause"), cell: (row) => row.clause_ref },
    { key: "page", header: t("brief.compliance.page"), cell: (row) => row.page, numeric: true },
    { key: "requirement", header: t("brief.compliance.requirement"), cell: (row) => row.requirement, className: "min-w-[18rem]" },
    {
      key: "status",
      header: t("brief.compliance.status"),
      cell: (row) => (
        <span className="inline-flex flex-wrap items-center gap-1">
          <StatusBadge code={row.status} label={t(`brief.compliance.${row.status}`)} />
          {row.stale ? <StatusBadge code="NEEDS_REVIEW" label={t("brief.compliance.stale")} /> : null}
        </span>
      ),
    },
    {
      key: "evidence",
      header: t("brief.compliance.evidence"),
      cell: (row) =>
        row.evidence ? (
          <span className="text-xs">
            {row.evidence.label} · {row.evidence.expires_on}
          </span>
        ) : (
          t("brief.notRecorded")
        ),
    },
  ];
}
