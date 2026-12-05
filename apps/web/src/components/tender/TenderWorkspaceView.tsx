"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Archive, ArrowRight, Ban, CheckCircle2 } from "lucide-react";
import { AddendumDiffPanel } from "@/components/tender/AddendumDiffPanel";
import { BidFilePanel } from "@/components/tender/BidFilePanel";
import { ClauseExtractionPanel } from "@/components/tender/ClauseExtractionPanel";
import { DocumentAiToolsPanel } from "@/components/tender/DocumentAiToolsPanel";
import { DocumentHistoryPanel } from "@/components/tender/DocumentHistoryPanel";
import { DocumentQaPanel } from "@/components/tender/DocumentQaPanel";
import { ExecutiveBriefPanel } from "@/components/tender/ExecutiveBriefPanel";
import { formatDeliveryPlaces, ItemsPanel } from "@/components/tender/ItemsPanel";
import { SectorFieldsPanel } from "@/components/tender/SectorFieldsPanel";
import { AwardPanel, CheckedLine, ExternalTextLink, NoticeBadge } from "@/components/tender/NoticeFacts";
import { PipelineStepper } from "@/components/tender/PipelineStepper";
import { RemindersPanel } from "@/components/tender/RemindersPanel";
import { ShippingRequirementsPanel } from "@/components/tender/ShippingRequirementsPanel";
import { reimportedTenders } from "@/components/tender/reimported";
import { RemoveTenderDialog } from "@/components/tender/RemoveTenderDialog";
import { Button, EmptyState, PageHeader, Panel, Skeleton, StatusBadge, Tabs } from "@/components/ui";
import { BffHttpError, getBidReadiness, getTender, ocdsExportPath, restoreTender } from "@/lib/bffClient";
import { formatBuyerDeadline, formatUserDeadline } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import { codeLabel } from "@/lib/labels";
import { nextStep, type WorkspaceTab } from "@/lib/navigation";
import type { BidReadinessResponse, NoticeStatus, TenderDetail } from "@/lib/types";

interface TenderWorkspaceViewProps {
  tenderId: string;
  refreshKey: number;
  onDataChanged: () => void;
  onNavigateTab?: (tab: WorkspaceTab) => void;
  /** Called after this tender is removed from the list, before the data reloads. */
  onRemoved: () => void;
}

const NEXT_STEPS = {
  sourcing: { view: "sourcing", en: "compare suppliers", fr: "comparer les fournisseurs" },
  governance: { view: "governance", en: "get sign-offs", fr: "obtenir les validations" },
  export: { view: "governance", en: "export the bid", fr: "exporter le dossier" },
} as const;

const CLOSED_REASON: Record<Exclude<NoticeStatus, "OPEN">, { en: string; fr: string }> = {
  CANCELLED: { en: "The buyer cancelled this notice.", fr: "L'acheteur a annulé cet avis." },
  AWARDED: { en: "A contract has been awarded.", fr: "Le marché a été attribué." },
  CLOSED: { en: "The official source has closed this notice.", fr: "La source officielle a clos cet avis." },
};

export function TenderWorkspaceView({
  tenderId,
  refreshKey,
  onDataChanged,
  onNavigateTab,
  onRemoved,
}: TenderWorkspaceViewProps) {
  const { locale, t } = useI18n();
  const fr = locale === "fr";
  const [data, setData] = useState<{ readiness: BidReadinessResponse; tender: TenderDetail } | null>(null);
  const [loading, setLoading] = useState(true);
  const [errorStatus, setErrorStatus] = useState<number | null>(null);
  const [alreadyListed] = useState(() => reimportedTenders.has(tenderId));
  const [confirmingRemove, setConfirmingRemove] = useState(false);
  // The open section lives in ?wtab= so a link or a reload lands on the same tab.
  const [section, setSection] = useState<WorkspaceSection>(() => readSection());
  const openSection = (next: WorkspaceSection) => {
    setSection(next);
    const url = new URL(window.location.href);
    url.searchParams.set("wtab", next);
    window.history.replaceState(null, "", url);
  };
  const [restoring, setRestoring] = useState(false);
  const [restoreFailed, setRestoreFailed] = useState(false);

  const userTimezone = useMemo(() => {
    try {
      return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
    } catch {
      return "UTC";
    }
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      // Together: a recommendation is never shown without knowing whether bidding is still open.
      const [readiness, tender] = await Promise.all([getBidReadiness(tenderId, userTimezone), getTender(tenderId)]);
      setData({ readiness, tender });
      setErrorStatus(null);
    } catch (err: unknown) {
      setErrorStatus(err instanceof BffHttpError ? err.status : 0);
    } finally {
      setLoading(false);
    }
  }, [tenderId, userTimezone]);

  useEffect(() => {
    void load();
  }, [load, refreshKey]);

  useEffect(() => {
    if (!alreadyListed) return;
    // The re-check runs after the import response; read its result once it has had time to land.
    const timer = setTimeout(() => void load(), 5000);
    return () => {
      clearTimeout(timer);
      reimportedTenders.delete(tenderId);
    };
  }, [alreadyListed, load, tenderId]);

  const retry = (
    <Button
      variant={data ? "secondary" : "primary"}
      size={data ? "sm" : "md"}
      loading={loading}
      onClick={() => void load()}
    >
      {fr ? "Réessayer" : "Retry"}
    </Button>
  );
  const errorText =
    errorStatus === 404
      ? fr
        ? "Ce dossier n'est pas dans votre liste."
        : "This tender is not in your list."
      : fr
        ? "Le service des appels d'offres n'a pas répondu. Réessayez dans un instant."
        : "The tender service did not answer. Retry in a moment.";

  if (!data) {
    return (
      <div className="space-y-4">
        {errorStatus === null ? (
          <Panel>
            <Skeleton lines={4} className="h-10 w-full" />
          </Panel>
        ) : (
          <>
            <PageHeader title={fr ? "Dossier d'appel d'offres" : "Tender workspace"} />
            <Panel>
              <EmptyState
                tone="error"
                title={fr ? "Impossible de charger ce dossier" : "Could not load this tender"}
                description={errorText}
                action={retry}
              />
            </Panel>
          </>
        )}
      </div>
    );
  }

  const { readiness, tender } = data;
  const { deadline_summary: dl, sanctions_gate_summary: sanctions } = readiness;
  const closed = tender.notice_status === "OPEN" ? null : CLOSED_REASON[tender.notice_status];
  const screened =
    sanctions.clear_count + sanctions.needs_review_count + sanctions.flagged_count + sanctions.blocked_count;
  const unpublishedTime =
    !dl.closing_time_published || dl.warnings.some((w) => w.toUpperCase().includes("UNPUBLISHED_TIME"));
  const missing = readiness.bid_sections.flatMap((section) => section.missing_items.map((item) => ({ item, section })));
  const next = NEXT_STEPS[nextStep(readiness)];
  const sourceUrl = tender.official_source_url?.startsWith("https://") ? tender.official_source_url : null;
  const archived = Boolean(tender.archived_at);

  const restore = async () => {
    setRestoring(true);
    setRestoreFailed(false);
    try {
      await restoreTender(tenderId);
      onDataChanged();
    } catch {
      setRestoreFailed(true);
    } finally {
      setRestoring(false);
    }
  };

  const facts: Array<{ term: string; value: React.ReactNode; note?: string }> = [
    ...(closed
      ? []
      : [
          {
            term: t("readiness.recommendation"),
            value: <StatusBadge code={readiness.recommendation} data-testid="readiness-recommendation" />,
          },
        ]),
    {
      term: fr ? "Date limite chez l'acheteur" : "Buyer deadline",
      value: formatBuyerDeadline(dl, locale),
      note: dl.buyer_timezone ?? (fr ? "Fuseau non publié" : "Time zone not published"),
    },
    {
      term: fr ? "À votre heure" : "Your time",
      value: formatUserDeadline(dl, locale),
      note: dl.user_timezone,
    },
    {
      term: fr ? "Lieu de livraison" : "Delivery place",
      value: (
        <span data-testid="delivery-place">
          {formatDeliveryPlaces(tender.delivery_place, locale) ??
            (fr ? "Non publié par la source" : "Not published by the source")}
        </span>
      ),
    },
    {
      term: t("readiness.sanctionsGate"),
      value:
        screened === 0 ? (
          <StatusBadge code="PENDING" tone="neutral" label={fr ? "Pas encore contrôlé" : "Not screened yet"} />
        ) : (
          <StatusBadge code={sanctions.status} />
        ),
      note:
        screened === 0
          ? fr
            ? "Aucun fournisseur ni partenaire ajouté"
            : "No suppliers or partners added"
          : fr
            ? `Sans alerte : ${sanctions.clear_count} · à vérifier : ${sanctions.needs_review_count} · signalés ou bloqués : ${sanctions.flagged_count + sanctions.blocked_count}`
            : `${sanctions.clear_count} clear · ${sanctions.needs_review_count} to review · ${sanctions.flagged_count + sanctions.blocked_count} flagged or blocked`,
    },
  ];

  return (
    <div className="space-y-4">
      <PageHeader
        title={readiness.title}
        meta={
          <>
            <span className="font-mono [overflow-wrap:anywhere]">{readiness.external_ref}</span>
            <NoticeBadge status={tender.notice_status} testId="notice-status" />
            {readiness.is_simulated_seed ? <StatusBadge code="SIMULATED_TRIAL_SEED" /> : null}
            <span>Version {readiness.current_version_number}</span>
            <CheckedLine iso={tender.last_checked_at} />
            <a
              href={ocdsExportPath(tenderId)}
              download
              data-testid="ocds-download"
              title={t("ocds.hint")}
              className="text-accent-text hover:underline"
            >
              {t("ocds.download")}
            </a>
          </>
        }
        actions={
          onNavigateTab ? (
            <>
              {closed || archived ? null : (
                <Button variant="primary" data-testid="workspace-next-step" onClick={() => onNavigateTab(next.view)}>
                  {fr ? "Étape suivante : " : "Next step: "}
                  {next[locale]}
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </Button>
              )}
              <Button variant="ghost" data-testid="find-more-tenders" onClick={() => onNavigateTab("search")}>
                {fr ? "Trouver d'autres appels d'offres" : "Find more tenders"}
              </Button>
            </>
          ) : undefined
        }
      />

      {errorStatus !== null ? (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-critical/30 bg-critical/10 px-4 py-3 text-sm text-critical"
        >
          <span>
            {fr
              ? "Actualisation impossible ; valeurs précédentes affichées. "
              : "Could not refresh; showing the earlier values. "}
            {errorText}
          </span>
          {retry}
        </div>
      ) : null}

      {archived ? (
        <div
          data-testid="tender-archived"
          className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-caution/30 bg-caution/10 px-4 py-3 text-sm text-caution"
        >
          <div className="flex min-w-0 basis-64 grow items-start gap-3">
            <Archive className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <div className="min-w-0">
              <p className="font-semibold">{fr ? "Retiré de votre liste" : "Removed from your list"}</p>
              <p>
                {fr
                  ? "L'historique et les validations sont conservés. Restaurez-le pour exporter le dossier."
                  : "History and approvals are kept. Restore it to export the bid."}
              </p>
              {restoreFailed ? (
                <p role="alert" className="font-medium text-critical">
                  {fr ? "La restauration a échoué. Réessayez." : "Could not restore it. Try again."}
                </p>
              ) : null}
            </div>
          </div>
          <Button size="sm" data-testid="tender-restore-btn" loading={restoring} onClick={() => void restore()}>
            {fr ? "Restaurer" : "Restore"}
          </Button>
        </div>
      ) : null}

      {alreadyListed && !archived ? (
        <div
          role="status"
          data-testid="already-imported"
          className="flex items-start gap-3 rounded-lg border border-border-strong bg-surface-raised px-4 py-3 text-sm text-foreground"
        >
          <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-success" aria-hidden="true" />
          <span>
            {fr
              ? "Déjà dans votre liste — vérifié auprès de la source officielle."
              : "Already in your list — checked against the official source."}
          </span>
        </div>
      ) : null}

      {closed ? (
        <div
          data-testid="bidding-closed"
          className="flex items-start gap-3 rounded-lg border border-caution/30 bg-caution/10 px-4 py-3 text-sm text-caution"
        >
          <Ban className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <div className="min-w-0">
            <p className="font-semibold">{fr ? "Les offres sont closes" : "Bidding is closed"}</p>
            <p>
              {closed[locale]} {fr ? "Le dossier ne peut plus être exporté." : "The bid can no longer be exported."}
            </p>
          </div>
        </div>
      ) : null}

      {tender.notice_status === "AWARDED" ? <AwardPanel tender={tender} /> : null}

      <Tabs
        label={fr ? "Sections de l'appel d'offres" : "Tender sections"}
        value={section}
        onChange={openSection}
        items={SECTIONS.map((id) => ({
          id,
          label: SECTION_LABELS[id][fr ? "fr" : "en"],
          testId: `workspace-tab-${id}`,
        }))}
      >
        {section === "overview" ? (
          <div className="space-y-6">
            <Panel title={t("readiness.title")}>
              <dl className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
                {facts.map((fact) => (
                  <div key={fact.term} className="min-w-0">
                    <dt className="text-xs text-muted">{fact.term}</dt>
                    <dd className="mt-1 text-sm font-medium text-foreground tabular-nums">{fact.value}</dd>
                    {fact.note ? (
                      <dd className="mt-1 text-xs text-muted [overflow-wrap:anywhere]">{fact.note}</dd>
                    ) : null}
                  </div>
                ))}
              </dl>
              {unpublishedTime && !closed ? (
                <div
                  role="alert"
                  className="mt-4 flex flex-wrap items-start gap-2 border-t border-border pt-4 text-sm text-secondary"
                >
                  <StatusBadge code="UNPUBLISHED_TIME" />
                  <p className="min-w-0 basis-64 grow">
                    {fr
                      ? "L'avis ne donne pas l'heure exacte de clôture. Vérifiez-la auprès de l'acheteur avant de soumettre."
                      : "The notice gives no exact closing time. Confirm it with the buyer before submitting."}
                  </p>
                </div>
              ) : null}
            </Panel>

            {missing.length > 0 ? (
              <Panel flush title={fr ? "Éléments manquants" : "Missing documents"}>
                <ul className="divide-y divide-border">
                  {missing.map(({ item, section }) => (
                    <li
                      key={`${section.id}-${item}`}
                      className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 sm:px-6"
                    >
                      <div className="min-w-0 basis-64 grow">
                        <p className="text-sm text-foreground [overflow-wrap:anywhere]">{item}</p>
                        <p className="text-xs text-muted">{codeLabel(section.section_key, locale)}</p>
                      </div>
                      {onNavigateTab ? (
                        <Button variant="ghost" size="sm" onClick={() => onNavigateTab("governance")}>
                          {fr ? "Voir la validation" : "Go to sign-off"}
                          <ArrowRight className="h-4 w-4" aria-hidden="true" />
                        </Button>
                      ) : null}
                    </li>
                  ))}
                </ul>
              </Panel>
            ) : null}
            {closed || archived ? null : <RemindersPanel tenderId={tenderId} refreshKey={refreshKey} />}
            <PipelineStepper readiness={readiness} />

            {readiness.is_simulated_seed ? (
              <AddendumDiffPanel
                tenderId={tenderId}
                currentVersionNumber={readiness.current_version_number}
                refreshKey={refreshKey}
                userTimezone={userTimezone}
                onIngestSuccess={onDataChanged}
              />
            ) : (
              <Panel title={t("addenda.title")}>
                <p className="max-w-[70ch] text-sm text-secondary">
                  {fr
                    ? "Un changement trouvé lors d'une nouvelle vérification crée une nouvelle version. Confirmez toujours les détails sur l'avis officiel."
                    : "A change found when the tender is re-checked is recorded as a new version. Always confirm details on the official notice."}
                </p>
                {sourceUrl ? (
                  <p className="mt-2 text-sm">
                    <ExternalTextLink href={sourceUrl}>{fr ? "Avis officiel" : "Official notice"}</ExternalTextLink>
                  </p>
                ) : null}
              </Panel>
            )}
          </div>
        ) : null}
        {section === "items" ? (
          <div className="space-y-6">
            <ItemsPanel tenderId={tenderId} refreshKey={refreshKey} onDataChanged={onDataChanged} />
            <SectorFieldsPanel tenderId={tenderId} refreshKey={refreshKey} onDataChanged={onDataChanged} />
          </div>
        ) : null}
        {section === "documents" ? (
          <div className="space-y-6">
            <DocumentHistoryPanel tenderId={tenderId} refreshKey={refreshKey} onDataChanged={onDataChanged} />
            {archived ? null : (
              <>
                <DocumentQaPanel tenderId={tenderId} />
                <ClauseExtractionPanel tenderId={tenderId} />
                <DocumentAiToolsPanel tenderId={tenderId} />
              </>
            )}
          </div>
        ) : null}
        {section === "shipping" ? <ShippingRequirementsPanel tenderId={tenderId} refreshKey={refreshKey} /> : null}
        {section === "bid" ? <BidFilePanel tenderId={tenderId} refreshKey={refreshKey} /> : null}
        {section === "brief" ? (
          archived ? null : (
            <ExecutiveBriefPanel
              tenderId={tenderId}
              buyerCountry={tender.buyer_country}
              refreshKey={refreshKey}
              onDataChanged={onDataChanged}
            />
          )
        ) : null}
      </Tabs>

      {/* At the foot of the page, far from the primary action in the header. */}
      {archived ? null : (
        <div className="flex justify-end border-t border-border pt-4">
          <Button variant="ghost" size="sm" data-testid="tender-remove-btn" onClick={() => setConfirmingRemove(true)}>
            <Archive className="h-4 w-4" aria-hidden="true" />
            {fr ? "Retirer de la liste" : "Remove from list"}
          </Button>
        </div>
      )}

      {confirmingRemove ? (
        <RemoveTenderDialog
          tender={{ id: tenderId, title: readiness.title }}
          onClose={() => setConfirmingRemove(false)}
          onRemoved={() => {
            setConfirmingRemove(false);
            onRemoved();
            onDataChanged();
          }}
        />
      ) : null}
    </div>
  );
}

const SECTIONS = ["overview", "items", "documents", "shipping", "bid", "brief"] as const;
type WorkspaceSection = (typeof SECTIONS)[number];
const SECTION_LABELS: Record<WorkspaceSection, { en: string; fr: string }> = {
  overview: { en: "Overview", fr: "Vue d'ensemble" },
  items: { en: "Items & figures", fr: "Articles et chiffres" },
  documents: { en: "Documents & AI", fr: "Documents et IA" },
  shipping: { en: "Suppliers & shipping", fr: "Fournisseurs et transport" },
  bid: { en: "Bid file", fr: "Dossier d'offre" },
  brief: { en: "Executive brief", fr: "Note de synthèse" },
};

function readSection(): WorkspaceSection {
  if (typeof window === "undefined") return "overview";
  const value = new URLSearchParams(window.location.search).get("wtab");
  return SECTIONS.find((id) => id === value) ?? "overview";
}
