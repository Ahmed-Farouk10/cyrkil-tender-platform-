"use client";

import { useEffect, useState } from "react";
import { AddCompanyDialog } from "@/components/company/AddCompanyDialog";
import { BidOutcomesPanel } from "@/components/company/BidOutcomesPanel";
import { CompanyDossier } from "@/components/company/CompanyDossier";
import { GleifPanel } from "@/components/company/GleifPanel";
import { Button, EmptyState, Field, Input, PageHeader, Panel, Skeleton, Tabs } from "@/components/ui";
import { listOrganisations } from "@/lib/bffClient";
import { useI18n } from "@/lib/i18n";
import type { OrganisationKind, OrganisationListItem } from "@/lib/types";

type CompaniesTab = "companies" | "outcomes";

export interface CompaniesViewProps {
  /** "own" opens our company's file when it exists. */
  focus?: string | null;
}

/** Our company, the companies we follow, their dossiers, and our bid outcomes. */
export function CompaniesView({ focus = null }: CompaniesViewProps) {
  const { t } = useI18n();
  const [tab, setTab] = useState<CompaniesTab>("companies");
  const [items, setItems] = useState<OrganisationListItem[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [retry, setRetry] = useState(0);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);
  const [query, setQuery] = useState("");
  const [adding, setAdding] = useState<OrganisationKind | null>(null);

  useEffect(() => {
    let alive = true;
    setFailed(false);
    listOrganisations()
      .then((res) => {
        if (alive) setItems(res.items);
      })
      .catch(() => {
        if (alive) setFailed(true);
      });
    return () => {
      alive = false;
    };
  }, [refreshKey, retry]);

  useEffect(() => {
    if (!items || selectedId || focus !== "own") return;
    const own = items.find((item) => item.kind === "OWN");
    if (own) setSelectedId(own.id);
  }, [items, focus, selectedId]);

  const changed = () => setRefreshKey((n) => n + 1);

  if (failed) {
    return (
      <EmptyState
        tone="error"
        title={t("company.loadFailed")}
        action={
          <Button variant="secondary" onClick={() => setRetry((n) => n + 1)}>
            {t("company.retry")}
          </Button>
        }
      />
    );
  }
  if (!items) return <Skeleton lines={8} />;

  const own = items.find((item) => item.kind === "OWN") ?? null;
  const needle = query.trim().toLowerCase();
  const others = items.filter(
    (item) => item.kind !== "OWN" && (needle === "" || (item.name ?? "").toLowerCase().includes(needle))
  );

  return (
    <div className="space-y-6" data-testid="companies-view">
      <PageHeader title={t("company.page.title")} description={t("company.page.hint")} />

      <Tabs
        label={t("company.tabs.label")}
        items={[
          { id: "companies", label: t("company.tabs.companies"), testId: "companies-tab" },
          { id: "outcomes", label: t("company.tabs.outcomes"), testId: "outcomes-tab" },
        ]}
        value={tab}
        onChange={setTab}
      >
        {tab === "companies" ? (
          <div className="grid gap-6 lg:grid-cols-[minmax(0,22rem)_minmax(0,1fr)]">
            <div className="min-w-0 space-y-6">
              <Panel title={t("company.own.title")} data-testid="own-company">
                {own ? (
                  <CompanyRow item={own} selected={selectedId === own.id} onSelect={() => setSelectedId(own.id)} />
                ) : (
                  <div className="space-y-3">
                    <p className="text-sm text-muted">{t("company.own.none")}</p>
                    <Button size="sm" variant="secondary" onClick={() => setAdding("OWN")} data-testid="add-own-company">
                      {t("company.own.add")}
                    </Button>
                  </div>
                )}
              </Panel>

              <Panel
                title={t("company.list.title")}
                actions={
                  <Button size="sm" variant="secondary" onClick={() => setAdding("COMPETITOR")} data-testid="add-company">
                    {t("company.add.button")}
                  </Button>
                }
              >
                <Field label={t("company.list.search")}>
                  <Input
                    type="search"
                    value={query}
                    maxLength={120}
                    onChange={(event) => setQuery(event.target.value)}
                    data-testid="company-search"
                  />
                </Field>
                {others.length === 0 ? (
                  <p className="mt-3 text-sm text-muted">
                    {items.length - (own ? 1 : 0) === 0 ? t("company.list.empty") : t("company.list.noMatch")}
                  </p>
                ) : (
                  <ul className="mt-3 divide-y divide-border">
                    {others.map((item) => (
                      <li key={item.id}>
                        <CompanyRow item={item} selected={selectedId === item.id} onSelect={() => setSelectedId(item.id)} />
                      </li>
                    ))}
                  </ul>
                )}
              </Panel>

              <GleifPanel
                onImported={(organisationId) => {
                  setSelectedId(organisationId);
                  changed();
                }}
              />
            </div>

            <div className="min-w-0">
              {selectedId ? (
                <CompanyDossier key={selectedId} organisationId={selectedId} onChanged={changed} />
              ) : (
                <EmptyState title={t("company.pick")} />
              )}
            </div>
          </div>
        ) : (
          <BidOutcomesPanel refreshKey={refreshKey} />
        )}
      </Tabs>

      <AddCompanyDialog
        open={adding !== null}
        initialKind={adding ?? "COMPETITOR"}
        onClose={() => setAdding(null)}
        onCreated={(organisationId) => {
          setAdding(null);
          setSelectedId(organisationId);
          changed();
        }}
      />
    </div>
  );
}

function CompanyRow({
  item,
  selected,
  onSelect,
}: {
  item: OrganisationListItem;
  selected: boolean;
  onSelect: () => void;
}) {
  const { t } = useI18n();
  return (
    <button
      type="button"
      onClick={onSelect}
      aria-pressed={selected}
      data-testid={`company-row-${item.id}`}
      className={
        "flex w-full min-w-0 cursor-pointer flex-col gap-0.5 rounded-md px-3 py-2 text-left transition-colors " +
        (selected ? "bg-surface-raised text-foreground" : "text-secondary hover:bg-surface-raised")
      }
    >
      <span className="break-words text-sm font-medium text-foreground">{item.name ?? t("provenance.notRecorded")}</span>
      <span className="text-xs text-muted">
        {t(`company.kind.${item.kind}`)} · {item.country ?? t("provenance.notRecorded")}
        {item.linked ? ` · ${t("company.linkedYes")}` : ""}
      </span>
    </button>
  );
}
