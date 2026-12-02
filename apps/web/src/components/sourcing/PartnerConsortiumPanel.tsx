"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import {
  AlertCircle,
  Award,
  CheckCircle2,
  Plus,
  RefreshCw,
  ShieldAlert,
  XCircle,
} from "lucide-react";
import { addTenderPartner, BffHttpError, scorePartners } from "@/lib/bffClient";
import { useI18n } from "@/lib/i18n";
import type { PartnerScoreItem, PartnerScoreResponse } from "@/lib/types";

interface PartnerConsortiumPanelProps {
  tenderId: string;
  refreshKey: number;
}

const DEFAULT_GOVERNANCE_NOTICE_EN =
  "Proposal does not alone establish tender eligibility — requires human verification";
const DEFAULT_GOVERNANCE_NOTICE_FR =
  "La proposition n'établit pas à elle seule l'éligibilité à l'appel d'offres — vérification humaine requise";

const INPUT_CLASS =
  "w-full rounded-lg border border-border bg-surface px-3 py-2 text-xs text-foreground focus:border-primary focus:outline-none";

const EMPTY_FORM = {
  legalName: "",
  country: "",
  covers: "",
  certifications: "",
  taxExpiry: "",
  sanctions: "NEEDS_REVIEW" as "NEEDS_REVIEW" | "FLAGGED" | "BLOCKED",
};

function splitList(value: string): string[] {
  return value
    .split(",")
    .map((v) => v.trim())
    .filter(Boolean);
}

export function PartnerConsortiumPanel({
  tenderId,
  refreshKey,
}: PartnerConsortiumPanelProps) {
  const { locale, t } = useI18n();
  const isFr = locale === "fr";
  const [data, setData] = useState<PartnerScoreResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [showAddForm, setShowAddForm] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [form, setForm] = useState(EMPTY_FORM);
  // Kept across retries of the same input so a lost response cannot create a duplicate.
  const idempotencyKey = useRef<string | null>(null);

  function setField(field: keyof typeof EMPTY_FORM, value: string) {
    idempotencyKey.current = null;
    setForm((prev) => ({ ...prev, [field]: value }));
  }

  const runScoring = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await scorePartners(tenderId);
      setData(res);
    } catch (err) {
      setError(err instanceof BffHttpError ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [tenderId]);

  useEffect(() => {
    void runScoring();
  }, [runScoring, refreshKey]);

  const canSubmit =
    form.legalName.trim().length >= 2 && /^[A-Z]{2}$/.test(form.country) && form.taxExpiry !== "";

  async function handleAddPartner(e: FormEvent) {
    e.preventDefault();
    if (!canSubmit) return;
    setSubmitting(true);
    setError(null);
    try {
      idempotencyKey.current ??= crypto.randomUUID();
      await addTenderPartner(
        tenderId,
        {
          legal_name: form.legalName.trim(),
          country: form.country,
          covers: splitList(form.covers),
          certifications: splitList(form.certifications),
          sanctions_screening_status: form.sanctions,
          tax_clearance_expires_at: form.taxExpiry,
        },
        idempotencyKey.current
      );
      idempotencyKey.current = null;
      setForm(EMPTY_FORM);
      setShowAddForm(false);
      await runScoring();
    } catch (err) {
      setError(err instanceof BffHttpError ? err.message : String(err));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <section
      className="glass-panel rounded-xl p-6"
      data-testid="partner-consortium-panel"
    >
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-border pb-4">
        <div>
          <h2 className="text-base font-semibold tracking-tight text-foreground sm:text-lg">
            {isFr
              ? "Partenaires locaux : éligibilité et capacités"
              : "Local Partners: Eligibility & Capability"}
          </h2>
          {data && (
            <p className="mt-0.5 font-mono text-xs tabular-nums text-muted">
              {isFr
                ? `${data.eligible_count} / ${data.total_partners} éligibles · Fin de validité : ${data.validity_end_date}`
                : `${data.eligible_count} / ${data.total_partners} eligible · Validity end: ${data.validity_end_date}`}
            </p>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            data-testid="toggle-add-partner-btn"
            aria-expanded={showAddForm}
            onClick={() => setShowAddForm((prev) => !prev)}
            className="btn-secondary inline-flex items-center gap-1.5 px-3 py-1.5 text-xs"
          >
            <Plus className="h-3.5 w-3.5 text-primary" />
            {showAddForm
              ? isFr
                ? "Fermer le formulaire"
                : "Close Form"
              : isFr
                ? "Ajouter un partenaire"
                : "Add partner"}
          </button>
          <button
            type="button"
            onClick={() => void runScoring()}
            disabled={loading}
            className="btn-secondary inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
            {t("partners.recalculate")}
          </button>
        </div>
      </div>

      {showAddForm && (
        <form
          onSubmit={(e) => void handleAddPartner(e)}
          data-testid="add-partner-form"
          className="mt-4 space-y-3 rounded-lg border border-border bg-surface-raised/60 p-4 text-xs"
        >
          <div className="font-display text-sm font-semibold text-foreground">
            {isFr
              ? "Ajouter un partenaire local à l'appel d'offres"
              : "Add a Local Partner to This Tender"}
          </div>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <label className="space-y-1">
              <span className="font-medium text-secondary">
                {isFr ? "Raison sociale" : "Legal Name"}
              </span>
              <input
                type="text"
                required
                minLength={2}
                maxLength={200}
                value={form.legalName}
                onChange={(e) => setField("legalName", e.target.value)}
                data-testid="add-partner-name"
                className={INPUT_CLASS}
              />
            </label>
            <label className="space-y-1">
              <span className="font-medium text-secondary">
                {isFr ? "Pays (ISO-2)" : "Country (ISO-2)"}
              </span>
              <input
                type="text"
                required
                maxLength={2}
                pattern="[A-Z]{2}"
                value={form.country}
                onChange={(e) => setField("country", e.target.value.toUpperCase())}
                placeholder="FR"
                data-testid="add-partner-country"
                className={`${INPUT_CLASS} font-mono`}
              />
            </label>
            <label className="space-y-1">
              <span className="font-medium text-secondary">
                {isFr ? "Expiration attestation fiscale" : "Tax clearance expiry"}
              </span>
              <input
                type="date"
                required
                value={form.taxExpiry}
                onChange={(e) => setField("taxExpiry", e.target.value)}
                data-testid="add-partner-tax-expiry"
                className={`${INPUT_CLASS} font-mono`}
              />
            </label>
            <label className="space-y-1">
              <span className="font-medium text-secondary">{t("suppliers.sanctions")}</span>
              <select
                value={form.sanctions}
                onChange={(e) => setField("sanctions", e.target.value)}
                className={INPUT_CLASS}
              >
                <option value="NEEDS_REVIEW">{isFr ? "À vérifier" : "Needs review"}</option>
                <option value="FLAGGED">{isFr ? "Signalé" : "Flagged"}</option>
                <option value="BLOCKED">{isFr ? "Bloqué" : "Blocked"}</option>
              </select>
            </label>
          </div>
          <label className="block space-y-1">
            <span className="font-medium text-secondary">
              {isFr ? "Capacités couvertes (séparées par des virgules)" : "Capabilities covered (comma-separated)"}
            </span>
            <input
              type="text"
              value={form.covers}
              onChange={(e) => setField("covers", e.target.value)}
              placeholder={isFr ? "Installation de pompes, maintenance" : "Pump installation, maintenance"}
              className={INPUT_CLASS}
            />
          </label>
          <label className="block space-y-1">
            <span className="font-medium text-secondary">
              {isFr
                ? "Certificats déclarés, non vérifiés (séparés par des virgules)"
                : "Declared certificates, unverified (comma-separated)"}
            </span>
            <input
              type="text"
              value={form.certifications}
              onChange={(e) => setField("certifications", e.target.value)}
              placeholder="ISO 9001:2015, CE"
              className={`${INPUT_CLASS} font-mono`}
            />
          </label>
          <p className="text-muted">
            {isFr
              ? "Immatriculation, licence, certificats et sanctions restent non vérifiés : le partenaire n'est pas éligible avant vérification."
              : "Registration, license, certificates and sanctions start unverified: the partner is not eligible until checked."}
          </p>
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
              disabled={submitting || !canSubmit}
              data-testid="add-partner-submit"
              className="btn-cta px-4 py-1.5 text-xs"
            >
              {submitting
                ? isFr
                  ? "Enregistrement…"
                  : "Saving…"
                : isFr
                  ? "Ajouter et évaluer"
                  : "Add & Score Partner"}
            </button>
          </div>
        </form>
      )}

      {/* Mandatory Human Verification Governance Notice */}
      <div className="mt-4 flex items-center gap-2.5 rounded-lg border border-caution/30 bg-caution/10 px-4 py-2.5 text-xs text-caution">
        <AlertCircle className="h-4 w-4 shrink-0 text-caution" />
        <span>
          {data?.governance_notice ??
            (isFr ? DEFAULT_GOVERNANCE_NOTICE_FR : DEFAULT_GOVERNANCE_NOTICE_EN)}
        </span>
      </div>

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
        <div className="mt-4 rounded-lg border border-dashed border-border bg-surface-raised/40 p-6 text-center text-xs text-muted">
          {isFr
            ? "Aucun partenaire local pour cet appel d'offres pour le moment. Utilisez « Ajouter un partenaire »."
            : "No local partners for this tender yet. Use “Add partner” to add one."}
        </div>
      ) : data ? (
        <div className="mt-5 space-y-3">
          {data.items.map((partner: PartnerScoreItem) => (
            <article
              key={partner.partner_id}
              data-testid={`partner-card-${partner.partner_id}`}
              className="rounded-xl border border-[var(--border-default)] bg-[var(--bg-surface)] p-4"
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="rounded bg-[var(--bg-surface-raised)] px-2 py-0.5 font-mono text-xs font-semibold text-[var(--text-muted)]">
                      #{partner.rank}
                    </span>
                    <h3 className="text-sm font-semibold text-[var(--text-primary)]">
                      {partner.legal_name}
                    </h3>
                    <span className="font-mono text-xs text-[var(--text-muted)]">
                      ({partner.country})
                    </span>
                    {partner.eligible ? (
                      <span className="inline-flex items-center gap-1 rounded-full border border-success/35 bg-success/10 px-2.5 py-0.5 font-mono text-[11px] font-semibold text-success">
                        <CheckCircle2 className="h-3 w-3" />
                        {isFr ? "ÉLIGIBLE" : "ELIGIBLE"}
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 rounded-full border border-critical/35 bg-critical/10 px-2.5 py-0.5 font-mono text-[11px] font-semibold text-critical">
                        <XCircle className="h-3 w-3" />
                        {isFr ? "INÉLIGIBLE (CONTRÔLE D'ÉLIGIBILITÉ)" : "INELIGIBLE (ELIGIBILITY CHECK)"}
                      </span>
                    )}
                  </div>
                  <div className="flex flex-wrap gap-x-4 gap-y-1 font-mono text-[11px] text-[var(--text-muted)]">
                    <span>
                      {isFr ? "Imm. :" : "Reg:"}{" "}
                      {partner.active_registration
                        ? isFr
                          ? "ACTIF"
                          : "ACTIVE"
                        : isFr
                          ? "INACTIF"
                          : "INACTIVE"}
                    </span>
                    <span>
                      {isFr ? "Licence :" : "License:"}{" "}
                      {partner.has_required_license
                        ? isFr
                          ? "OUI"
                          : "YES"
                        : isFr
                          ? "NON"
                          : "NO"}
                    </span>
                    <span>
                      {isFr ? "Exp. fiscale :" : "Tax Exp:"}{" "}
                      {partner.tax_clearance_expires_at}
                    </span>
                    <span>
                      {isFr ? "Sanctions :" : "Sanctions:"}{" "}
                      {partner.sanctions_screening_status}
                    </span>
                  </div>
                </div>

                <div className="text-right">
                  {partner.weighted_score !== null ? (
                    <div className="inline-flex items-center gap-2 rounded-xl border border-[var(--accent-primary)]/40 bg-[var(--accent-primary)]/10 px-3 py-1.5">
                      <Award className="h-4 w-4 text-[var(--accent-highlight)]" />
                      <div>
                        <div className="text-[10px] uppercase tracking-wider text-[var(--text-muted)]">
                          {isFr ? "Adéquation des capacités" : "Capability fit"}
                        </div>
                        <div className="font-mono text-base font-bold tabular-nums text-[var(--text-primary)]">
                          {partner.weighted_score}
                        </div>
                      </div>
                    </div>
                  ) : (
                    <div className="inline-flex items-center gap-1.5 rounded-xl border border-critical/30 bg-critical/10 px-3 py-1.5 font-mono text-xs text-critical">
                      <ShieldAlert className="h-3.5 w-3.5" />
                      {isFr ? "Disqualifié" : "Disqualified"}
                    </div>
                  )}
                </div>
              </div>

              {partner.disqualification_reasons.length > 0 && (
                <ul className="mt-3 space-y-1 rounded-lg border border-critical/30 bg-critical/10 p-2.5 text-xs text-critical">
                  {partner.disqualification_reasons.map((reason, idx) => (
                    <li key={`${reason}-${idx}`}>• {reason}</li>
                  ))}
                </ul>
              )}

              {partner.dimension_scores && (
                <div className="mt-3 grid grid-cols-2 gap-2 border-t border-[var(--border-default)] pt-3 font-mono text-[11px] text-[var(--text-secondary)] sm:grid-cols-4">
                  <span>
                    {isFr ? "Secteur" : "Sector"} ({data.weights.sector_execution ?? "0.35"}):{" "}
                    <strong className="text-[var(--text-primary)]">
                      {partner.dimension_scores.sector_execution}
                    </strong>
                  </span>
                  <span>
                    {isFr ? "Livraison" : "Delivery"} ({data.weights.delivery_reliability ?? "0.25"}):{" "}
                    <strong className="text-[var(--text-primary)]">
                      {partner.dimension_scores.delivery_reliability}
                    </strong>
                  </span>
                  <span>
                    {isFr ? "Finances" : "Finance"} ({data.weights.financial_capacity ?? "0.20"}):{" "}
                    <strong className="text-[var(--text-primary)]">
                      {partner.dimension_scores.financial_capacity}
                    </strong>
                  </span>
                  <span>
                    {isFr ? "Conformité" : "Compliance"} ({data.weights.compliance_maturity ?? "0.20"}):{" "}
                    <strong className="text-[var(--text-primary)]">
                      {partner.dimension_scores.compliance_maturity}
                    </strong>
                  </span>
                </div>
              )}

              {(partner.covers.length > 0 || partner.missing_gaps.length > 0) && (
                <div className="mt-2 flex flex-wrap gap-2 text-[11px]">
                  {partner.covers.map((c) => (
                    <span
                      key={c}
                      className="rounded border border-success/30 bg-success/10 px-2 py-0.5 font-mono text-success"
                    >
                      + {c}
                    </span>
                  ))}
                  {partner.missing_gaps.map((g) => (
                    <span
                      key={g}
                      className="rounded border border-caution/30 bg-caution/10 px-2 py-0.5 font-mono text-caution"
                    >
                      {isFr ? "Écart :" : "Gap:"} {g}
                    </span>
                  ))}
                </div>
              )}
            </article>
          ))}
        </div>
      ) : null}
    </section>
  );
}
