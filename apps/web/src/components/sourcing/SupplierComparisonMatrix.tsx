"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Plus, RefreshCw } from "lucide-react";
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
import { addTenderSupplier, BffHttpError, compareSuppliers } from "@/lib/bffClient";
import { formatMoney, formatReadableDate } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import type { SupplierComparisonItem, SupplierComparisonResponse } from "@/lib/types";

interface SupplierComparisonMatrixProps {
  tenderId: string;
  refreshKey: number;
  onDataChanged?: () => void;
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

  const pricingBasisLabel = (basis: string): string => {
    if (basis === "CONFIRMED_QUOTE") {
      return isFr ? "Devis confirmé" : "Confirmed quote";
    }
    if (basis === "INITIAL_ESTIMATE") {
      return isFr ? "Estimation initiale" : "Initial estimate";
    }
    return basis;
  };

  const columns: Column<SupplierComparisonItem>[] = [
    {
      key: "supplier",
      header: isFr ? "Fournisseur" : "Supplier",
      cell: (item) => (
        <div className="min-w-0 space-y-1">
          <div className="font-medium text-foreground">{item.legal_name}</div>
          <div className="text-xs text-muted">
            {roleLabel(item.supplier_role)} · {item.origin_country}
            {item.boq_item_code ? (
              <>
                {" · "}
                <span className="font-mono">{item.boq_item_code}</span>
              </>
            ) : null}
          </div>
          {item.lei_or_reg_number ? (
            <div className="font-mono text-xs text-muted">{item.lei_or_reg_number}</div>
          ) : null}
        </div>
      ),
    },
    {
      key: "compliance",
      header: isFr ? "Conformité" : "Compliance",
      cell: (item) => (
        <div className="space-y-1">
          <StatusBadge code={item.compliance_status} />
          {item.gap_reasons.length > 0 ? (
            <ul className="space-y-0.5 text-xs text-critical">
              {item.gap_reasons.map((gap, idx) => (
                <li key={`${gap}-${idx}`}>{gap}</li>
              ))}
            </ul>
          ) : null}
        </div>
      ),
    },
    {
      key: "sanctions",
      header: t("suppliers.sanctions"),
      cell: (item) => (
        <div className="space-y-1">
          <StatusBadge code={item.sanctions_screening_status} />
          {item.sanctions_source ? (
            <div className="text-xs text-muted break-words">{item.sanctions_source}</div>
          ) : null}
        </div>
      ),
    },
    {
      key: "certs",
      header: t("suppliers.certs"),
      cell: (item) => (
        <div className="space-y-1 text-xs">
          {item.certificates.length === 0 ? (
            <span className="text-muted">{isFr ? "Aucun" : "None"}</span>
          ) : (
            <ul className="space-y-1">
              {item.certificates.map((cert) => (
                <li key={cert.id} className="flex flex-wrap items-center gap-1.5">
                  <span className="font-mono font-medium text-foreground">{cert.cert_code}</span>
                  <span className={cert.is_expiring_before_validity_end ? "text-caution" : "text-muted"}>
                    {formatReadableDate(cert.expires_at, { dateOnly: true, locale })}
                  </span>
                </li>
              ))}
            </ul>
          )}
          {item.missing_certs.length > 0 ? (
            <div className="text-critical">
              {isFr ? "Manquants :" : "Missing:"} {item.missing_certs.join(", ")}
            </div>
          ) : null}
        </div>
      ),
    },
    {
      key: "landedCost",
      header: t("suppliers.landedCostTitle"),
      numeric: true,
      cell: (item) => {
        const quote = item.landed_cost_quotes[0];
        if (!quote) {
          return <span className="text-muted">—</span>;
        }
        return (
          <div className="space-y-1 text-right">
            <div className="font-semibold tabular-nums text-foreground">
              {formatMoney(quote.total_landed_cost, quote.currency, locale)}
            </div>
            <div className="text-xs tabular-nums text-muted">
              {quote.incoterm} · {quote.transit_days}
              {isFr ? " j" : "d"}
            </div>
            <div>
              <StatusBadge
                code={quote.pricing_basis}
                label={pricingBasisLabel(quote.pricing_basis)}
                tone={quote.pricing_basis === "CONFIRMED_QUOTE" ? "success" : "caution"}
              />
            </div>
            <details className="text-left text-xs text-muted">
              <summary className="cursor-pointer text-right">
                {isFr ? "Détail" : "Breakdown"}
              </summary>
              <dl className="mt-2 space-y-1">
                <div className="flex justify-between gap-3">
                  <dt>{isFr ? "Marchandises" : "Goods"}</dt>
                  <dd className="tabular-nums">{formatMoney(quote.goods_value, quote.currency, locale)}</dd>
                </div>
                <div className="flex justify-between gap-3">
                  <dt>{isFr ? "Fret" : "Freight"}</dt>
                  <dd className="tabular-nums">{formatMoney(quote.freight_cost, quote.currency, locale)}</dd>
                </div>
                <div className="flex justify-between gap-3">
                  <dt>{isFr ? "Assurance" : "Insurance"}</dt>
                  <dd className="tabular-nums">{formatMoney(quote.insurance_cost, quote.currency, locale)}</dd>
                </div>
                <div className="flex justify-between gap-3">
                  <dt>{isFr ? "Douane" : "Duty"}</dt>
                  <dd className="tabular-nums">{formatMoney(quote.customs_duty, quote.currency, locale)}</dd>
                </div>
                <div className="flex justify-between gap-3">
                  <dt>{isFr ? "Manutention" : "Handling"}</dt>
                  <dd className="tabular-nums">{formatMoney(quote.handling_inland_cost, quote.currency, locale)}</dd>
                </div>
                <div className="flex justify-between gap-3">
                  <dt>{isFr ? "Garantie" : "BG fee"}</dt>
                  <dd className="tabular-nums">{formatMoney(quote.bank_guarantee_fee, quote.currency, locale)}</dd>
                </div>
              </dl>
            </details>
          </div>
        );
      },
    },
  ];

  return (
    <Panel
      flush
      data-testid="supplier-comparison-matrix"
      title={t("suppliers.title")}
      description={
        data ? (
          <span className="tabular-nums">
            {isFr
              ? `Version v${data.version_number} · Validité : ${data.bid_validity_days} jours${
                  data.validity_end_date
                    ? ` (jusqu'au ${formatReadableDate(data.validity_end_date, { dateOnly: true, locale })})`
                    : ""
                } · ${data.total_suppliers} fournisseurs`
              : `Version v${data.version_number} · Bid validity: ${data.bid_validity_days} days${
                  data.validity_end_date
                    ? ` (until ${formatReadableDate(data.validity_end_date, { dateOnly: true, locale })})`
                    : ""
                } · ${data.total_suppliers} suppliers`}
          </span>
        ) : undefined
      }
      actions={
        <>
          <Button
            size="sm"
            variant="secondary"
            data-testid="toggle-add-supplier-btn"
            onClick={() => setShowAddForm(true)}
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            {isFr ? "Ajouter fournisseur" : "Add supplier"}
          </Button>
          <Button size="sm" loading={loading} onClick={() => void loadComparison()}>
            <RefreshCw className="h-4 w-4 motion-safe:animate-none" aria-hidden="true" />
            {t("common.refresh")}
          </Button>
        </>
      }
    >
      {error ? (
        <div className="p-4 sm:p-6">
          <EmptyState
            tone="error"
            title={isFr ? "Impossible de charger les fournisseurs" : "Could not load suppliers"}
            description={error}
            action={
              <Button onClick={() => void loadComparison()}>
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
          caption={t("suppliers.title")}
          columns={columns}
          rows={data?.items ?? []}
          rowKey={(item) => item.evaluation_id}
          rowTestId={(item) => `supplier-card-${item.supplier_id}`}
          empty={
            <EmptyState
              title={
                isFr
                  ? "Aucun fournisseur qualifié pour cet appel d'offres"
                  : "No suppliers qualified for this tender yet"
              }
              description={
                isFr
                  ? "Ajoutez une usine, un négociant ou un agent pour vérifier les certificats et les sanctions."
                  : "Add a factory, trader, or agent to run certificate and sanctions compliance checks."
              }
              action={
                <Button variant="primary" onClick={() => setShowAddForm(true)}>
                  <Plus className="h-4 w-4" aria-hidden="true" />
                  {isFr ? "Ajouter fournisseur" : "Add supplier"}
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
        title={isFr ? "Ajouter un fournisseur" : "Add supplier"}
        description={
          isFr
            ? "Qualifier une usine, un négociant ou un agent pour cet appel d'offres."
            : "Qualify a factory, trader, or agent for this tender."
        }
        footer={
          <>
            <Button variant="secondary" onClick={() => setShowAddForm(false)}>
              {t("common.cancel")}
            </Button>
            <Button
              type="submit"
              form="add-supplier-form"
              variant="primary"
              loading={submitting}
              disabled={!legalName.trim()}
              data-testid="add-supplier-submit"
            >
              {isFr ? "Qualifier et ajouter" : "Qualify & add supplier"}
            </Button>
          </>
        }
      >
        <form
          id="add-supplier-form"
          onSubmit={(e) => void handleAddSupplier(e)}
          data-testid="add-supplier-form"
          className="space-y-4"
        >
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={isFr ? "Raison sociale" : "Legal name"} id="sup-legal-name">
              <Input
                type="text"
                required
                value={legalName}
                onChange={(e) => setLegalName(e.target.value)}
                placeholder={
                  isFr ? "ex. Nile Electro-Mechanical Co." : "e.g. Nile Electro-Mechanical Co."
                }
                data-testid="add-supplier-name"
              />
            </Field>
            <Field label={isFr ? "Rôle" : "Role"} id="sup-role">
              <Select
                value={supplierRole}
                onChange={(e) =>
                  setSupplierRole(e.target.value as "FACTORY" | "TRADER" | "AGENT")
                }
              >
                <option value="FACTORY">{roleLabel("FACTORY")}</option>
                <option value="TRADER">{roleLabel("TRADER")}</option>
                <option value="AGENT">{roleLabel("AGENT")}</option>
              </Select>
            </Field>
            <Field label={isFr ? "Origine (ISO-2)" : "Origin (ISO-2)"} id="sup-origin">
              <Input
                type="text"
                required
                maxLength={2}
                value={originCountry}
                onChange={(e) => setOriginCountry(e.target.value.toUpperCase())}
                placeholder="DE"
              />
            </Field>
            <Field label={t("suppliers.sanctions")} id="sup-sanctions">
              <Select
                value={sanctionsStatus}
                onChange={(e) =>
                  setSanctionsStatus(e.target.value as "CLEAR" | "NEEDS_REVIEW")
                }
              >
                <option value="CLEAR">{isFr ? "Sans alerte" : "Clear"}</option>
                <option value="NEEDS_REVIEW">{isFr ? "À vérifier" : "Needs review"}</option>
              </Select>
            </Field>
          </div>
          <Field
            label={
              isFr
                ? "Certificats déclarés, non vérifiés (séparés par des virgules)"
                : "Declared certificates, unverified (comma-separated)"
            }
            id="sup-certs"
          >
            <Input
              type="text"
              value={certCodesInput}
              onChange={(e) => setCertCodesInput(e.target.value)}
              placeholder="ISO 9001:2015, CE, IEC 60034-30-1 IE4"
            />
          </Field>
        </form>
      </Dialog>
    </Panel>
  );
}
