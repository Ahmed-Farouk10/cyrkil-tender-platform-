"use client";

import { useCallback, useEffect, useState } from "react";
import { Check, CheckCircle2, Copy, Download, FileJson } from "lucide-react";
import { Button, Panel, Skeleton, StatusBadge } from "@/components/ui";
import {
  BffHttpError,
  compareSuppliers,
  exportBidPackage,
  getBidReadiness,
  listBidSections,
} from "@/lib/bffClient";
import { formatReadableDate } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import { codeLabel, roleDeniedMessage } from "@/lib/labels";
import type {
  BidReadinessResponse,
  BidSectionItem,
  DemoActor,
  DraftPreviewResponse,
  ExportBlockedDetail,
  ExportSuccessResponse,
  Locale,
  SupplierComparisonItem,
  TenderSummaryItem,
} from "@/lib/types";

interface ExportLockGateProps {
  tenderId: string;
  activeTender?: TenderSummaryItem;
  actor?: DemoActor;
  refreshKey: number;
  onDataChanged: () => void;
}

function isExportBlockedDetail(detail: unknown): detail is ExportBlockedDetail {
  return (
    typeof detail === "object" &&
    detail !== null &&
    "code" in detail &&
    typeof (detail as { code?: unknown }).code === "string" &&
    Array.isArray((detail as { blocking_sections?: unknown }).blocking_sections)
  );
}

function looksLikeJson(text: string): boolean {
  const trimmed = text.trim();
  return (
    (trimmed.startsWith("{") && trimmed.endsWith("}")) ||
    (trimmed.startsWith("[") && trimmed.endsWith("]"))
  );
}

function formatExportError(err: unknown, locale: Locale): string {
  if (err instanceof BffHttpError) {
    const denied = roleDeniedMessage(err.detail, locale);
    if (denied) return denied;
    const detailCode =
      typeof err.detail === "object" && err.detail !== null && "code" in err.detail
        ? (err.detail as { code?: unknown }).code
        : null;
    if (detailCode === "TENDER_ARCHIVED") {
      return locale === "fr"
        ? "Cet appel d'offres a été retiré de votre liste. Restaurez-le pour exporter le dossier."
        : "This tender was removed from your list. Restore it to export the bid.";
    }
    if (detailCode === "TENDER_NOT_OPEN") {
      return locale === "fr"
        ? "Cet appel d'offres est annulé, attribué ou clos à sa source officielle ; aucune offre ne peut être exportée."
        : "This tender is cancelled / awarded / closed at its official source; no bid can be exported.";
    }
    if (detailCode === "STALE_VERSION_APPROVAL_BLOCKED") {
      return codeLabel("STALE_VERSION_APPROVAL_BLOCKED", locale);
    }
    const msg = err.message?.trim() ?? "";
    if (err.status === 404) {
      return locale === "fr"
        ? "Appel d'offres ou version active introuvable (HTTP 404)."
        : "Tender or active version not found (HTTP 404).";
    }
    if (err.status >= 500) {
      return locale === "fr"
        ? `Erreur serveur lors de l'export (HTTP ${err.status}). Veuillez réessayer.`
        : `Server error during export (HTTP ${err.status}). Please try again.`;
    }
    if (msg && !looksLikeJson(msg)) {
      return msg;
    }
    return locale === "fr"
      ? `Échec de l'export (HTTP ${err.status}).`
      : `Export request failed (HTTP ${err.status}).`;
  }
  if (err instanceof Error && err.message && !looksLikeJson(err.message)) {
    return err.message;
  }
  return locale === "fr"
    ? "Une erreur inattendue est survenue lors de l'export."
    : "An unexpected error occurred during export.";
}

export function ExportLockGate({
  tenderId,
  activeTender,
  actor,
  refreshKey,
  onDataChanged,
}: ExportLockGateProps) {
  const { locale, t } = useI18n();
  const [sections, setSections] = useState<BidSectionItem[]>([]);
  const [suppliers, setSuppliers] = useState<SupplierComparisonItem[]>([]);
  const [readiness, setReadiness] = useState<BidReadinessResponse | null>(null);
  const [loadingChecklist, setLoadingChecklist] = useState(true);

  const [loadingOfficial, setLoadingOfficial] = useState(false);
  const [loadingPreview, setLoadingPreview] = useState(false);
  const [downloading, setDownloading] = useState<"md" | "json" | null>(null);
  const [copiedSha, setCopiedSha] = useState(false);
  const [exportedAt, setExportedAt] = useState<string | null>(null);
  const [blocked, setBlocked] = useState<ExportBlockedDetail | null>(null);
  const [success, setSuccess] = useState<ExportSuccessResponse | null>(null);
  const [preview, setPreview] = useState<DraftPreviewResponse | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadChecklist = useCallback(async () => {
    setLoadingChecklist(true);
    try {
      const tz =
        typeof Intl !== "undefined"
          ? Intl.DateTimeFormat().resolvedOptions().timeZone
          : "UTC";
      const [secRes, supRes, readyRes] = await Promise.all([
        listBidSections(tenderId),
        compareSuppliers(tenderId),
        getBidReadiness(tenderId, tz),
      ]);
      setSections(secRes.sections);
      setSuppliers(supRes.items);
      setReadiness(readyRes);
    } catch {
      // Checklist failure does not block server-side export check
    } finally {
      setLoadingChecklist(false);
    }
  }, [tenderId]);

  useEffect(() => {
    void loadChecklist();
  }, [loadChecklist, refreshKey]);

  const unapprovedSections = sections.filter((s) => s.status !== "APPROVED");
  const missingDocs = readiness?.missing_documents ?? [];
  const nonCompliantSuppliers = suppliers.filter((s) => s.compliance_status !== "COMPLIANT");
  const compliantCount = suppliers.filter((s) => s.compliance_status === "COMPLIANT").length;
  const isSignatory = !actor || actor.role === "AUTHORIZED_SIGNATORY";
  const tenderClosed =
    activeTender?.status === "CANCELLED" ||
    activeTender?.status === "CLOSED" ||
    activeTender?.status === "AWARDED";

  const blockers: string[] = [];
  if (activeTender?.archived_at) {
    blockers.push(
      locale === "fr"
        ? "Cet appel d'offres a été retiré de votre liste."
        : "This tender was removed from your list."
    );
  }
  if (tenderClosed) {
    blockers.push(
      locale === "fr"
        ? "Cet appel d'offres n'est plus ouvert à sa source officielle."
        : "This tender is no longer open at its official source."
    );
  }
  if (unapprovedSections.length > 0) {
    blockers.push(
      locale === "fr"
        ? `${unapprovedSections.length} section(s) non approuvée(s)`
        : `${unapprovedSections.length} unapproved section(s)`
    );
  }
  if (missingDocs.length > 0) {
    blockers.push(
      locale === "fr"
        ? `${missingDocs.length} document(s) manquant(s)`
        : `${missingDocs.length} missing document(s)`
    );
  }
  if (compliantCount < 1) {
    blockers.push(
      locale === "fr"
        ? "Aucun fournisseur conforme qualifié"
        : "No compliant supplier qualified"
    );
  }
  if (!isSignatory && actor) {
    blockers.push(
      locale === "fr"
        ? `Réservé au signataire habilité (rôle actuel : ${codeLabel(actor.role, locale)})`
        : `Authorized signatory required (current role: ${codeLabel(actor.role, locale)})`
    );
  }

  const readyToExport = !loadingChecklist && blockers.length === 0;
  const blockReason = blockers[0] ?? null;

  async function handleOfficialExport() {
    setLoadingOfficial(true);
    setBlocked(null);
    setSuccess(null);
    setError(null);
    try {
      const res = await exportBidPackage(tenderId, false);
      if (res.submittable) {
        setSuccess(res);
        setExportedAt(new Date().toISOString());
        onDataChanged();
      } else {
        setError(
          locale === "fr"
            ? "L'export officiel n'est pas soumissionnable."
            : "Official export is not submittable."
        );
      }
    } catch (err) {
      if (err instanceof BffHttpError && err.status === 409 && isExportBlockedDetail(err.detail)) {
        setBlocked(err.detail);
      } else {
        setError(formatExportError(err, locale));
      }
    } finally {
      setLoadingOfficial(false);
    }
  }

  async function handleCopySha(sha: string) {
    try {
      await navigator.clipboard.writeText(sha);
      setCopiedSha(true);
      setTimeout(() => setCopiedSha(false), 2000);
    } catch {
      // Clipboard unavailable
    }
  }

  function triggerDownload(filename: string, content: string, mimeType: string) {
    const blob = new Blob([content], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  }

  async function handleDownloadDossier(format: "md" | "json") {
    if (!success) return;
    setDownloading(format);
    try {
      const tz =
        typeof Intl !== "undefined"
          ? Intl.DateTimeFormat().resolvedOptions().timeZone
          : "UTC";
      const [readyData, supData, secData] = await Promise.all([
        getBidReadiness(tenderId, tz),
        compareSuppliers(tenderId),
        listBidSections(tenderId),
      ]);
      const refSlug = readyData.external_ref.replace(/[^a-zA-Z0-9_-]/g, "_");
      const summaryTitle =
        locale === "fr"
          ? "Résumé de travail — pas le dossier scellé"
          : "Working summary — not the sealed package";
      const exportedBy = actor
        ? `${actor.name} (${actor.title})`
        : locale === "fr"
          ? "Validation humaine habilitée"
          : "Authorized Human Sign-Off";

      if (format === "json") {
        const manifest = {
          title: summaryTitle,
          generated_by: "CYRKIL Tender Intelligence Platform",
          exported_at: exportedAt ?? new Date().toISOString(),
          exported_by: exportedBy,
          tender: {
            id: readyData.tender_id,
            external_ref: readyData.external_ref,
            title: readyData.title,
            version_number: success.tender_version_number,
            recommendation: readyData.recommendation,
            deadline_summary: readyData.deadline_summary,
          },
          suppliers: supData.items.map((s) => ({
            legal_name: s.legal_name,
            role: s.supplier_role,
            origin_country: s.origin_country,
            compliance_status: s.compliance_status,
            sanctions_screening_status: s.sanctions_screening_status,
            certificates: s.certificates.map((c) => c.cert_code),
          })),
          bid_sections: secData.sections.map((sec) => ({
            section_key: sec.section_key,
            status: sec.status,
            version: sec.version,
            assigned_reviewer_name: sec.assigned_reviewer_name,
          })),
        };
        triggerDownload(
          `CYRKIL_${refSlug}_v${success.tender_version_number}_working_summary.json`,
          JSON.stringify(manifest, null, 2),
          "application/json;charset=utf-8"
        );
      } else {
        const noneLabel = locale === "fr" ? "Aucun" : "None";
        const supplierLines = supData.items
          .map((s) =>
            locale === "fr"
              ? `- **${s.legal_name}** (${s.supplier_role} · ${s.origin_country}) — Conformité : \`${s.compliance_status}\` | Sanctions : \`${s.sanctions_screening_status}\` | Certificats : ${s.certificates.map((c) => c.cert_code).join(", ") || noneLabel}`
              : `- **${s.legal_name}** (${s.supplier_role} · ${s.origin_country}) — Compliance: \`${s.compliance_status}\` | Sanctions: \`${s.sanctions_screening_status}\` | Certs: ${s.certificates.map((c) => c.cert_code).join(", ") || noneLabel}`
          )
          .join("\n");
        const sectionLines = secData.sections
          .map((sec) =>
            locale === "fr"
              ? `- **${codeLabel(sec.section_key, "fr")}** (${sec.section_key}, v${sec.version}) — Statut : \`${sec.status}\` | Réviseur : ${sec.assigned_reviewer_name ?? "Assigné"}`
              : `- **${codeLabel(sec.section_key, "en")}** (${sec.section_key}, v${sec.version}) — Status: \`${sec.status}\` | Reviewer: ${sec.assigned_reviewer_name ?? "Assigned"}`
          )
          .join("\n");

        const seeNotice =
          locale === "fr" ? "Voir avis officiel" : "See official notice";
        const md =
          locale === "fr"
            ? [
                `# ${summaryTitle}`,
                ``,
                `- **Référence appel d'offres :** ${readyData.external_ref}`,
                `- **Intitulé :** ${readyData.title}`,
                `- **Version :** v${success.tender_version_number}`,
                `- **Recommandation :** ${codeLabel(readyData.recommendation, "fr")} (${readyData.recommendation})`,
                `- **Exporté par :** ${exportedBy}`,
                `- **Horodatage :** ${exportedAt ?? new Date().toISOString()}`,
                ``,
                `## Échéances`,
                `- **Fuseau acheteur (${readyData.deadline_summary.buyer_timezone ?? "NON PUBLIÉ"}) :** ${readyData.deadline_summary.closing_at_buyer_tz ?? readyData.deadline_summary.closing_at_utc ?? seeNotice}`,
                `- **Fuseau local (${readyData.deadline_summary.user_timezone}) :** ${readyData.deadline_summary.closing_at_user_tz ?? readyData.deadline_summary.closing_at_utc ?? seeNotice}`,
                ``,
                `## Fournisseurs qualifiés (${supData.items.length})`,
                supplierLines || `- ${noneLabel}`,
                ``,
                `## Sections de l'offre (${secData.sections.length})`,
                sectionLines || `- ${noneLabel}`,
                ``,
              ].join("\n")
            : [
                `# ${summaryTitle}`,
                ``,
                `- **Tender Reference:** ${readyData.external_ref}`,
                `- **Title:** ${readyData.title}`,
                `- **Tender Version:** v${success.tender_version_number}`,
                `- **Recommendation:** ${codeLabel(readyData.recommendation, "en")} (${readyData.recommendation})`,
                `- **Exported By:** ${exportedBy}`,
                `- **Exported At:** ${exportedAt ?? new Date().toISOString()}`,
                ``,
                `## Deadlines`,
                `- **Buyer Timezone (${readyData.deadline_summary.buyer_timezone ?? "UNPUBLISHED"}):** ${readyData.deadline_summary.closing_at_buyer_tz ?? readyData.deadline_summary.closing_at_utc ?? seeNotice}`,
                `- **Local Timezone (${readyData.deadline_summary.user_timezone}):** ${readyData.deadline_summary.closing_at_user_tz ?? readyData.deadline_summary.closing_at_utc ?? seeNotice}`,
                ``,
                `## Qualified Suppliers (${supData.items.length})`,
                supplierLines || `- ${noneLabel}`,
                ``,
                `## Approved Bid Sections (${secData.sections.length})`,
                sectionLines || `- ${noneLabel}`,
                ``,
              ].join("\n");

        triggerDownload(
          `CYRKIL_${refSlug}_v${success.tender_version_number}_working_summary.md`,
          md,
          "text/markdown;charset=utf-8"
        );
      }
    } catch (err) {
      setError(formatExportError(err, locale));
    } finally {
      setDownloading(null);
    }
  }

  async function handleDraftPreview() {
    setLoadingPreview(true);
    setPreview(null);
    setError(null);
    try {
      const res = await exportBidPackage(tenderId, true);
      if (!res.submittable) {
        setPreview(res);
      }
    } catch (err) {
      setError(formatExportError(err, locale));
    } finally {
      setLoadingPreview(false);
    }
  }

  return (
    <Panel
      data-testid="export-lock-gate"
      title={locale === "fr" ? "Export" : "Export"}
      description={
        locale === "fr"
          ? "Vérifie que toutes les approbations, pièces et conformités fournisseurs sont à jour avant soumission."
          : "Checks that all sign-offs, required documents, and supplier compliance are current before submission."
      }
      actions={
        <>
          <Button
            variant="secondary"
            loading={loadingPreview}
            disabled={loadingOfficial}
            data-testid="export-preview-btn"
            onClick={() => void handleDraftPreview()}
          >
            {t("governance.previewBtn")}
          </Button>
          <Button
            variant={readyToExport ? "primary" : "secondary"}
            loading={loadingOfficial}
            disabled={loadingPreview}
            aria-disabled={!readyToExport || undefined}
            aria-describedby={!readyToExport && blockReason ? "export-block-reason" : undefined}
            className={!readyToExport ? "opacity-60" : undefined}
            data-testid="export-official-btn"
            onClick={() => void handleOfficialExport()}
          >
            {locale === "fr" ? "Exporter l'offre" : "Export bid"}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        {loadingChecklist ? (
          <Skeleton lines={3} />
        ) : (
          <div className="divide-y divide-border rounded-md border border-border">
            <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-sm">
              <span className="font-medium text-foreground">
                {locale === "fr" ? "Sections approuvées" : "Section sign-offs"}
              </span>
              {unapprovedSections.length === 0 ? (
                <StatusBadge code="APPROVED" label={locale === "fr" ? "Toutes approuvées" : "All approved"} />
              ) : (
                <span className="text-sm text-caution">
                  {locale === "fr"
                    ? `${unapprovedSections.length} restante(s) : `
                    : `${unapprovedSections.length} remaining: `}
                  {unapprovedSections.map((s) => codeLabel(s.section_key, locale)).join(", ")}
                </span>
              )}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-sm">
              <span className="font-medium text-foreground">
                {locale === "fr" ? "Documents requis" : "Required documents"}
              </span>
              {missingDocs.length === 0 ? (
                <StatusBadge code="VERIFIED" label={locale === "fr" ? "Tous présents" : "All present"} />
              ) : (
                <span className="text-sm text-caution">
                  {locale === "fr"
                    ? `${missingDocs.length} manquant(s) : `
                    : `${missingDocs.length} missing: `}
                  {missingDocs.join(", ")}
                </span>
              )}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-sm">
              <span className="font-medium text-foreground">
                {locale === "fr" ? "Conformité fournisseurs" : "Supplier compliance"}
              </span>
              {compliantCount >= 1 && nonCompliantSuppliers.length === 0 ? (
                <StatusBadge code="COMPLIANT" />
              ) : compliantCount >= 1 ? (
                <span className="text-sm text-secondary">
                  {locale === "fr"
                    ? `${compliantCount} conforme(s), ${nonCompliantSuppliers.length} non conforme(s)`
                    : `${compliantCount} compliant, ${nonCompliantSuppliers.length} non-compliant`}
                </span>
              ) : (
                <StatusBadge
                  code="NON_COMPLIANT"
                  label={locale === "fr" ? "Aucun fournisseur conforme" : "No compliant supplier"}
                />
              )}
            </div>
          </div>
        )}

        {!readyToExport && blockReason ? (
          <p id="export-block-reason" className="text-sm text-secondary">
            {locale === "fr" ? "Export verrouillé : " : "Export disabled: "}
            {blockReason}
          </p>
        ) : null}

        {actor && actor.role !== "AUTHORIZED_SIGNATORY" ? (
          <p
            data-testid="export-role-note"
            className="rounded-md border border-caution/30 bg-caution/10 px-4 py-3 text-sm text-caution"
          >
            {locale === "fr"
              ? `Seul le signataire habilité peut exporter. En tant que ${codeLabel(actor.role, locale)}, l'export officiel est refusé (HTTP 403) ; l'aperçu brouillon reste disponible.`
              : `Only the authorized signatory can export. As ${codeLabel(actor.role, locale)}, an official export is refused (HTTP 403); the draft preview stays available.`}
          </p>
        ) : null}

        {error ? (
          <div
            role="alert"
            data-testid="export-error"
            className="rounded-md border border-critical/30 bg-critical/10 p-4 text-sm text-critical"
          >
            {t("common.error")}: {error}
          </div>
        ) : null}

        {blocked ? (
          <div
            role="alert"
            data-testid="export-blocked-card"
            className="space-y-4 rounded-lg border border-critical/30 bg-critical/10 p-4"
          >
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-critical/20 pb-3">
              <h3 className="text-base font-semibold text-critical">
                {t("governance.blockedTitle")}
              </h3>
              <div className="flex items-center gap-2">
                <StatusBadge code={blocked.code} />
                <span className="text-xs tabular-nums text-critical">
                  v{blocked.current_tender_version}
                </span>
                <span className="sr-only">
                  {blocked.code} · v{blocked.current_tender_version}
                </span>
              </div>
            </div>

            {blocked.blocking_sections.length === 0 &&
            blocked.missing_documents.length === 0 &&
            blocked.non_compliant_suppliers.length === 0 ? (
              <p className="text-sm text-caution">
                {locale === "fr"
                  ? "Au moins un fournisseur conforme est requis avant l'export officiel. Ouvrez Fournisseurs & coûts pour ajouter et qualifier un fournisseur."
                  : "At least one compliant supplier is required before official export. Open Suppliers & costs to add and qualify a supplier."}
              </p>
            ) : (
              <div className="grid gap-4 md:grid-cols-3">
                <div>
                  <h4 className="text-xs font-semibold text-critical">
                    {locale === "fr"
                      ? `Sections bloquantes (${blocked.blocking_sections.length})`
                      : `Blocking sections (${blocked.blocking_sections.length})`}
                  </h4>
                  <ul className="mt-2 divide-y divide-border rounded-md border border-border bg-surface">
                    {blocked.blocking_sections.map((sec) => (
                      <li key={sec.section_id} className="space-y-1 p-3 text-sm">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-medium text-foreground">
                            {codeLabel(sec.section_key, locale)}
                          </span>
                          <StatusBadge code={sec.status} />
                        </div>
                        <p className="text-xs text-secondary">
                          {locale === "fr" ? "Réviseur :" : "Reviewer:"}{" "}
                          {sec.assigned_reviewer_name ??
                            (locale === "fr" ? "Non assigné" : "Unassigned")}
                        </p>
                        {sec.missing_items.length > 0 ? (
                          <p className="text-xs text-caution">
                            {locale === "fr" ? "Manquants :" : "Missing:"}{" "}
                            {sec.missing_items.join(", ")}
                          </p>
                        ) : null}
                      </li>
                    ))}
                  </ul>
                </div>

                <div>
                  <h4 className="text-xs font-semibold text-critical">
                    {locale === "fr"
                      ? `Documents manquants (${blocked.missing_documents.length})`
                      : `Missing documents (${blocked.missing_documents.length})`}
                  </h4>
                  {blocked.missing_documents.length === 0 ? (
                    <p className="mt-2 text-sm text-muted">
                      {locale === "fr" ? "Aucun" : "None"}
                    </p>
                  ) : (
                    <ul className="mt-2 divide-y divide-border rounded-md border border-border bg-surface">
                      {blocked.missing_documents.map((doc, idx) => (
                        <li key={`${doc}-${idx}`} className="px-3 py-2 text-sm text-caution">
                          {doc}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>

                <div>
                  <h4 className="text-xs font-semibold text-critical">
                    {locale === "fr"
                      ? `Fournisseurs non conformes (${blocked.non_compliant_suppliers.length})`
                      : `Non-compliant suppliers (${blocked.non_compliant_suppliers.length})`}
                  </h4>
                  {blocked.non_compliant_suppliers.length === 0 ? (
                    <p className="mt-2 text-sm text-muted">
                      {locale === "fr" ? "Aucun" : "None"}
                    </p>
                  ) : (
                    <ul className="mt-2 divide-y divide-border rounded-md border border-border bg-surface">
                      {blocked.non_compliant_suppliers.map((sup) => (
                        <li key={sup.supplier_id} className="space-y-1 p-3 text-sm">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="font-medium text-foreground">{sup.legal_name}</span>
                            <StatusBadge code={sup.compliance_status} />
                          </div>
                          {sup.gap_reasons.length > 0 ? (
                            <p className="text-xs text-critical">{sup.gap_reasons.join("; ")}</p>
                          ) : null}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>
            )}
          </div>
        ) : null}

        {success ? (
          <div
            data-testid="export-success-card"
            className="space-y-4 rounded-lg border border-success/30 bg-success/10 p-4"
          >
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-success/20 pb-3">
              <div className="flex items-center gap-2 text-success">
                <CheckCircle2 className="h-5 w-5 shrink-0" aria-hidden="true" />
                <div>
                  <h3 className="text-base font-semibold">
                    {locale === "fr"
                      ? "Dossier d'offre officiel exporté"
                      : "Official submittable bid package exported"}
                  </h3>
                  {activeTender ? (
                    <p className="text-sm text-secondary">
                      <span className="font-mono">{activeTender.external_ref}</span> ·{" "}
                      {activeTender.title}
                    </p>
                  ) : null}
                </div>
              </div>
              <StatusBadge
                code="APPROVED"
                label={`Tender v${success.tender_version_number}`}
              />
            </div>

            <div className="grid gap-3 text-sm sm:grid-cols-2">
              <div>
                <p className="text-xs text-muted">
                  {locale === "fr" ? "Exporté par" : "Exported by"}
                </p>
                <p className="font-medium text-foreground">
                  {actor
                    ? `${actor.name} · ${codeLabel(actor.role, locale)}`
                    : locale === "fr"
                      ? "Réviseur habilité"
                      : "Authorized reviewer"}
                </p>
              </div>
              <div>
                <p className="text-xs text-muted">
                  {locale === "fr" ? "Date d'export" : "Exported at"}
                </p>
                <p className="font-medium tabular-nums text-foreground">
                  {formatReadableDate(exportedAt ?? new Date().toISOString(), { locale })}
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border bg-surface p-3 text-xs">
              <div className="min-w-0 flex-1 font-mono">
                <span className="text-muted">SHA-256: </span>
                <span className="break-all text-success">{success.package_sha256}</span>
              </div>
              <Button
                size="sm"
                variant="secondary"
                onClick={() => void handleCopySha(success.package_sha256)}
              >
                {copiedSha ? (
                  <Check className="h-3.5 w-3.5 text-success" aria-hidden="true" />
                ) : (
                  <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                )}
                {copiedSha
                  ? locale === "fr"
                    ? "Copié"
                    : "Copied"
                  : locale === "fr"
                    ? "Copier SHA-256"
                    : "Copy SHA-256"}
              </Button>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <Button
                variant="primary"
                loading={downloading === "md"}
                disabled={downloading !== null}
                data-testid="download-bid-dossier-btn"
                onClick={() => void handleDownloadDossier("md")}
              >
                <Download className="h-4 w-4" aria-hidden="true" />
                {locale === "fr"
                  ? "Télécharger le résumé de travail (.md)"
                  : "Download working summary (.md)"}
              </Button>
              <Button
                variant="secondary"
                loading={downloading === "json"}
                disabled={downloading !== null}
                data-testid="download-bid-manifest-btn"
                onClick={() => void handleDownloadDossier("json")}
              >
                <FileJson className="h-4 w-4" aria-hidden="true" />
                {locale === "fr"
                  ? "Télécharger le résumé de travail (.json)"
                  : "Download working summary (.json)"}
              </Button>
            </div>
          </div>
        ) : null}

        {preview ? (
          <div
            data-testid="export-preview-card"
            className="space-y-2 rounded-lg border border-caution/30 bg-caution/10 p-4 text-sm text-caution"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="font-semibold">
                {locale === "fr"
                  ? "Aperçu brouillon (non soumissionnable)"
                  : "Draft preview (not submittable)"}
              </h3>
              <span className="text-xs tabular-nums">v{preview.tender_version_number}</span>
            </div>
            <p>
              {locale === "fr"
                ? `Sections bloquantes restantes : ${preview.blocking_sections.length} · Documents manquants : ${preview.missing_documents.length}`
                : `Blocking sections remaining: ${preview.blocking_sections.length} · Missing documents: ${preview.missing_documents.length}`}
            </p>
          </div>
        ) : null}
      </div>
    </Panel>
  );
}
