"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Factory,
  Plus,
  RefreshCw,
  ShieldAlert,
  XCircle,
} from "lucide-react";
import { addTenderSupplier, BffHttpError, compareSuppliers } from "@/lib/bffClient";
import { useI18n } from "@/lib/i18n";
import { codeLabel } from "@/lib/labels";
import type { SupplierComparisonItem, SupplierComparisonResponse } from "@/lib/types";

interface SupplierComparisonMatrixProps {
  tenderId: string;
  refreshKey: number;
  onDataChanged?: () => void;
}

function sanctionsBadgeStyle(status: string): string {
  switch (status) {
    case "CLEAR":
      return "border-success/30 bg-success/10 text-success";
    case "NEEDS_REVIEW":
      return "border-caution/30 bg-caution/10 text-caution";
    case "FLAGGED":
    case "BLOCKED":
      return "border-critical/30 bg-critical/10 text-critical";
    default:
      return "border-border bg-surface-raised text-secondary";
  }
}

function complianceBadgeStyle(status: string): string {
  return status === "COMPLIANT"
    ? "border-success/30 bg-success/10 text-success"
    : "border-critical/30 bg-critical/10 text-critical";
}

function roleBadgeStyle(role: string): string {
  switch (role) {
    case "FACTORY":
      return "border-primary/30 bg-primary/10 text-primary";
    case "TRADER":
      return "border-caution/30 bg-caution/10 text-caution";
    case "AGENT":
      return "border-border bg-surface-raised text-secondary";
    default:
      return "border-border bg-surface-raised text-secondary";
  }
}

export function SupplierComparisonMatrix({
  tenderId,
  refreshKey,
  onDataChanged,
}: SupplierComparisonMatrixProps) {
  const { locale, t } = useI18n();
  const isFr = locale === "fr";
  const [data, setData] = useState<SupplierComparisonResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [showAddForm, setShowAddForm] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [legalName, setLegalName] = useState("");
  const [supplierRole, setSupplierRole] = useState<"FACTORY" | "TRADER" | "AGENT">("FACTORY");
  const [originCountry, setOriginCountry] = useState("DE");
  const [sanctionsStatus, setSanctionsStatus] = useState<"CLEAR" | "NEEDS_REVIEW">("NEEDS_REVIEW");
  const [certCodesInput, setCertCodesInput] = useState("");

  const loadComparison = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await compareSuppliers(tenderId);
      setData(res);
    } catch (err) {
      setError(err instanceof BffHttpError ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [tenderId]);

  useEffect(() => {
    void loadComparison();
  }, [loadComparison, refreshKey]);

  async function handleAddSupplier(e: FormEvent) {
    e.preventDefault();
    if (!legalName.trim()) return;
    setSubmitting(true);
    setError(null);
    try {
      const certs = certCodesInput
        .split(",")
        .map((c) => c.trim())
        .filter(Boolean);
      await addTenderSupplier(tenderId, {
        legal_name: legalName.trim(),
        supplier_role: supplierRole,
        origin_country: originCountry.trim().toUpperCase().slice(0, 2) || "DE",
        sanctions_screening_status: sanctionsStatus,
        cert_codes: certs,
      });
      setLegalName("");
      setSanctionsStatus("NEEDS_REVIEW");
      setCertCodesInput("");
      setShowAddForm(false);
      await loadComparison();
      onDataChanged?.();
    } catch (err) {
      setError(err instanceof BffHttpError ? err.message : String(err));
    } finally {
      setSubmitting(false);
    }
  }

  const roleLabel = (role: string): string => {
    switch (role) {
      case "FACTORY":
        return isFr ? "Usine" : "Factory";
      case "TRADER":
        return isFr ? "Négociant" : "Trader";
      case "AGENT":
        return "Agent";
      default:
        return role;
    }
  };

  const sanctionsLabel = (status: string): string => {
    switch (status) {
      case "CLEAR":
        return isFr ? "Conforme" : "Clear";
      case "NEEDS_REVIEW":
        return isFr ? "À vérifier" : "Needs review";
      case "FLAGGED":
        return isFr ? "Signalé" : "Flagged";
      case "BLOCKED":
        return isFr ? "Bloqué" : "Blocked";
      default:
        return status;
    }
  };

  const pricingBasisLabel = (basis: string): string => {
    if (basis === "CONFIRMED_QUOTE") {
      return isFr ? "Devis confirmé" : "Confirmed Quote";
    }
    if (basis === "INITIAL_ESTIMATE") {
      return isFr ? "Estimation initiale" : "Initial Estimate";
    }
    return basis;
  };

  return (
    <section
      className="glass-panel rounded-xl p-6"
      data-testid="supplier-comparison-matrix"
    >
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-border pb-4">
        <div>
          <h2 className="text-base font-semibold tracking-tight text-foreground sm:text-lg">
            {t("suppliers.title")}
          </h2>
          {data && (
            <p className="mt-0.5 font-mono text-xs tabular-nums text-muted">
              {isFr
                ? `Version v${data.version_number} · Validité de l'offre : ${data.bid_validity_days} jours${
                    data.validity_end_date ? ` (jusqu'au ${data.validity_end_date})` : ""
                  } · ${data.total_suppliers} fournisseurs`
                : `Version v${data.version_number} · Bid validity: ${data.bid_validity_days} days${
                    data.validity_end_date ? ` (until ${data.validity_end_date})` : ""
                  } · ${data.total_suppliers} suppliers`}
            </p>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            data-testid="toggle-add-supplier-btn"
            onClick={() => setShowAddForm((prev) => !prev)}
            className="btn-secondary inline-flex items-center gap-1.5 px-3 py-1.5 text-xs"
          >
            <Plus className="h-3.5 w-3.5 text-primary" />
            {showAddForm
              ? isFr
                ? "Fermer le formulaire"
                : "Close Form"
              : isFr
                ? "Ajouter fournisseur / usine"
                : "Add Supplier / Factory"}
          </button>
          <button
            type="button"
            onClick={() => void loadComparison()}
            disabled={loading}
            className="btn-secondary inline-flex items-center gap-1.5 px-3 py-1.5 text-xs"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
            {t("common.refresh")}
          </button>
        </div>
      </div>

      {showAddForm && (
        <form
          onSubmit={(e) => void handleAddSupplier(e)}
          data-testid="add-supplier-form"
          className="mt-4 space-y-3 rounded-lg border border-border bg-surface-raised/60 p-4 text-xs"
        >
          <div className="font-display text-sm font-semibold text-foreground">
            {isFr
              ? "Qualifier et ajouter un fournisseur à l'appel d'offres"
              : "Qualify & Add Supplier to Active Tender"}
          </div>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <label className="space-y-1">
              <span className="font-medium text-secondary">
                {isFr ? "Raison sociale" : "Legal Name"}
              </span>
              <input
                type="text"
                required
                value={legalName}
                onChange={(e) => setLegalName(e.target.value)}
                placeholder={
                  isFr
                    ? "ex. Nile Electro-Mechanical Co."
                    : "e.g. Nile Electro-Mechanical Co."
                }
                data-testid="add-supplier-name"
                className="w-full rounded-lg border border-border bg-surface px-3 py-2 text-xs text-foreground focus:border-primary focus:outline-none"
              />
            </label>
            <label className="space-y-1">
              <span className="font-medium text-secondary">
                {isFr ? "Rôle" : "Role"}
              </span>
              <select
                value={supplierRole}
                onChange={(e) =>
                  setSupplierRole(e.target.value as "FACTORY" | "TRADER" | "AGENT")
                }
                className="w-full rounded-lg border border-border bg-surface px-3 py-2 text-xs text-foreground focus:border-primary focus:outline-none"
              >
                <option value="FACTORY">{roleLabel("FACTORY")}</option>
                <option value="TRADER">{roleLabel("TRADER")}</option>
                <option value="AGENT">{roleLabel("AGENT")}</option>
              </select>
            </label>
            <label className="space-y-1">
              <span className="font-medium text-secondary">
                {isFr ? "Origine (ISO-2)" : "Origin (ISO-2)"}
              </span>
              <input
                type="text"
                required
                maxLength={2}
                value={originCountry}
                onChange={(e) => setOriginCountry(e.target.value.toUpperCase())}
                placeholder="DE"
                className="w-full rounded-lg border border-border bg-surface px-3 py-2 font-mono text-xs text-foreground focus:border-primary focus:outline-none"
              />
            </label>
            <label className="space-y-1">
              <span className="font-medium text-secondary">
                {t("suppliers.sanctions")}
              </span>
              <select
                value={sanctionsStatus}
                onChange={(e) =>
                  setSanctionsStatus(e.target.value as "CLEAR" | "NEEDS_REVIEW")
                }
                className="w-full rounded-lg border border-border bg-surface px-3 py-2 text-xs text-foreground focus:border-primary focus:outline-none"
              >
                <option value="CLEAR">{sanctionsLabel("CLEAR")}</option>
                <option value="NEEDS_REVIEW">{sanctionsLabel("NEEDS_REVIEW")}</option>
              </select>
            </label>
          </div>
          <label className="block space-y-1">
            <span className="font-medium text-secondary">
              {isFr
                ? "Certificats déclarés, non vérifiés (séparés par des virgules)"
                : "Declared certificates, unverified (comma-separated)"}
            </span>
            <input
              type="text"
              value={certCodesInput}
              onChange={(e) => setCertCodesInput(e.target.value)}
              placeholder="ISO 9001:2015, CE, IEC 60034-30-1 IE4"
              className="w-full rounded-lg border border-border bg-surface px-3 py-2 font-mono text-xs text-foreground focus:border-primary focus:outline-none"
            />
          </label>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowAddForm(false)}
              className="btn-secondary px-3 py-1.5 text-xs"
            >
              {t("common.cancel")}
            </button>
            <button
              type="submit"
              disabled={submitting || !legalName.trim()}
              data-testid="add-supplier-submit"
              className="btn-cta px-4 py-1.5 text-xs"
            >
              {submitting
                ? isFr
                  ? "Enregistrement…"
                  : "Saving…"
                : isFr
                  ? "Qualifier et ajouter"
                  : "Qualify & Add Supplier"}
            </button>
          </div>
        </form>
      )}

      {error && (
        <div className="mt-4 rounded-lg border border-critical/35 bg-critical/10 p-3 text-xs text-critical">
          {t("common.error")}: {error}
        </div>
      )}

      {loading && !data ? (
        <div className="py-8 text-center text-sm text-muted">
          {t("common.loading")}
        </div>
      ) : data && data.items.length === 0 ? (
        <div className="mt-4 rounded-lg border border-dashed border-border bg-surface-raised/40 p-6 text-center">
          <p className="text-sm font-medium text-foreground">
            {isFr
              ? "Aucun fournisseur qualifié pour cet appel d'offres pour le moment."
              : "No suppliers qualified for this tender yet."}
          </p>
          <p className="mt-1 text-xs text-muted">
            {isFr
              ? "Ajoutez une usine, un négociant ou un agent ci-dessus pour exécuter les contrôles déterministes de certificats et de sanctions."
              : "Add a factory, trader, or agent above to run deterministic certificate & sanctions compliance checks."}
          </p>
          {!showAddForm && (
            <button
              type="button"
              onClick={() => setShowAddForm(true)}
              className="btn-cta mt-3 inline-flex items-center gap-1.5 px-4 py-1.5 text-xs"
            >
              <Plus className="h-3.5 w-3.5" />
              {isFr ? "Ajouter fournisseur / usine" : "Add Supplier / Factory"}
            </button>
          )}
        </div>
      ) : data ? (
        <div className="mt-5 grid gap-4 lg:grid-cols-2">
          {data.items.map((item: SupplierComparisonItem) => (
            <article
              key={item.evaluation_id}
              data-testid={`supplier-card-${item.supplier_id}`}
              className="flex flex-col justify-between rounded-xl border border-[var(--border-default)] bg-[var(--bg-surface)] p-5"
            >
              <div className="space-y-4">
                {/* Header */}
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="text-base font-semibold text-[var(--text-primary)]">
                        {item.legal_name}
                      </h3>
                      <span
                        className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 font-mono text-[11px] font-semibold ${roleBadgeStyle(item.supplier_role)}`}
                      >
                        {item.is_direct_factory && <Factory className="h-3 w-3" />}
                        {roleLabel(item.supplier_role)}
                      </span>
                    </div>
                    <p className="mt-1 font-mono text-xs text-[var(--text-muted)]">
                      {isFr ? "Origine :" : "Origin:"} {item.origin_country}
                      {item.lei_or_reg_number
                        ? ` · ${isFr ? "Imm. :" : "Reg:"} ${item.lei_or_reg_number}`
                        : ""}
                      {item.boq_item_code
                        ? ` · ${isFr ? "DQE :" : "BoQ:"} ${item.boq_item_code}`
                        : ""}
                    </p>
                  </div>

                  <span
                    title={codeLabel(item.compliance_status, locale)}
                    className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 font-mono text-xs font-semibold ${complianceBadgeStyle(item.compliance_status)}`}
                  >
                    {item.compliance_status === "COMPLIANT" ? (
                      <CheckCircle2 className="h-3.5 w-3.5" />
                    ) : (
                      <XCircle className="h-3.5 w-3.5" />
                    )}
                    <span>{item.compliance_status}</span>
                    <span className="font-sans font-normal opacity-80">
                      {codeLabel(item.compliance_status, locale)}
                    </span>
                  </span>
                </div>

                {/* Sanctions */}
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--border-default)] bg-[var(--bg-surface-raised)] px-3 py-2 text-xs">
                  <span className="flex items-center gap-1.5 text-[var(--text-secondary)]">
                    <ShieldAlert className="h-3.5 w-3.5 text-[var(--accent-highlight)]" />
                    {t("suppliers.sanctions")}
                  </span>
                  <div className="flex items-center gap-2">
                    <span
                      className={`rounded-full border px-2 py-0.5 font-mono text-[11px] font-semibold ${sanctionsBadgeStyle(item.sanctions_screening_status)}`}
                    >
                      {sanctionsLabel(item.sanctions_screening_status)}
                    </span>
                    {item.sanctions_source && (
                      <span className="font-mono text-[10px] text-[var(--text-muted)]">
                        {item.sanctions_source}
                      </span>
                    )}
                  </div>
                </div>

                {/* Gap Reasons */}
                {item.gap_reasons.length > 0 && (
                  <div className="rounded-lg border border-critical/30 bg-critical/10 p-3">
                    <p className="text-xs font-semibold text-critical">
                      {isFr
                        ? `Écarts de conformité (${item.gap_reasons.length})`
                        : `Compliance Gaps (${item.gap_reasons.length})`}
                    </p>
                    <ul className="mt-1 space-y-1 text-xs text-critical">
                      {item.gap_reasons.map((gap, idx) => (
                        <li key={`${gap}-${idx}`}>• {gap}</li>
                      ))}
                    </ul>
                  </div>
                )}

                {/* Certificates */}
                <div>
                  <h4 className="text-xs font-medium uppercase tracking-wider text-[var(--text-muted)]">
                    {t("suppliers.certs")} ({item.certificates.length})
                  </h4>
                  <div className="mt-2 space-y-1.5">
                    {item.certificates.map((cert) => (
                      <div
                        key={cert.id}
                        className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--border-default)] bg-[var(--bg-surface-raised)] px-3 py-1.5 text-xs"
                      >
                        <div className="flex items-center gap-2">
                          <span className="font-mono font-semibold text-[var(--text-primary)]">
                            {cert.cert_code}
                          </span>
                          <span className="text-[11px] text-[var(--text-muted)]">
                            {cert.cert_scope}
                          </span>
                        </div>
                        <div className="flex items-center gap-2 font-mono text-[11px]">
                          <span
                            className={
                              cert.is_expiring_before_validity_end
                                ? "text-caution"
                                : "text-[var(--text-secondary)]"
                            }
                          >
                            {isFr ? "Exp. :" : "Exp:"} {cert.expires_at}
                          </span>
                          {cert.is_expiring_before_validity_end && (
                            <AlertTriangle
                              className="h-3.5 w-3.5 text-caution"
                              aria-label={
                                isFr
                                  ? "Expire avant la fin de validité de l'offre"
                                  : "Expires before bid validity end"
                              }
                            />
                          )}
                          <span
                            className={
                              cert.is_verified ? "text-success" : "text-caution"
                            }
                          >
                            {cert.verification_status}
                          </span>
                        </div>
                      </div>
                    ))}
                  </div>
                  {item.missing_certs.length > 0 && (
                    <p className="mt-1.5 font-mono text-[11px] text-critical">
                      {isFr ? "Manquants :" : "Missing:"} {item.missing_certs.join(", ")}
                    </p>
                  )}
                </div>

                {/* Landed Cost Quotes */}
                <div>
                  <h4 className="text-xs font-medium uppercase tracking-wider text-[var(--text-muted)]">
                    {isFr
                      ? `Devis de coût rendu (${item.landed_cost_quotes.length})`
                      : `Landed Cost Quotes (${item.landed_cost_quotes.length})`}
                  </h4>
                  {item.landed_cost_quotes.length === 0 ? (
                    <p className="mt-1 text-xs text-[var(--text-muted)]">
                      {isFr
                        ? "Aucun devis de coût rendu associé."
                        : "No landed cost quotes attached."}
                    </p>
                  ) : (
                    <div className="mt-2 space-y-2">
                      {item.landed_cost_quotes.map((quote) => (
                        <div
                          key={quote.id}
                          className="rounded-lg border border-[var(--border-default)] bg-[var(--bg-surface-raised)] p-3 text-xs"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex items-center gap-2">
                              <span
                                className={`rounded-full border px-2 py-0.5 font-mono text-[10px] font-semibold ${
                                  quote.pricing_basis === "CONFIRMED_QUOTE"
                                    ? "border-success/30 bg-success/10 text-success"
                                    : "border-caution/30 bg-caution/10 text-caution"
                                }`}
                              >
                                {pricingBasisLabel(quote.pricing_basis)}
                              </span>
                              <span className="font-mono text-[var(--text-secondary)]">
                                {quote.incoterm} · {quote.transit_days}
                                {isFr ? " j" : "d"}
                              </span>
                            </div>
                            <span className="font-mono text-sm font-bold tabular-nums text-[var(--text-primary)]">
                              {quote.total_landed_cost} {quote.currency}
                            </span>
                          </div>
                          <div className="mt-2 grid grid-cols-2 gap-x-4 gap-y-1 font-mono text-[11px] text-[var(--text-muted)] sm:grid-cols-3">
                            <span>
                              {isFr ? "Marchandises :" : "Goods:"} {quote.goods_value}
                            </span>
                            <span>
                              {isFr ? "Fret :" : "Freight:"} {quote.freight_cost}
                            </span>
                            <span>
                              {isFr ? "Assur. :" : "Ins:"} {quote.insurance_cost}
                            </span>
                            <span>
                              {isFr ? "Douane :" : "Duty:"} {quote.customs_duty}
                            </span>
                            <span>
                              {isFr ? "Manut. :" : "Handling:"} {quote.handling_inland_cost}
                            </span>
                            <span>
                              {isFr ? "Gar. banc. :" : "BG Fee:"} {quote.bank_guarantee_fee}
                            </span>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </article>
          ))}
        </div>
      ) : null}
    </section>
  );
}
