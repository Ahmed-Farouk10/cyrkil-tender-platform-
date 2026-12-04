"use client";

import { useCallback, useEffect, useState } from "react";
import { Button, DataTable, Dialog, EmptyState, Panel, Skeleton, StatusBadge, type Column } from "@/components/ui";
import { BffHttpError, extractSectorFields, getSectorFields, getSectorFieldSource, reviewSectorField } from "@/lib/bffClient";
import { formatQty } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import type { SectorFieldDecision, SectorFieldItem, SectorFieldSource } from "@/lib/types";

export function SectorFieldSourceDialog({
  tenderId, figure, onClose,
}: {
  tenderId: string;
  figure: SectorFieldItem;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const [source, setSource] = useState<SectorFieldSource | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let current = true;
    void getSectorFieldSource(tenderId, figure.id)
      .then((page) => { if (current) setSource(page); })
      .catch(() => { if (current) setFailed(true); });
    return () => { current = false; };
  }, [tenderId, figure.id, attempt]);

  const start = source?.text.indexOf(figure.verbatim_quote) ?? -1;
  const end = start + figure.verbatim_quote.length;
  return (
    <Dialog
      open
      onClose={onClose}
      size="lg"
      title={source?.document_name ?? t("sector.source")}
      description={`${t("sector.page")} ${figure.page}`}
    >
      {failed ? (
        <EmptyState
          title={t("sector.sourceFailed")}
          tone="error"
          action={<Button onClick={() => { setFailed(false); setAttempt((value) => value + 1); }}>{t("sector.retry")}</Button>}
        />
      ) : source ? (
        <p className="whitespace-pre-wrap text-sm [overflow-wrap:anywhere]">
          {start < 0 ? source.text : (
            <>{source.text.slice(0, start)}<mark className="bg-caution/15 text-foreground">{figure.verbatim_quote}</mark>{source.text.slice(end)}</>
          )}
        </p>
      ) : <Skeleton lines={4} className="h-8 w-full" />}
    </Dialog>
  );
}

export function SectorFieldsPanel({
  tenderId, refreshKey, onDataChanged,
}: {
  tenderId: string;
  refreshKey: number;
  onDataChanged: () => void;
}) {
  const { locale, t } = useI18n();
  const [figures, setFigures] = useState<SectorFieldItem[] | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [source, setSource] = useState<SectorFieldItem | null>(null);

  const load = useCallback(async (signal?: { cancelled: boolean }) => {
    try {
      const result = await getSectorFields(tenderId);
      if (!signal?.cancelled) {
        setFigures(result.fields);
        setLoadFailed(false);
      }
    } catch {
      if (!signal?.cancelled) setLoadFailed(true);
    }
  }, [tenderId]);

  useEffect(() => {
    const signal = { cancelled: false };
    void load(signal);
    return () => { signal.cancelled = true; };
  }, [load, refreshKey]);

  async function run(id: string, action: () => Promise<void>) {
    setBusy(id);
    setError(null);
    try {
      await action();
    } catch (err) {
      setError(err instanceof BffHttpError && err.status === 409 ? "sector.conflict" : "sector.actionFailed");
      await load();
    } finally {
      setBusy(null);
    }
  }

  const review = (figure: SectorFieldItem, status: SectorFieldDecision) =>
    run(`${figure.id}-${status}`, async () => {
      const updated = await reviewSectorField(tenderId, figure.id, status, crypto.randomUUID());
      setFigures((current) => current?.map((row) => row.id === updated.id ? updated : row) ?? null);
    });

  const columns: Column<SectorFieldItem>[] = [
    {
      key: "figure", header: t("sector.figure"),
      cell: (row) => (
        <span className="flex flex-col gap-1">
          <span className="tabular-nums font-semibold">
            {formatQty(row.value, locale, row.unit === "units" ? t(row.value === "1.0000" ? "sector.unit" : "sector.units") : row.unit)}
          </span>
          <span className="text-xs text-muted">{t(`sector.field.${row.field}`)}</span>
        </span>
      ),
    },
    { key: "page", header: t("sector.page"), numeric: true, cell: (row) => row.page },
    {
      key: "source", header: t("sector.source"),
      cell: (row) => (
        <Button variant="ghost" size="sm" className="max-w-full text-accent-text" onClick={() => setSource(row)}>
          <span className="whitespace-pre-wrap text-left [overflow-wrap:anywhere]">{row.verbatim_quote}</span>
        </Button>
      ),
    },
    {
      key: "status", header: t("sector.status"),
      cell: (row) => <StatusBadge code={row.status} label={t(`sector.status.${row.status}`)} tone={
        row.status === "CONFIRMED" ? "success" : row.status === "REJECTED" ? "critical" : "caution"
      } />,
    },
    {
      key: "actions", header: t("sector.actions"),
      cell: (row) => row.status === "NEEDS_REVIEW" ? (
        <span className="flex flex-wrap gap-2">
          <Button
            size="sm" disabled={busy !== null} loading={busy === `${row.id}-CONFIRMED`}
            onClick={() => void review(row, "CONFIRMED")}
          >{t("sector.confirm")}</Button>
          <Button
            variant="ghost" size="sm" disabled={busy !== null} loading={busy === `${row.id}-REJECTED`}
            onClick={() => void review(row, "REJECTED")}
          >{t("sector.reject")}</Button>
        </span>
      ) : null,
    },
  ];

  return (
    <>
      <Panel
        flush
        title={t("sector.title")}
        actions={
          <Button size="sm" disabled={busy !== null} loading={busy === "extract"} onClick={() => void run("extract", async () => {
            const result = await extractSectorFields(tenderId, crypto.randomUUID());
            setFigures(result.fields);
            setLoadFailed(false);
            if (figures?.length !== result.fields.length) onDataChanged();
          })}>{t("sector.extract")}</Button>
        }
      >
        {error ? <p role="alert" className="px-4 py-3 text-sm text-critical">{t(error)}</p> : null}
        {loadFailed && !figures ? (
          <EmptyState
            tone="error" title={t("sector.loadFailed")}
            action={<Button onClick={() => void load()}>{t("sector.retry")}</Button>}
          />
        ) : figures ? (
          <DataTable
            caption={t("sector.title")} columns={columns} rows={figures} rowKey={(row) => row.id}
            empty={<EmptyState title={t("sector.empty")} />}
          />
        ) : <Skeleton lines={3} className="m-4 h-8" />}
      </Panel>
      {source ? <SectorFieldSourceDialog key={source.id} tenderId={tenderId} figure={source} onClose={() => setSource(null)} /> : null}
    </>
  );
}
