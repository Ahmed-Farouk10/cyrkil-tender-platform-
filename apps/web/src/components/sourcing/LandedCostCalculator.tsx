"use client";

import { useState, type FormEvent } from "react";
import { Calculator, Info } from "lucide-react";
import { BffHttpError, calculateLandedCost } from "@/lib/bffClient";
import { useI18n } from "@/lib/i18n";
import type {
  IncotermType,
  LandedCostCalculateResponse,
  PricingBasisType,
} from "@/lib/types";
import { isPercentageInRange, percentToDecimalFraction } from "@/lib/percent";

interface LandedCostCalculatorProps {
  tenderId: string;
}

const INCOTERMS: IncotermType[] = ["EXW", "FOB", "CIF", "CIP", "DAP", "DDP"];
const DECIMAL_RE = /^(?:\d+(?:\.\d+)?|\.\d+)$/;
const INTEGER_RE = /^\d+$/;

function isValidNonNegativeDecimal(raw: string): boolean {
  return DECIMAL_RE.test(raw.trim());
}


export function LandedCostCalculator({ tenderId }: LandedCostCalculatorProps) {
  const { locale, t } = useI18n();
  const isFr = locale === "fr";

  const [incoterm, setIncoterm] = useState<IncotermType>("FOB");
  const [pricingBasis, setPricingBasis] =
    useState<PricingBasisType>("CONFIRMED_QUOTE");
  const [currency, setCurrency] = useState("EUR");
  const [goodsValue, setGoodsValue] = useState("");
  const [exportFreight, setExportFreight] = useState("");
  const [marineInsurance, setMarineInsurance] = useState("");
  const [customsDutyPercent, setCustomsDutyPercent] = useState("");
  const [portHandling, setPortHandling] = useState("");
  const [inlandTransport, setInlandTransport] = useState("");
  const [bankGuaranteeFee, setBankGuaranteeFee] = useState("");
  const [transitDays, setTransitDays] = useState("");
  const [dutyExempt, setDutyExempt] = useState(false);

  const [result, setResult] = useState<LandedCostCalculateResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  function validateInputs(): Record<string, string> {
    const errs: Record<string, string> = {};

    if (!goodsValue.trim()) {
      errs.goodsValue = isFr
        ? "La valeur des marchandises est requise."
        : "Goods value is required.";
    } else if (!isValidNonNegativeDecimal(goodsValue)) {
      errs.goodsValue = isFr
        ? "Saisissez un nombre décimal positif valide."
        : "Enter a valid non-negative decimal.";
    }

    const optionalMoneyFields: Array<{ key: string; val: string; en: string; fr: string }> = [
      { key: "exportFreight", val: exportFreight, en: "Export freight", fr: "Fret export" },
      { key: "marineInsurance", val: marineInsurance, en: "Marine insurance", fr: "Assurance maritime" },
      { key: "portHandling", val: portHandling, en: "Port handling", fr: "Manutention portuaire" },
      { key: "inlandTransport", val: inlandTransport, en: "Inland transport", fr: "Transport intérieur" },
      { key: "bankGuaranteeFee", val: bankGuaranteeFee, en: "Bank guarantee fee", fr: "Frais de garantie bancaire" },
    ];

    for (const f of optionalMoneyFields) {
      if (f.val.trim() !== "" && !isValidNonNegativeDecimal(f.val)) {
        errs[f.key] = isFr
          ? `${f.fr} : saisissez un nombre décimal positif valide.`
          : `${f.en}: enter a valid non-negative decimal.`;
      }
    }

    if (customsDutyPercent.trim() !== "" && !isPercentageInRange(customsDutyPercent)) {
      errs.customsDutyPercent = isFr
        ? "Le taux de douane doit être compris entre 0 et 100 %."
        : "Customs duty rate must be between 0 and 100%.";
    }

    if (transitDays.trim() !== "" && !INTEGER_RE.test(transitDays.trim())) {
      errs.transitDays = isFr
        ? "Le délai de transit doit être un entier positif ou nul."
        : "Transit days must be a non-negative integer.";
    }

    return errs;
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    const validationErrors = validateInputs();
    setFieldErrors(validationErrors);
    if (Object.keys(validationErrors).length > 0) {
      return;
    }

    setLoading(true);
    try {
      const res = await calculateLandedCost(tenderId, {
        incoterm,
        currency,
        pricing_basis: pricingBasis,
        goods_value: goodsValue.trim(),
        export_freight: exportFreight.trim() || "0",
        marine_insurance: marineInsurance.trim() || "0",
        customs_duty_rate: customsDutyPercent.trim()
          ? percentToDecimalFraction(customsDutyPercent)
          : "0",
        port_handling: portHandling.trim() || "0",
        inland_transport: inlandTransport.trim() || "0",
        bank_guarantee_fee: bankGuaranteeFee.trim() || "0",
        duty_exempt: dutyExempt,
        transit_days: transitDays.trim() ? Number.parseInt(transitDays.trim(), 10) : 0,
      });
      setResult(res);
    } catch (err) {
      setError(err instanceof BffHttpError ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }

  const pricingBasisLabel = (basis: PricingBasisType): string => {
    if (basis === "CONFIRMED_QUOTE") {
      return isFr ? "Devis confirmé" : "Confirmed Quote";
    }
    return isFr ? "Estimation initiale" : "Initial Estimate";
  };

  const moneyFields = [
    {
      key: "goodsValue",
      label: isFr ? "Valeur des marchandises *" : "Goods Value *",
      placeholder: isFr ? "ex. 100000.0000" : "e.g. 100000.0000",
      val: goodsValue,
      set: setGoodsValue,
    },
    {
      key: "exportFreight",
      label: isFr ? "Fret export" : "Export Freight",
      placeholder: "0.0000",
      val: exportFreight,
      set: setExportFreight,
    },
    {
      key: "marineInsurance",
      label: isFr ? "Assurance maritime" : "Marine Insurance",
      placeholder: "0.0000",
      val: marineInsurance,
      set: setMarineInsurance,
    },
    {
      key: "customsDutyPercent",
      label: isFr ? "Taux de droits de douane (%)" : "Customs Duty Rate (%)",
      placeholder: isFr ? "ex. 5 (pour 5 %)" : "e.g. 5 (for 5%)",
      val: customsDutyPercent,
      set: setCustomsDutyPercent,
    },
    {
      key: "portHandling",
      label: isFr ? "Manutention portuaire" : "Port Handling",
      placeholder: "0.0000",
      val: portHandling,
      set: setPortHandling,
    },
    {
      key: "inlandTransport",
      label: isFr ? "Transport intérieur" : "Inland Transport",
      placeholder: "0.0000",
      val: inlandTransport,
      set: setInlandTransport,
    },
    {
      key: "bankGuaranteeFee",
      label: isFr ? "Frais de garantie bancaire" : "Bank Guarantee Fee",
      placeholder: "0.0000",
      val: bankGuaranteeFee,
      set: setBankGuaranteeFee,
    },
  ];

  return (
    <section
      className="glass-panel rounded-xl p-6"
      data-testid="landed-cost-calculator"
    >
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-border pb-4">
        <div className="flex items-center gap-2.5">
          <Calculator className="h-4 w-4 text-primary" />
          <div>
            <h2 className="text-base font-semibold tracking-tight text-foreground sm:text-lg">
              {t("suppliers.landedCostTitle")}
            </h2>
            <p className="text-xs text-muted">
              {isFr
                ? "Incoterms 2020 · Calcul exact à 4 décimales"
                : "Incoterms 2020 · Exact 4-decimal arithmetic"}
            </p>
          </div>
        </div>
        <span
          className={`rounded-md border px-2.5 py-1 font-mono text-xs font-semibold ${
            pricingBasis === "CONFIRMED_QUOTE"
              ? "border-success/30 bg-success/10 text-success"
              : "border-caution/30 bg-caution/10 text-caution"
          }`}
        >
          {pricingBasisLabel(pricingBasis)}
        </span>
      </div>

      <form onSubmit={(e) => void handleSubmit(e)} noValidate className="mt-5 space-y-4">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <label className="space-y-1 text-xs">
            <span className="font-medium text-[var(--text-secondary)]">
              Incoterm 2020
            </span>
            <select
              value={incoterm}
              onChange={(e) => setIncoterm(e.target.value as IncotermType)}
              className="w-full rounded-lg border border-[var(--border-default)] bg-[var(--bg-surface)] px-3 py-2 font-mono text-xs text-[var(--text-primary)] focus:border-[var(--accent-highlight)] focus:outline-none"
            >
              {INCOTERMS.map((term) => (
                <option key={term} value={term}>
                  {term}
                </option>
              ))}
            </select>
          </label>

          <label className="space-y-1 text-xs">
            <span className="font-medium text-[var(--text-secondary)]">
              {isFr ? "Base tarifaire" : "Pricing Basis"}
            </span>
            <select
              value={pricingBasis}
              onChange={(e) => setPricingBasis(e.target.value as PricingBasisType)}
              className="w-full rounded-lg border border-[var(--border-default)] bg-[var(--bg-surface)] px-3 py-2 font-mono text-xs text-[var(--text-primary)] focus:border-[var(--accent-highlight)] focus:outline-none"
            >
              <option value="CONFIRMED_QUOTE">
                {pricingBasisLabel("CONFIRMED_QUOTE")}
              </option>
              <option value="INITIAL_ESTIMATE">
                {pricingBasisLabel("INITIAL_ESTIMATE")}
              </option>
            </select>
          </label>

          <label className="space-y-1 text-xs">
            <span className="font-medium text-[var(--text-secondary)]">
              {isFr ? "Devise" : "Currency"}
            </span>
            <input
              type="text"
              value={currency}
              onChange={(e) => setCurrency(e.target.value.toUpperCase())}
              maxLength={10}
              placeholder="EUR"
              className="w-full rounded-lg border border-[var(--border-default)] bg-[var(--bg-surface)] px-3 py-2 font-mono text-xs text-[var(--text-primary)] focus:border-[var(--accent-highlight)] focus:outline-none"
            />
          </label>

          <label className="space-y-1 text-xs">
            <span className="font-medium text-[var(--text-secondary)]">
              {isFr ? "Délai de transit (jours)" : "Transit Days"}
            </span>
            <input
              type="text"
              inputMode="numeric"
              value={transitDays}
              onChange={(e) => {
                setTransitDays(e.target.value);
                if (fieldErrors.transitDays) {
                  setFieldErrors((prev) => {
                    const next = { ...prev };
                    delete next.transitDays;
                    return next;
                  });
                }
              }}
              placeholder={isFr ? "ex. 18" : "e.g. 18"}
              className="w-full rounded-lg border border-[var(--border-default)] bg-[var(--bg-surface)] px-3 py-2 font-mono text-xs tabular-nums text-[var(--text-primary)] focus:border-[var(--accent-highlight)] focus:outline-none"
            />
            {fieldErrors.transitDays && (
              <p className="text-[11px] text-critical">{fieldErrors.transitDays}</p>
            )}
          </label>
        </div>

        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {moneyFields.map((field) => (
            <label key={field.key} className="space-y-1 text-xs">
              <span className="font-medium text-[var(--text-secondary)]">
                {field.label}
              </span>
              <input
                type="text"
                inputMode="decimal"
                value={field.val}
                placeholder={field.placeholder}
                onChange={(e) => {
                  field.set(e.target.value);
                  if (fieldErrors[field.key]) {
                    setFieldErrors((prev) => {
                      const next = { ...prev };
                      delete next[field.key];
                      return next;
                    });
                  }
                }}
                className="w-full rounded-lg border border-[var(--border-default)] bg-[var(--bg-surface)] px-3 py-2 font-mono text-xs tabular-nums text-[var(--text-primary)] focus:border-[var(--accent-highlight)] focus:outline-none"
              />
              {fieldErrors[field.key] && (
                <p className="text-[11px] text-critical">{fieldErrors[field.key]}</p>
              )}
            </label>
          ))}

          <label className="flex items-center gap-2 self-end rounded-lg border border-[var(--border-default)] bg-[var(--bg-surface)] px-3 py-2 text-xs text-[var(--text-secondary)]">
            <input
              type="checkbox"
              checked={dutyExempt}
              onChange={(e) => setDutyExempt(e.target.checked)}
              className="h-4 w-4 accent-[var(--accent-primary)]"
            />
            <span>{isFr ? "Exonéré de droits" : "Duty Exempt"}</span>
          </label>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
          <button
            type="submit"
            disabled={loading}
            data-testid="calculate-landed-cost-btn"
            className="btn-cta px-5 py-2 text-xs"
          >
            {loading ? t("common.loading") : t("suppliers.calculate")}
          </button>
          {error && (
            <span className="text-xs text-critical">
              {t("common.error")}: {error}
            </span>
          )}
        </div>
      </form>

      {result && (
        <div
          className="mt-5 rounded-lg border border-border bg-surface-raised/40 p-4"
          data-testid="landed-cost-result"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-3">
            <div className="flex items-center gap-2">
              <span
                className={`rounded-md border px-2 py-0.5 font-mono text-[11px] font-semibold ${
                  result.pricing_basis === "CONFIRMED_QUOTE"
                    ? "border-success/30 bg-success/10 text-success"
                    : "border-caution/30 bg-caution/10 text-caution"
                }`}
              >
                {pricingBasisLabel(result.pricing_basis)}
              </span>
              <span className="font-mono text-xs text-secondary">
                {result.incoterm} · {result.transit_days}
                {isFr ? " j" : "d"} · {isFr ? "Taux" : "Rate"}{" "}
                {result.customs_duty_rate}
              </span>
            </div>
            <div className="font-mono text-lg font-bold tabular-nums text-primary">
              {result.breakdown.total_landed_cost} {result.currency}
            </div>
          </div>

          {result.normalized_legs.length > 0 && (
            <div className="mt-3 flex items-center gap-2 rounded-lg border border-primary/25 bg-primary/10 px-3 py-2 text-xs text-primary">
              <Info className="h-4 w-4 shrink-0 text-primary" />
              <span>
                {t("suppliers.normalizedNotice")}: {result.normalized_legs.join(", ")}
              </span>
            </div>
          )}

          <div className="mt-3 grid grid-cols-2 gap-2 font-mono text-xs sm:grid-cols-4">
            {[
              [
                isFr ? "Valeur marchandises" : "Goods Value",
                result.breakdown.goods_value,
              ],
              [isFr ? "Fret export" : "Export Freight", result.breakdown.export_freight],
              [
                isFr ? "Assurance maritime" : "Marine Insurance",
                result.breakdown.marine_insurance,
              ],
              [isFr ? "Droits de douane" : "Customs Duty", result.breakdown.customs_duty],
              [
                isFr ? "Manutention portuaire" : "Port Handling",
                result.breakdown.port_handling,
              ],
              [
                isFr ? "Transport intérieur" : "Inland Transport",
                result.breakdown.inland_transport,
              ],
              [
                isFr ? "Garantie bancaire" : "Bank Guarantee Fee",
                result.breakdown.bank_guarantee_fee,
              ],
              [
                isFr ? "Coût rendu total" : "Total Landed Cost",
                result.breakdown.total_landed_cost,
              ],
            ].map(([label, val]) => (
              <div
                key={label}
                className="rounded-lg border border-[var(--border-default)] bg-[var(--bg-surface-raised)] p-2.5"
              >
                <div className="text-[10px] uppercase text-[var(--text-muted)]">
                  {label}
                </div>
                <div className="mt-1 font-semibold tabular-nums text-[var(--text-primary)]">
                  {val}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}
