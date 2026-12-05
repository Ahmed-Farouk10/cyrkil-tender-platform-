"use client";
import { RelationshipGraph } from "./RelationshipGraph";
import { useEffect, useState } from "react";
import {
  Button,
  DataTable,
  Dialog,
  Drawer,
  EmptyState,
  Field,
  Input,
  PageHeader,
  Panel,
  Select,
  Skeleton,
  StatusBadge,
} from "@/components/ui";
import { getNetwork, getNetworkNode } from "@/lib/bffClient";
import { useI18n } from "@/lib/i18n";
import { useRegionNames } from "@/lib/useRegionNames";
import { COUNTRY_CODES } from "@/lib/sourceRegistry";
import { formatMoney } from "@/lib/format";
import type { NetworkDetail, NetworkGraph, NetworkNode, NetworkRecord } from "@/lib/network";

function Records({ records }: { records: NetworkRecord[] }) {
  const { locale, t } = useI18n();
  const unknown = t("map.notRecorded");
  return (
    <DataTable
      caption={t("network.sources")}
      rows={records}
      rowKey={(r) => r.id}
      columns={[
        {
          key: "record",
          header: t("network.record"),
          cell: (r) => (
            <div className="space-y-2 break-words">
              <p>{r.label}</p>
              <p className="text-xs text-muted">
                {t(`network.kind.${r.kind}`)} · {r.id}
              </p>
              {r.tender_id ? (
                <a
                  className="text-accent-text underline"
                  href={`/?view=workspace&tender=${encodeURIComponent(r.tender_id)}`}
                >
                  {t("network.openTender")}
                </a>
              ) : null}
            </div>
          ),
        },
        {
          key: "data",
          header: t("network.evidence"),
          cell: (r) => (
            <div className="space-y-2 break-words">
              <p>
                {r.buyer ?? r.party_name ?? unknown} · {r.country ?? unknown}
              </p>
              {r.kind === "AWARD" || r.kind === "QUOTE" ? (
                <p>
                  {t(r.kind === "QUOTE" ? "network.unitPrice" : "network.awardValue")}:{" "}
                  {r.value !== null && r.currency ? formatMoney(r.value, r.currency, locale, { exact: true }) : unknown}{" "}
                  · {r.date ?? unknown}
                </p>
              ) : null}
              {r.winner ? (
                <p>
                  {t("network.COMPETITOR")}: {r.winner}
                </p>
              ) : null}
              {r.party_name ? (
                <>
                  <p>
                    {t("network.coverage")}: {r.coverage.join(", ") || unknown}
                  </p>
                  <p>
                    {t("network.certificates")}: {r.certificates.join(", ") || unknown}
                  </p>
                  <p className={r.missing.length ? "text-critical" : "text-muted"}>
                    {t("network.missing")}: {r.missing.join(", ") || unknown}
                  </p>
                  <StatusBadge code={r.sanctions ?? "NEEDS_REVIEW"} />
                </>
              ) : null}
            </div>
          ),
        },
      ]}
    />
  );
}

export function NetworkView() {
  const { locale, t } = useI18n();
  const name = useRegionNames(locale);
  const [filters, setFilters] = useState({ buyer: "", country: "", cpv: "" });
  const [query, setQuery] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [graph, setGraph] = useState<NetworkGraph | null>(null);
  const [failed, setFailed] = useState(false);
  const [node, setNode] = useState<NetworkNode | null>(null);
  const [detail, setDetail] = useState<NetworkDetail | null>(null);
  const [detailFailed, setDetailFailed] = useState(false);
  const [sourceIds, setSourceIds] = useState<string[] | null>(null);
  useEffect(() => {
    let active = true;
    setGraph(null);
    setFailed(false);
    setNode(null);
    getNetwork(query)
      .then((value) => {
        if (active) setGraph(value);
      })
      .catch(() => {
        if (active) setFailed(true);
      });
    return () => {
      active = false;
    };
  }, [query, attempt]);
  useEffect(() => {
    let active = true;
    setDetail(null);
    setDetailFailed(false);
    setSourceIds(null);
    if (node)
      getNetworkNode(node.id, query)
        .then((value) => {
          if (active) setDetail(value);
        })
        .catch(() => {
          if (active) setDetailFailed(true);
        });
    return () => {
      active = false;
    };
  }, [node, query]);
  const scope = `${t("map.scope")}, ${t("map.allDates")}, ${graph?.record_count ?? t("map.notRecorded")} ${t(graph?.record_count === 1 ? "map.record" : "map.records")}`;
  return (
    <div className="space-y-6" data-testid="network-view">
      <PageHeader title={t("network.title")} description={t("network.description")} />
      <Panel>
        <form
          className="flex flex-wrap items-end gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            const p = new URLSearchParams();
            for (const [k, v] of Object.entries(filters)) if (v.trim()) p.set(k, v.trim());
            setQuery(p.toString());
            setAttempt((n) => n + 1);
          }}
        >
          <Field label={t("network.BUYER")} className="min-w-0 grow basis-48">
            <Input
              value={filters.buyer}
              maxLength={200}
              onChange={(e) => setFilters({ ...filters, buyer: e.target.value })}
            />
          </Field>
          <Field label={t("network.country")} className="min-w-0 grow basis-48">
            <Select value={filters.country} onChange={(e) => setFilters({ ...filters, country: e.target.value })}>
              <option value="">{t("network.allCountries")}</option>
              {COUNTRY_CODES.map((c) => (
                <option key={c} value={c}>
                  {name(c)}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={t("network.cpv")} hint={t("network.cpvHint")}>
            <Input
              className="w-24"
              value={filters.cpv}
              pattern="[0-9]{2}|"
              maxLength={2}
              onChange={(e) => setFilters({ ...filters, cpv: e.target.value })}
            />
          </Field>
          <Button type="submit" variant="primary">
            {t("network.apply")}
          </Button>
        </form>
      </Panel>
      <Panel title={t("network.title")}>
        {failed ? (
          <EmptyState
            tone="error"
            title={t("network.failed")}
            action={<Button onClick={() => setAttempt((a) => a + 1)}>{t("network.retry")}</Button>}
          />
        ) : graph === null ? (
          <Skeleton lines={6} />
        ) : (
          <>
            {graph.truncated ? <p className="text-sm text-caution">{t("network.truncated")}</p> : null}
            {graph.nodes.length ? (
              <RelationshipGraph graph={graph} scope={scope} onSelect={setNode} />
            ) : (
              <>
                <p className="text-xs text-muted">{scope}</p>
                <EmptyState title={t("network.empty")} />
              </>
            )}
          </>
        )}
      </Panel>
      {graph ? (
        <Panel flush title={t("network.table")}>
          <DataTable
            caption={t("network.table")}
            rows={graph.nodes}
            rowKey={(r) => r.id}
            onRowClick={setNode}
            columns={[
              { key: "label", header: t("network.record"), cell: (r) => r.label },
              { key: "kind", header: t("network.type"), cell: (r) => t(`network.${r.kind}`) },
              {
                key: "count",
                header: t("network.records"),
                numeric: true,
                cell: (r) => (
                  <Button
                    onClick={(e) => {
                      e.stopPropagation();
                      setNode(r);
                    }}
                  >
                    {r.count}
                  </Button>
                ),
              },
            ]}
          />
        </Panel>
      ) : null}
      <Drawer
        open={node !== null}
        onClose={() => setNode(null)}
        title={node?.label ?? t("network.title")}
        description={node ? t(`network.${node.kind}`) : undefined}
        data-testid="network-detail"
      >
        {detailFailed ? (
          <EmptyState
            tone="error"
            title={t("network.failed")}
            action={<Button onClick={() => setNode(node ? { ...node } : null)}>{t("network.retry")}</Button>}
          />
        ) : detail === null ? (
          <Skeleton lines={4} />
        ) : (
          <div className="space-y-4">
            <p className="text-xs text-muted">{scope}</p>
            {detail.truncated ? <p className="text-caution text-sm">{t("network.truncated")}</p> : null}
            {detail.metrics.map((m, i) => (
              <div key={i} className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-sm">
                  {t(`network.metric.${m.kind}`)}
                  {m.label ? ` · ${m.label}` : m.kind === "wins_year" ? ` · ${t("map.notRecorded")}` : ""}
                </span>
                <Button
                  onClick={() => setSourceIds(m.source_ids)}
                  aria-label={`${t(`network.metric.${m.kind}`)} ${m.label ?? ""}: ${m.value}; ${t("network.sources")}`}
                >
                  {m.currency ? formatMoney(m.value, m.currency, locale, { exact: true }) : m.value}
                </Button>
              </div>
            ))}
            <Records records={detail.records} />
          </div>
        )}
      </Drawer>
      <Dialog
        open={sourceIds !== null}
        onClose={() => setSourceIds(null)}
        size="lg"
        title={t("network.sources")}
        data-testid="network-source-records"
      >
        <Records records={detail?.records.filter((r) => sourceIds?.includes(r.id)) ?? []} />
      </Dialog>
    </div>
  );
}
