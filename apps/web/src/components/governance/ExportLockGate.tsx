"use client";

import { useState } from "react";
import {
  AlertOctagon,
  Check,
  CheckCircle2,
  Copy,
  Download,
  FileCheck2,
  FileJson,
  FileWarning,
  Lock,
  ShieldAlert,
} from "lucide-react";
import {
  BffHttpError,
  compareSuppliers,
  exportBidPackage,
  getBidReadiness,
  listBidSections,
} from "@/lib/bffClient";
import { useI18n } from "@/lib/i18n";
import { codeLabel, roleDeniedMessage } from "@/lib/labels";
import type {
  DemoActor,
  DraftPreviewResponse,
  ExportBlockedDetail,
  ExportSuccessResponse,
  Locale,
  TenderSummaryItem,
} from "@/lib/types";

interface ExportLockGateProps {
  tenderId: string;
  activeTender?: TenderSummaryItem;
  actor?: DemoActor;
  onDataChanged: () => void;
}

function isExportBlockedDetail(detail: unknown): detail is ExportBlockedDetail {
  return (
    typeof detail === "object" &&
    detail !== null &&
    "code" in detail &&
    typeof (detail as { code?: unknown }).code === "string"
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
  onDataChanged,
}: ExportLockGateProps) {
  const { locale, t } = useI18n();
  const [loadingOfficial, setLoadingOfficial] = useState(false);
  const [loadingPreview, setLoadingPreview] = useState(false);
  const [downloading, setDownloading] = useState<"md" | "json" | null>(null);
  const [copiedSha, setCopiedSha] = useState(false);
  const [exportedAt, setExportedAt] = useState<string | null>(null);
  const [blocked, setBlocked] = useState<ExportBlockedDetail | null>(null);
  const [success, setSuccess] = useState<ExportSuccessResponse | null>(null);
  const [preview, setPreview] = useState<DraftPreviewResponse | null>(null);
  const [error, setError] = useState<string | null>(null);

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
      if (err instanceof BffHttpError && err.status === 409) {
        if (isExportBlockedDetail(err.detail)) {
          setBlocked(err.detail);
        } else {
          setError(formatExportError(err, locale));
        }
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
      const [readiness, suppliers, sectionsRes] = await Promise.all([
        getBidReadiness(tenderId, tz),
        compareSuppliers(tenderId),
        listBidSections(tenderId),
      ]);
      const refSlug = readiness.external_ref.replace(/[^a-zA-Z0-9_-]/g, "_");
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
            id: readiness.tender_id,
            external_ref: readiness.external_ref,
            title: readiness.title,
            version_number: success.tender_version_number,
            recommendation: readiness.recommendation,
            deadline_summary: readiness.deadline_summary,
          },
          suppliers: suppliers.items.map((s) => ({
            legal_name: s.legal_name,
            role: s.supplier_role,
            origin_country: s.origin_country,
            compliance_status: s.compliance_status,
            sanctions_screening_status: s.sanctions_screening_status,
            certificates: s.certificates.map((c) => c.cert_code),
          })),
          bid_sections: sectionsRes.sections.map((sec) => ({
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
        const supplierLines = suppliers.items
          .map((s) =>
            locale === "fr"
              ? `- **${s.legal_name}** (${s.supplier_role} · ${s.origin_country}) — Conformité : \`${s.compliance_status}\` | Sanctions : \`${s.sanctions_screening_status}\` | Certificats : ${s.certificates.map((c) => c.cert_code).join(", ") || noneLabel}`
              : `- **${s.legal_name}** (${s.supplier_role} · ${s.origin_country}) — Compliance: \`${s.compliance_status}\` | Sanctions: \`${s.sanctions_screening_status}\` | Certs: ${s.certificates.map((c) => c.cert_code).join(", ") || noneLabel}`
          )
          .join("\n");
        const sectionLines = sectionsRes.sections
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
                `- **Référence appel d'offres :** ${readiness.external_ref}`,
                `- **Intitulé :** ${readiness.title}`,
                `- **Version :** v${success.tender_version_number}`,
                `- **Recommandation :** ${codeLabel(readiness.recommendation, "fr")} (${readiness.recommendation})`,
                `- **Exporté par :** ${exportedBy}`,
                `- **Horodatage :** ${exportedAt ?? new Date().toISOString()}`,
                ``,
                `## Échéances`,
                `- **Fuseau acheteur (${readiness.deadline_summary.buyer_timezone ?? "NON PUBLIÉ"}) :** ${readiness.deadline_summary.closing_at_buyer_tz ?? readiness.deadline_summary.closing_at_utc ?? seeNotice}`,
                `- **Fuseau local (${readiness.deadline_summary.user_timezone}) :** ${readiness.deadline_summary.closing_at_user_tz ?? readiness.deadline_summary.closing_at_utc ?? seeNotice}`,
                ``,
                `## Fournisseurs qualifiés (${suppliers.items.length})`,
                supplierLines || `- ${noneLabel}`,
                ``,
                `## Sections de l'offre (${sectionsRes.sections.length})`,
                sectionLines || `- ${noneLabel}`,
                ``,
              ].join("\n")
            : [
                `# ${summaryTitle}`,
                ``,
                `- **Tender Reference:** ${readiness.external_ref}`,
                `- **Title:** ${readiness.title}`,
                `- **Tender Version:** v${success.tender_version_number}`,
                `- **Recommendation:** ${codeLabel(readiness.recommendation, "en")} (${readiness.recommendation})`,
                `- **Exported By:** ${exportedBy}`,
                `- **Exported At:** ${exportedAt ?? new Date().toISOString()}`,
                ``,
                `## Deadlines`,
                `- **Buyer Timezone (${readiness.deadline_summary.buyer_timezone ?? "UNPUBLISHED"}):** ${readiness.deadline_summary.closing_at_buyer_tz ?? readiness.deadline_summary.closing_at_utc ?? seeNotice}`,
                `- **Local Timezone (${readiness.deadline_summary.user_timezone}):** ${readiness.deadline_summary.closing_at_user_tz ?? readiness.deadline_summary.closing_at_utc ?? seeNotice}`,
                ``,
                `## Qualified Suppliers (${suppliers.items.length})`,
                supplierLines || `- ${noneLabel}`,
                ``,
                `## Approved Bid Sections (${sectionsRes.sections.length})`,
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
    <section
      className="glass-panel rounded-xl p-6"
      data-testid="export-lock-gate"
    >
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-border pb-4">
        <div className="flex items-center gap-2.5">
          <Lock className="h-4 w-4 text-premium" />
          <div>
            <h2 className="text-base font-semibold tracking-tight text-foreground sm:text-lg">
              {locale === "fr" ? "Porte de Verrouillage d'Export" : "Export Lock Gate"}
            </h2>
            <p className="text-xs text-muted">
              {locale === "fr"
                ? "Contrôle des versions obsolètes et de la conformité fournisseurs avant soumission officielle"
                : "Stale-version & supplier compliance enforcement before official submission"}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            disabled={loadingPreview || loadingOfficial}
            data-testid="export-preview-btn"
            onClick={() => void handleDraftPreview()}
            className="btn-secondary inline-flex items-center gap-2 px-4 py-2 text-xs"
          >
            <FileWarning className="h-4 w-4 text-caution" />
            {locale === "fr"
              ? "Aperçu Brouillon (Non Soumissionnable)"
              : "Draft Preview (Non-Submittable)"}
          </button>

          <button
            type="button"
            disabled={loadingOfficial || loadingPreview}
            data-testid="export-official-btn"
            onClick={() => void handleOfficialExport()}
            className="btn-cta inline-flex items-center gap-2 px-5 py-2 text-xs"
          >
            <FileCheck2 className="h-4 w-4" />
            {locale === "fr"
              ? "Exporter le Dossier d'Offre Officiel"
              : "Export Official Bid Package"}
          </button>
        </div>
      </div>

      {actor && actor.role !== "AUTHORIZED_SIGNATORY" ? (
        <p
          data-testid="export-role-note"
          className="mt-3 rounded-lg border border-caution/30 bg-caution/10 px-3.5 py-2 text-xs text-caution"
        >
          {locale === "fr"
            ? `Seul le signataire habilité peut exporter. En tant que ${codeLabel(actor.role, locale)}, l'export officiel est refusé (HTTP 403) ; l'aperçu brouillon reste disponible.`
            : `Only the authorized signatory can export. As ${codeLabel(actor.role, locale)}, an official export is refused (HTTP 403); the draft preview stays available.`}
        </p>
      ) : null}

      {error && (
        <div role="alert" data-testid="export-error" className="mt-4 rounded-lg border border-critical/35 bg-critical/10 p-3 text-xs text-critical">
          {t("common.error")}: {error}
        </div>
      )}

      {/* 409 Governance Blocker Card */}
      {blocked && (
        <div
          data-testid="export-blocked-card"
          className="mt-5 rounded-lg border border-critical/35 bg-critical/10 p-5"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-critical/25 pb-3">
            <div className="flex items-center gap-2 text-critical">
              <AlertOctagon className="h-5 w-5 text-critical" />
              <h3 className="text-sm font-semibold">{t("governance.blockedTitle")}</h3>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs text-critical">
                {codeLabel(blocked.code, locale)}
              </span>
              <span
                title={codeLabel(blocked.code, locale)}
                className="rounded-md border border-critical/35 bg-critical/15 px-2.5 py-0.5 font-mono text-xs font-semibold text-critical"
              >
                {blocked.code} · v{blocked.current_tender_version}
              </span>
            </div>
          </div>

          {blocked.blocking_sections.length === 0 &&
          blocked.missing_documents.length === 0 &&
          blocked.non_compliant_suppliers.length === 0 ? (
            <div className="mt-4 rounded-lg border border-caution/30 bg-surface p-3.5 text-xs text-caution">
              {locale === "fr" ? (
                <>
                  Au moins un fournisseur qualifié <strong>COMPLIANT</strong> est requis avant l&apos;export officiel. Ouvrez{" "}
                  <strong>Fournisseurs &amp; Coût Rendu</strong> pour ajouter et qualifier un fournisseur.
                </>
              ) : (
                <>
                  At least one qualified <strong>COMPLIANT</strong> supplier is required before official export. Open{" "}
                  <strong>Sourcing &amp; Landed Cost</strong> to add and qualify a supplier.
                </>
              )}
            </div>
          ) : null}

          <div className="mt-4 grid gap-4 md:grid-cols-3">
            <div>
              <h4 className="text-xs font-semibold uppercase tracking-wider text-critical">
                {locale === "fr"
                  ? `Sections bloquantes (${blocked.blocking_sections.length})`
                  : `Blocking Sections (${blocked.blocking_sections.length})`}
              </h4>
              <ul className="mt-2 space-y-2 text-xs">
                {blocked.blocking_sections.map((sec) => (
                  <li
                    key={sec.section_id}
                    className="rounded-lg border border-critical/25 bg-surface p-2.5"
                  >
                    <div className="flex items-center justify-between gap-2 font-semibold text-foreground">
                      <span title={sec.section_key}>{codeLabel(sec.section_key, locale)}</span>
                      <span className="flex items-center gap-1.5">
                        <span className="text-[11px] text-critical">
                          {codeLabel(sec.status, locale)}
                        </span>
                        <span className="font-mono text-[10px] text-critical">
                          {sec.status}
                        </span>
                      </span>
                    </div>
                    <p className="mt-1 text-[11px] text-secondary">
                      {locale === "fr" ? "Réviseur :" : "Reviewer:"}{" "}
                      {sec.assigned_reviewer_name ??
                        (locale === "fr" ? "Non assigné" : "Unassigned")}
                    </p>
                    {sec.missing_items.length > 0 && (
                      <p className="mt-1 font-mono text-[10px] text-caution">
                        {locale === "fr" ? "Manquants :" : "Missing:"}{" "}
                        {sec.missing_items.join(", ")}
                      </p>
                    )}
                  </li>
                ))}
              </ul>
            </div>

            <div>
              <h4 className="text-xs font-semibold uppercase tracking-wider text-critical">
                {locale === "fr"
                  ? `Documents manquants (${blocked.missing_documents.length})`
                  : `Missing Documents (${blocked.missing_documents.length})`}
              </h4>
              {blocked.missing_documents.length === 0 ? (
                <p className="mt-2 text-xs text-muted">
                  {locale === "fr" ? "Aucun" : "None"}
                </p>
              ) : (
                <ul className="mt-2 space-y-1.5 text-xs">
                  {blocked.missing_documents.map((doc, idx) => (
                    <li
                      key={`${doc}-${idx}`}
                      className="rounded-lg border border-caution/30 bg-surface px-2.5 py-1.5 font-mono text-[11px] text-caution"
                    >
                      {doc}
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <div>
              <h4 className="text-xs font-semibold uppercase tracking-wider text-critical">
                {locale === "fr"
                  ? `Fournisseurs non conformes (${blocked.non_compliant_suppliers.length})`
                  : `Non-Compliant Suppliers (${blocked.non_compliant_suppliers.length})`}
              </h4>
              {blocked.non_compliant_suppliers.length === 0 ? (
                <p className="mt-2 text-xs text-muted">
                  {locale === "fr" ? "Aucun" : "None"}
                </p>
              ) : (
                <ul className="mt-2 space-y-2 text-xs">
                  {blocked.non_compliant_suppliers.map((sup) => (
                    <li
                      key={sup.supplier_id}
                      className="rounded-lg border border-critical/25 bg-surface p-2.5"
                    >
                      <div className="flex items-center justify-between gap-2 font-semibold text-foreground">
                        <span>{sup.legal_name}</span>
                        <span className="flex items-center gap-1.5">
                          <span className="text-[11px] text-critical">
                            {codeLabel(sup.compliance_status, locale)}
                          </span>
                          <span
                            title={codeLabel(sup.compliance_status, locale)}
                            className="font-mono text-[10px] text-critical"
                          >
                            {sup.compliance_status}
                          </span>
                        </span>
                      </div>
                      {sup.gap_reasons.length > 0 && (
                        <p className="mt-1 text-[11px] text-critical">
                          {sup.gap_reasons.join("; ")}
                        </p>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        </div>
      )}

      {/* 200 OK Official Export Success Card */}
      {success && (
        <div
          data-testid="export-success-card"
          className="mt-5 rounded-lg border border-success/35 bg-success/10 p-5"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-success/25 pb-3">
            <div className="flex items-center gap-2 text-success">
              <CheckCircle2 className="h-5 w-5 text-success" />
              <div>
                <h3 className="text-sm font-semibold">
                  {locale === "fr"
                    ? "Dossier d'Offre Officiel Soumissionnable Exporté"
                    : "Official Submittable Bid Package Exported"}
                </h3>
                {activeTender ? (
                  <p className="text-xs text-secondary">
                    {activeTender.external_ref} · {activeTender.title}
                  </p>
                ) : null}
              </div>
            </div>
            <span className="rounded-md border border-success/35 bg-success/15 px-2.5 py-0.5 font-mono text-xs font-semibold text-success">
              {locale === "fr" ? "AO" : "Tender"} v{success.tender_version_number}
            </span>
          </div>

          <div className="mt-3 grid gap-2 text-xs sm:grid-cols-2">
            <div className="rounded-lg border border-border bg-surface px-3 py-2">
              <span className="font-mono text-[10px] uppercase text-muted">
                {locale === "fr" ? "Exporté par" : "Exported By"}
              </span>
              <div className="mt-0.5 font-medium text-foreground">
                {actor
                  ? `${actor.name} · ${actor.title}`
                  : locale === "fr"
                    ? "Réviseur habilité"
                    : "Authorized Reviewer"}
              </div>
            </div>
            <div className="rounded-lg border border-border bg-surface px-3 py-2">
              <span className="font-mono text-[10px] uppercase text-muted">
                {locale === "fr"
                  ? "Horodatage d'export (UTC)"
                  : "Export Timestamp (UTC)"}
              </span>
              <div className="mt-0.5 font-mono text-xs tabular-nums text-foreground">
                {exportedAt ?? new Date().toISOString()}
              </div>
            </div>
          </div>

          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-success/25 bg-surface p-3 font-mono text-xs">
            <div className="min-w-0 flex-1">
              <span className="text-muted">package_sha256: </span>
              <span className="break-all text-success">
                {success.package_sha256}
              </span>
            </div>
            <button
              type="button"
              onClick={() => void handleCopySha(success.package_sha256)}
              className="btn-secondary inline-flex shrink-0 items-center gap-1 px-2.5 py-1 text-[11px]"
            >
              {copiedSha ? (
                <Check className="h-3 w-3 text-success" />
              ) : (
                <Copy className="h-3 w-3" />
              )}
              {copiedSha
                ? locale === "fr"
                  ? "Copié"
                  : "Copied"
                : locale === "fr"
                  ? "Copier SHA-256"
                  : "Copy SHA-256"}
            </button>
          </div>

          <div className="mt-3 flex flex-wrap items-center gap-2">
            <button
              type="button"
              data-testid="download-bid-dossier-btn"
              disabled={downloading !== null}
              onClick={() => void handleDownloadDossier("md")}
              className="btn-cta inline-flex items-center gap-1.5 px-4 py-2 text-xs"
            >
              <Download className="h-3.5 w-3.5" />
              {downloading === "md"
                ? locale === "fr"
                  ? "Préparation…"
                  : "Preparing…"
                : locale === "fr"
                  ? "Télécharger le résumé de travail (.md)"
                  : "Download Working Summary (.md)"}
            </button>
            <button
              type="button"
              data-testid="download-bid-manifest-btn"
              disabled={downloading !== null}
              onClick={() => void handleDownloadDossier("json")}
              className="btn-secondary inline-flex items-center gap-1.5 px-4 py-2 text-xs"
            >
              <FileJson className="h-3.5 w-3.5 text-primary" />
              {downloading === "json"
                ? locale === "fr"
                  ? "Préparation…"
                  : "Preparing…"
                : locale === "fr"
                  ? "Télécharger le résumé de travail (.json)"
                  : "Download Working Summary (.json)"}
            </button>
          </div>
        </div>
      )}

      {/* Draft Preview Watermarked Card */}
      {preview && (
        <div
          data-testid="export-preview-card"
          className="mt-5 rounded-lg border border-caution/35 bg-caution/10 p-5"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-caution/25 pb-3">
            <div className="flex items-center gap-2 text-caution">
              <ShieldAlert className="h-5 w-5 text-caution" />
              <h3 className="font-mono text-sm font-bold uppercase tracking-wider">
                {preview.watermark}
              </h3>
              {locale === "fr" ? (
                <span className="text-xs font-medium">
                  (Aperçu brouillon non soumissionnable)
                </span>
              ) : null}
            </div>
            <span className="font-mono text-xs text-caution">
              v{preview.tender_version_number} · submittable: false
            </span>
          </div>
          <p className="mt-3 text-xs text-caution">
            {locale === "fr"
              ? `Sections bloquantes restantes : ${preview.blocking_sections.length} · Documents manquants : ${preview.missing_documents.length}`
              : `Blocking sections remaining: ${preview.blocking_sections.length} · Missing documents: ${preview.missing_documents.length}`}
          </p>
        </div>
      )}
    </section>
  );
}
