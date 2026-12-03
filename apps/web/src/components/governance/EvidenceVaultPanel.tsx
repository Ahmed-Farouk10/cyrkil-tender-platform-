"use client";

import { useCallback, useEffect, useState } from "react";
import { RefreshCw } from "lucide-react";
import { Button, EmptyState, Panel, Skeleton, StatusBadge } from "@/components/ui";
import { BffHttpError, getTenderAuditLog, verifyTenderAuditLog } from "@/lib/bffClient";
import { formatReadableDate } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import { codeLabel } from "@/lib/labels";
import type { AuditLogItem, AuditVerifyResponse, Locale } from "@/lib/types";

interface EvidenceVaultPanelProps {
  tenderId: string;
  refreshKey: number;
}

function extractActorName(ev: AuditLogItem): string | null {
  const rationale = ev.payload_json?.rationale;
  if (typeof rationale === "string") {
    const match = rationale.match(/^([^(]+?)\s*\(/);
    if (match?.[1]?.trim()) return match[1].trim();
  }
  const actorName = ev.payload_json?.actor_name;
  if (typeof actorName === "string" && actorName.trim()) return actorName.trim();
  return null;
}

function describeAuditEvent(ev: AuditLogItem, locale: Locale): string {
  const fr = locale === "fr";
  const actor = extractActorName(ev);
  const sectionKey =
    typeof ev.payload_json?.section_key === "string"
      ? codeLabel(ev.payload_json.section_key, locale)
      : null;

  switch (ev.action) {
    case "BID_SECTION_APPROVED":
      if (actor && sectionKey) {
        return fr ? `${actor} a approuvé ${sectionKey}` : `${actor} approved ${sectionKey}`;
      }
      return fr ? `Section ${sectionKey ?? "de l'offre"} approuvée` : `Approved ${sectionKey ?? "bid section"}`;
    case "BID_SECTION_TRANSITIONED": {
      const toStatus =
        typeof ev.payload_json?.to_status === "string"
          ? codeLabel(ev.payload_json.to_status, locale)
          : null;
      if (actor && sectionKey && toStatus) {
        return fr
          ? `${actor} a passé ${sectionKey} à « ${toStatus} »`
          : `${actor} moved ${sectionKey} to ${toStatus}`;
      }
      return fr ? "Statut d'une section modifié" : "Bid section status updated";
    }
    case "BID_EXPORTED": {
      const ver = ev.payload_json?.tender_version_number;
      const verText = typeof ver === "number" ? ` (v${ver})` : "";
      return actor
        ? fr
          ? `${actor} a exporté le dossier officiel${verText}`
          : `${actor} exported the official bid package${verText}`
        : fr
          ? `Dossier officiel exporté${verText}`
          : `Official bid package exported${verText}`;
    }
    case "ADDENDUM_INGESTED":
      return fr ? "Additif officiel appliqué" : "Official addendum applied";
    case "ADDENDUM_IMPACT_PROPAGATED":
      return fr
        ? "Impact de l'additif propagé aux sections et fournisseurs"
        : "Addendum impact propagated to sections and suppliers";
    case "SUPPLIER_QUALIFIED":
      return fr ? "Fournisseur évalué pour cet appel d'offres" : "Supplier evaluated for this tender";
    case "PARTNER_ADDED":
      return fr ? "Partenaire local ajouté à l'appel d'offres" : "Local partner added to this tender";
    case "TENDER_IMPORTED_LIVE":
      return fr ? "Appel d'offres importé depuis la source officielle" : "Tender imported from official source";
    case "TENDER_INGESTED":
      return fr ? "Appel d'offres initial enregistré" : "Initial tender record ingested";
    case "NEW_VERSION":
      return fr ? "Nouvelle version publiée à la source officielle" : "New version published at official source";
    case "TENDER_NOTICE_CANCELLED":
      return fr ? "Avis annulé à la source officielle" : "Notice cancelled at official source";
    case "TENDER_NOTICE_AWARDED":
      return fr ? "Marché attribué à la source officielle" : "Contract awarded at official source";
    case "TENDER_NOTICE_CLOSED":
      return fr ? "Avis clos à la source officielle" : "Notice closed at official source";
    case "TENDER_AWARD_UPDATED":
      return fr ? "Détails d'attribution mis à jour" : "Award details updated";
    default:
      return codeLabel(ev.action, locale);
  }
}

export function EvidenceVaultPanel({
  tenderId,
  refreshKey,
}: EvidenceVaultPanelProps) {
  const { locale, t } = useI18n();
  const [events, setEvents] = useState<AuditLogItem[]>([]);
  const [verifyResult, setVerifyResult] = useState<AuditVerifyResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [verifying, setVerifying] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadAuditLog = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await getTenderAuditLog(tenderId);
      setEvents(res.events);
    } catch (err) {
      setError(err instanceof BffHttpError ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [tenderId]);

  useEffect(() => {
    void loadAuditLog();
  }, [loadAuditLog, refreshKey]);

  async function handleVerifyChain() {
    setVerifying(true);
    setError(null);
    try {
      const res = await verifyTenderAuditLog(tenderId);
      setVerifyResult(res);
    } catch (err) {
      setError(err instanceof BffHttpError ? err.message : String(err));
    } finally {
      setVerifying(false);
    }
  }

  return (
    <Panel
      data-testid="evidence-vault-panel"
      title={t("audit.title")}
      description={
        locale === "fr"
          ? `Historique de chaque modification (${events.length}). Vérifiez qu'il n'a pas été altéré.`
          : `History of every change (${events.length}). Check it has not been altered.`
      }
      actions={
        <>
          <Button size="sm" loading={loading} onClick={() => void loadAuditLog()}>
            <RefreshCw className="h-4 w-4 motion-safe:animate-none" aria-hidden="true" />
            {t("common.refresh")}
          </Button>
          <Button
            size="sm"
            variant="secondary"
            loading={verifying}
            data-testid="verify-chain-btn"
            onClick={() => void handleVerifyChain()}
          >
            {t("audit.verifyBtn")}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        {verifyResult ? (
          <div
            data-testid={verifyResult.valid ? "chain-verified-badge" : "chain-broken-badge"}
            className={`space-y-2 rounded-lg border p-4 text-sm ${
              verifyResult.valid
                ? "border-success/30 bg-success/10 text-success"
                : "border-critical/30 bg-critical/10 text-critical"
            }`}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <StatusBadge
                  code={verifyResult.valid ? "VERIFIED" : "FAILED"}
                  label={verifyResult.valid ? t("audit.chainValid") : t("audit.chainInvalid")}
                />
                <span className="text-xs tabular-nums">
                  {locale === "fr"
                    ? `${verifyResult.event_count} événement(s) vérifié(s)`
                    : `${verifyResult.event_count} event(s) checked`}
                </span>
                <span className="sr-only">
                  valid={verifyResult.valid ? "True" : "False"}
                </span>
              </div>
            </div>
            <details className="text-xs">
              <summary className="cursor-pointer font-medium">
                {locale === "fr" ? "Détails techniques" : "Technical details"}
              </summary>
              <div className="mt-2 font-mono break-all text-secondary">
                latest_hash: {verifyResult.latest_hash}
              </div>
            </details>
          </div>
        ) : null}

        {error ? (
          <EmptyState
            tone="error"
            title={locale === "fr" ? "Impossible de charger l'historique" : "Could not load history"}
            description={error}
            action={
              <Button onClick={() => void loadAuditLog()}>
                {locale === "fr" ? "Réessayer" : "Retry"}
              </Button>
            }
          />
        ) : loading && events.length === 0 ? (
          <Skeleton lines={4} />
        ) : events.length === 0 ? (
          <EmptyState
            title={locale === "fr" ? "Aucun événement enregistré" : "No events recorded yet"}
          />
        ) : (
          <ul className="divide-y divide-border rounded-md border border-border">
            {events.map((ev) => (
              <li key={ev.id} className="space-y-2 p-4 text-sm">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <span className="font-medium text-foreground">
                    {describeAuditEvent(ev, locale)}
                  </span>
                  <span className="text-xs tabular-nums text-muted">
                    {formatReadableDate(ev.created_at, { locale })}
                  </span>
                </div>
                <details className="text-xs text-muted">
                  <summary className="cursor-pointer">
                    {locale === "fr" ? "Détails techniques" : "Technical details"}
                  </summary>
                  <div className="mt-2 space-y-1 font-mono text-xs text-secondary">
                    <div>
                      {ev.action} · {ev.entity_type} · {ev.entity_id}
                    </div>
                    <div className="break-all">actor_id: {ev.actor_id}</div>
                    <div className="break-all">prev_hash: {ev.prev_hash}</div>
                    <div className="break-all">record_hash: {ev.record_hash}</div>
                  </div>
                </details>
              </li>
            ))}
          </ul>
        )}
      </div>
    </Panel>
  );
}
