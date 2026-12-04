"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { AlertCircle, Plus, RefreshCw } from "lucide-react";
import {
  Button,
  DataTable,
  Dialog,
  EmptyState,
  Field,
  Input,
  Panel,
  Select,
  Skeleton,
  StatusBadge,
  type Column,
} from "@/components/ui";
import { addTenderPartner, BffHttpError, scorePartners } from "@/lib/bffClient";
import { formatQty, formatReadableDate } from "@/lib/format";
import { SanctionsScreening } from "@/components/sourcing/SanctionsScreening";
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

function isZeroScore(val: string | null | undefined): boolean {
  return !val || /^0+(\.0+)?$/.test(val.trim());
}

function isUnscoredPartner(partner: PartnerScoreItem): boolean {
  if (!partner.eligible) return false;
  if (!isZeroScore(partner.weighted_score)) return false;
  if (!partner.dimension_scores) return true;
  return (
    isZeroScore(partner.dimension_scores.sector_execution) &&
    isZeroScore(partner.dimension_scores.delivery_reliability) &&
    isZeroScore(partner.dimension_scores.financial_capacity) &&
    isZeroScore(partner.dimension_scores.compliance_maturity)
  );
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
    form.legalName.trim().length >= 2 &&
    /^[A-Z]{2}$/.test(form.country) &&
    form.taxExpiry !== "";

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

  const allUnscored = Boolean(
    data && data.items.length > 0 && data.items.every((item) => isUnscoredPartner(item))
  );

  const columns: Column<PartnerScoreItem>[] = [
    {
      key: "partner",
      header: isFr ? "Partenaire" : "Partner",
      cell: (partner) => (
        <div className="min-w-0 space-y-1">
          <div className="font-medium text-foreground">
            <span className="mr-2 tabular-nums text-muted">#{partner.rank}</span>
            {partner.legal_name} ({partner.country})
          </div>
          <div className="text-xs text-muted">
            {isFr ? "Imm. :" : "Reg:"}{" "}
            {partner.active_registration
              ? isFr
                ? "actif"
                : "active"
              : isFr
                ? "inactif"
                : "inactive"}{" "}
            · {isFr ? "Licence :" : "License:"}{" "}
            {partner.has_required_license ? (isFr ? "oui" : "yes") : isFr ? "non" : "no"} ·{" "}
            {isFr ? "Exp. fiscale :" : "Tax exp:"}{" "}
            {formatReadableDate(partner.tax_clearance_expires_at, { dateOnly: true, locale })}
          </div>
          {partner.covers.length > 0 || partner.missing_gaps.length > 0 ? (
            <div className="flex flex-wrap gap-2 text-xs">
              {partner.covers.map((c) => (
                <span key={c} className="text-success">
                  + {c}
                </span>
              ))}
              {partner.missing_gaps.map((g) => (
                <span key={g} className="text-caution">
                  {isFr ? "Écart :" : "Gap:"} {g}
                </span>
              ))}
            </div>
          ) : null}
        </div>
      ),
    },
    {
      key: "eligibility",
      header: isFr ? "Statut" : "Status",
      cell: (partner) => {
        const unscored = isUnscoredPartner(partner);
        return (
          <div className="space-y-1">
            {unscored ? (
              <StatusBadge
                code="UNSCORED"
                tone="neutral"
                label={isFr ? "Non évalué pour cet appel d'offres" : "Not scored for this tender"}
              />
            ) : partner.eligible ? (
              <StatusBadge code="ELIGIBLE" />
            ) : (
              <StatusBadge code="INELIGIBLE" />
            )}
            {partner.disqualification_reasons.length > 0 ? (
              <ul className="space-y-0.5 text-xs text-critical">
                {partner.disqualification_reasons.map((reason, idx) => (
                  <li key={`${reason}-${idx}`}>{reason}</li>
                ))}
              </ul>
            ) : null}
          </div>
        );
      },
    },
    {
      key: "sanctions",
      header: t("suppliers.sanctions"),
      cell: (partner) => (
        <SanctionsScreening
          key={partner.partner_id}
          subject="partner"
          id={partner.partner_id}
          name={partner.legal_name}
          legacyStatus={partner.sanctions_screening_status}
          onChanged={() => { void runScoring(); }}
        />
      ),
    },
    {
      key: "score",
      header: isFr ? "Adéquation" : "Capability fit",
      numeric: true,
      cell: (partner) => {
        if (isUnscoredPartner(partner)) {
          return (
            <span className="text-xs text-muted">
              {isFr ? "Non évalué pour cet appel d'offres" : "Not scored for this tender"}
            </span>
          );
        }
        if (partner.weighted_score === null) {
          return (
            <span className="text-xs text-critical">
              {isFr ? "Disqualifié" : "Disqualified"}
            </span>
          );
        }
        return (
          <div className="space-y-1 text-right">
            <div className="font-semibold tabular-nums text-foreground">
              {formatQty(partner.weighted_score, locale)}
            </div>
            {partner.dimension_scores ? (
              <div className="text-xs tabular-nums text-muted">
                {isFr ? "Secteur" : "Sector"} {formatQty(partner.dimension_scores.sector_execution, locale)} ·{" "}
                {isFr ? "Livraison" : "Delivery"} {formatQty(partner.dimension_scores.delivery_reliability, locale)} ·{" "}
                {isFr ? "Fin." : "Fin."} {formatQty(partner.dimension_scores.financial_capacity, locale)} ·{" "}
                {isFr ? "Conf." : "Comp."} {formatQty(partner.dimension_scores.compliance_maturity, locale)}
              </div>
            ) : null}
          </div>
        );
      },
    },
  ];

  return (
    <Panel
      flush
      data-testid="partner-consortium-panel"
      title={
        isFr
          ? "Partenaires locaux : éligibilité et capacités"
          : "Local partners: eligibility and capability"
      }
      description={
        data ? (
          <span className="tabular-nums">
            {allUnscored
              ? isFr
                ? `${data.total_partners} partenaire(s) · Non évalués pour cet appel d'offres`
                : `${data.total_partners} partner(s) · Not scored for this tender`
              : isFr
                ? `${data.eligible_count} / ${data.total_partners} éligibles · Fin de validité : ${formatReadableDate(data.validity_end_date, { dateOnly: true, locale })}`
                : `${data.eligible_count} / ${data.total_partners} eligible · Validity end: ${formatReadableDate(data.validity_end_date, { dateOnly: true, locale })}`}
          </span>
        ) : undefined
      }
      actions={
        <>
          <Button
            size="sm"
            variant="secondary"
            data-testid="toggle-add-partner-btn"
            onClick={() => setShowAddForm(true)}
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            {isFr ? "Ajouter un partenaire" : "Add partner"}
          </Button>
          <Button size="sm" loading={loading} onClick={() => void runScoring()}>
            <RefreshCw className="h-4 w-4 motion-safe:animate-none" aria-hidden="true" />
            {t("partners.recalculate")}
          </Button>
        </>
      }
    >
      <div className="border-b border-border bg-caution/10 px-4 py-3 text-xs text-caution sm:px-6">
        <span className="inline-flex items-center gap-2">
          <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>
            {data?.governance_notice ??
              (isFr ? DEFAULT_GOVERNANCE_NOTICE_FR : DEFAULT_GOVERNANCE_NOTICE_EN)}
          </span>
        </span>
      </div>

      {error ? (
        <div className="p-4 sm:p-6">
          <EmptyState
            tone="error"
            title={isFr ? "Impossible de charger les partenaires" : "Could not load partners"}
            description={error}
            action={
              <Button onClick={() => void runScoring()}>
                {isFr ? "Réessayer" : "Retry"}
              </Button>
            }
          />
        </div>
      ) : loading && !data ? (
        <div className="p-4 sm:p-6">
          <Skeleton lines={4} />
        </div>
      ) : (
        <DataTable
          caption={isFr ? "Partenaires locaux" : "Local partners"}
          columns={columns}
          rows={data?.items ?? []}
          rowKey={(partner) => partner.partner_id}
          rowTestId={(partner) => `partner-card-${partner.partner_id}`}
          empty={
            <EmptyState
              title={
                isFr
                  ? "Aucun partenaire local pour cet appel d'offres"
                  : "No local partners for this tender yet"
              }
              description={
                isFr
                  ? "Ajoutez un partenaire local pour évaluer son éligibilité."
                  : "Add a local partner to evaluate eligibility."
              }
              action={
                <Button variant="primary" onClick={() => setShowAddForm(true)}>
                  <Plus className="h-4 w-4" aria-hidden="true" />
                  {isFr ? "Ajouter un partenaire" : "Add partner"}
                </Button>
              }
            />
          }
        />
      )}

      <Dialog
        open={showAddForm}
        onClose={() => setShowAddForm(false)}
        size="md"
        title={isFr ? "Ajouter un partenaire local" : "Add a local partner"}
        description={
          isFr
            ? "Immatriculation, licence, certificats et sanctions restent non vérifiés jusqu'à contrôle."
            : "Registration, license, certificates, and sanctions start unverified until checked."
        }
        footer={
          <>
            <Button variant="secondary" onClick={() => setShowAddForm(false)}>
              {t("common.cancel")}
            </Button>
            <Button
              type="submit"
              form="add-partner-form"
              variant="primary"
              loading={submitting}
              disabled={!canSubmit}
              data-testid="add-partner-submit"
            >
              {isFr ? "Ajouter et évaluer" : "Add & score partner"}
            </Button>
          </>
        }
      >
        <form
          id="add-partner-form"
          onSubmit={(e) => void handleAddPartner(e)}
          data-testid="add-partner-form"
          className="space-y-4"
        >
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={isFr ? "Raison sociale" : "Legal name"} id="partner-legal-name">
              <Input
                type="text"
                required
                minLength={2}
                maxLength={200}
                value={form.legalName}
                onChange={(e) => setField("legalName", e.target.value)}
                data-testid="add-partner-name"
              />
            </Field>
            <Field label={isFr ? "Pays (ISO-2)" : "Country (ISO-2)"} id="partner-country">
              <Input
                type="text"
                required
                maxLength={2}
                pattern="[A-Z]{2}"
                value={form.country}
                onChange={(e) => setField("country", e.target.value.toUpperCase())}
                placeholder="FR"
                data-testid="add-partner-country"
              />
            </Field>
            <Field
              label={isFr ? "Expiration attestation fiscale" : "Tax clearance expiry"}
              id="partner-tax-expiry"
            >
              <Input
                type="date"
                required
                value={form.taxExpiry}
                onChange={(e) => setField("taxExpiry", e.target.value)}
                data-testid="add-partner-tax-expiry"
              />
            </Field>
            <Field label={t("suppliers.sanctions")} id="partner-sanctions">
              <Select
                value={form.sanctions}
                onChange={(e) => setField("sanctions", e.target.value)}
              >
                <option value="NEEDS_REVIEW">{isFr ? "À vérifier" : "Needs review"}</option>
                <option value="FLAGGED">{isFr ? "Signalé" : "Flagged"}</option>
                <option value="BLOCKED">{isFr ? "Bloqué" : "Blocked"}</option>
              </Select>
            </Field>
          </div>
          <Field
            label={
              isFr
                ? "Capacités couvertes (séparées par des virgules)"
                : "Capabilities covered (comma-separated)"
            }
            id="partner-covers"
          >
            <Input
              type="text"
              value={form.covers}
              onChange={(e) => setField("covers", e.target.value)}
              placeholder={
                isFr ? "Installation de pompes, maintenance" : "Pump installation, maintenance"
              }
            />
          </Field>
          <Field
            label={
              isFr
                ? "Certificats déclarés, non vérifiés (séparés par des virgules)"
                : "Declared certificates, unverified (comma-separated)"
            }
            id="partner-certs"
          >
            <Input
              type="text"
              value={form.certifications}
              onChange={(e) => setField("certifications", e.target.value)}
              placeholder="ISO 9001:2015, CE"
            />
          </Field>
        </form>
      </Dialog>
    </Panel>
  );
}
