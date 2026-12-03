"use client";

import { useState, type FormEvent } from "react";
import { Info } from "lucide-react";
import { Button, Drawer, Field, Input, Select, StatusBadge } from "@/components/ui";
import { BffHttpError, calculateLandedCost } from "@/lib/bffClient";
import { formatMoney } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import { percentToDecimalFraction, isPercentageInRange } from "@/lib/percent";
import type {
  IncotermType,
  LandedCostCalculateResponse,
  PricingBasisType,
} from "@/lib/types";

interface LandedCostCalculatorProps {
  tenderId: string;
  open: boolean;
  onClose: () => void;
}

const INCOTERMS: IncotermType[] = ["EXW", "FOB", "CIF", "CIP", "DAP", "DDP"];
const DECIMAL_RE = /^(?:\d+(?:\.\d+)?|\.\d+)$/;
const INTEGER_RE = /^\d+$/;

function isValidNonNegativeDecimal(raw: string): boolean {
  return DECIMAL_RE.test(raw.trim());
}

export function LandedCostCalculator({
  tenderId,
  open,
  onClose,
}: LandedCostCalculatorProps) {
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

  function clearFieldError(key: string) {
    if (!fieldErrors[key]) return;
    setFieldErrors((prev) => {
      const next = { ...prev };
      delete next[key];
      return next;
    });
  }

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

  const pricingBasisLabel = (basis: PricingBasisType): string =>
    basis === "CONFIRMED_QUOTE"
      ? isFr
        ? "Devis confirmé"
        : "Confirmed quote"
      : isFr
        ? "Estimation initiale"
        : "Initial estimate";

  return (
    <Drawer
      open={open}
      onClose={onClose}
      title={t("suppliers.landedCostTitle")}
      description={
        isFr
          ? "Calcul Incoterms 2020 exact à partir de la valeur des marchandises."
          : "Incoterms 2020 calculation with exact decimal arithmetic."
      }
      data-testid="landed-cost-calculator"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t("common.close")}
          </Button>
          <Button
            type="submit"
            form="landed-cost-form"
            variant="primary"
            loading={loading}
            data-testid="calculate-landed-cost-btn"
          >
            {t("suppliers.calculate")}
          </Button>
        </>
      }
    >
      <div className="space-y-6">
        <form
          id="landed-cost-form"
          onSubmit={(e) => void handleSubmit(e)}
          noValidate
          className="space-y-6"
        >
          {/* Goods */}
          <fieldset className="space-y-3">
            <legend className="text-sm font-semibold text-foreground">
              {isFr ? "Marchandises" : "Goods"}
            </legend>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field
                label={isFr ? "Valeur des marchandises *" : "Goods value *"}
                id="lc-goods-value"
                error={fieldErrors.goodsValue}
              >
                <Input
                  type="text"
                  inputMode="decimal"
                  value={goodsValue}
                  placeholder={isFr ? "ex. 100000.00" : "e.g. 100000.00"}
                  onChange={(e) => {
                    setGoodsValue(e.target.value);
                    clearFieldError("goodsValue");
                  }}
                />
              </Field>
              <Field label={isFr ? "Devise" : "Currency"} id="lc-currency">
                <Input
                  type="text"
                  value={currency}
                  onChange={(e) => setCurrency(e.target.value.toUpperCase())}
                  maxLength={10}
                  placeholder="EUR"
                />
              </Field>
              <Field label="Incoterm 2020" id="lc-incoterm">
                <Select
                  value={incoterm}
                  onChange={(e) => setIncoterm(e.target.value as IncotermType)}
                >
                  {INCOTERMS.map((term) => (
                    <option key={term} value={term}>
                      {term}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label={isFr ? "Base tarifaire" : "Pricing basis"} id="lc-basis">
                <Select
                  value={pricingBasis}
                  onChange={(e) => setPricingBasis(e.target.value as PricingBasisType)}
                >
                  <option value="CONFIRMED_QUOTE">{pricingBasisLabel("CONFIRMED_QUOTE")}</option>
                  <option value="INITIAL_ESTIMATE">{pricingBasisLabel("INITIAL_ESTIMATE")}</option>
                </Select>
              </Field>
            </div>
          </fieldset>

          {/* Transport */}
          <fieldset className="space-y-3 border-t border-border pt-4">
            <legend className="text-sm font-semibold text-foreground">
              {isFr ? "Transport" : "Transport"}
            </legend>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field
                label={isFr ? "Fret export" : "Export freight"}
                id="lc-export-freight"
                error={fieldErrors.exportFreight}
              >
                <Input
                  type="text"
                  inputMode="decimal"
                  value={exportFreight}
                  placeholder="0.00"
                  onChange={(e) => {
                    setExportFreight(e.target.value);
                    clearFieldError("exportFreight");
                  }}
                />
              </Field>
              <Field
                label={isFr ? "Assurance maritime" : "Marine insurance"}
                id="lc-marine-insurance"
                error={fieldErrors.marineInsurance}
              >
                <Input
                  type="text"
                  inputMode="decimal"
                  value={marineInsurance}
                  placeholder="0.00"
                  onChange={(e) => {
                    setMarineInsurance(e.target.value);
                    clearFieldError("marineInsurance");
                  }}
                />
              </Field>
              <Field
                label={isFr ? "Manutention portuaire" : "Port handling"}
                id="lc-port-handling"
                error={fieldErrors.portHandling}
              >
                <Input
                  type="text"
                  inputMode="decimal"
                  value={portHandling}
                  placeholder="0.00"
                  onChange={(e) => {
                    setPortHandling(e.target.value);
                    clearFieldError("portHandling");
                  }}
                />
              </Field>
              <Field
                label={isFr ? "Transport intérieur" : "Inland transport"}
                id="lc-inland-transport"
                error={fieldErrors.inlandTransport}
              >
                <Input
                  type="text"
                  inputMode="decimal"
                  value={inlandTransport}
                  placeholder="0.00"
                  onChange={(e) => {
                    setInlandTransport(e.target.value);
                    clearFieldError("inlandTransport");
                  }}
                />
              </Field>
              <Field
                label={isFr ? "Délai de transit (jours)" : "Transit days"}
                id="lc-transit-days"
                error={fieldErrors.transitDays}
              >
                <Input
                  type="text"
                  inputMode="numeric"
                  value={transitDays}
                  placeholder={isFr ? "ex. 18" : "e.g. 18"}
                  onChange={(e) => {
                    setTransitDays(e.target.value);
                    clearFieldError("transitDays");
                  }}
                />
              </Field>
            </div>
          </fieldset>

          {/* Duty & finance */}
          <fieldset className="space-y-3 border-t border-border pt-4">
            <legend className="text-sm font-semibold text-foreground">
              {isFr ? "Droits & garanties" : "Duty & finance"}
            </legend>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field
                label={isFr ? "Taux de droits de douane (%)" : "Customs duty rate (%)"}
                id="lc-duty-rate"
                error={fieldErrors.customsDutyPercent}
              >
                <Input
                  type="text"
                  inputMode="decimal"
                  value={customsDutyPercent}
                  placeholder={isFr ? "ex. 5 (pour 5 %)" : "e.g. 5 (for 5%)"}
                  onChange={(e) => {
                    setCustomsDutyPercent(e.target.value);
                    clearFieldError("customsDutyPercent");
                  }}
                />
              </Field>
              <Field
                label={isFr ? "Frais de garantie bancaire" : "Bank guarantee fee"}
                id="lc-bank-fee"
                error={fieldErrors.bankGuaranteeFee}
              >
                <Input
                  type="text"
                  inputMode="decimal"
                  value={bankGuaranteeFee}
                  placeholder="0.00"
                  onChange={(e) => {
                    setBankGuaranteeFee(e.target.value);
                    clearFieldError("bankGuaranteeFee");
                  }}
                />
              </Field>
            </div>
            <label className="flex min-h-11 items-center gap-2 text-sm text-foreground sm:min-h-9">
              <input
                type="checkbox"
                checked={dutyExempt}
                onChange={(e) => setDutyExempt(e.target.checked)}
                className="h-4 w-4 accent-primary"
              />
              <span>{isFr ? "Exonéré de droits de douane" : "Duty exempt"}</span>
            </label>
          </fieldset>

          {error ? (
            <p role="alert" className="text-sm text-critical">
              {t("common.error")}: {error}
            </p>
          ) : null}
        </form>

        {result ? (
          <div
            data-testid="landed-cost-result"
            className="space-y-4 border-t border-border pt-4"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <StatusBadge
                  code={result.pricing_basis}
                  label={pricingBasisLabel(result.pricing_basis)}
                  tone={result.pricing_basis === "CONFIRMED_QUOTE" ? "success" : "caution"}
                />
                <span className="text-xs tabular-nums text-secondary">
                  {result.incoterm} · {result.transit_days}
                  {isFr ? " j" : "d"}
                </span>
              </div>
              <div className="text-lg font-semibold tabular-nums text-foreground">
                {formatMoney(result.breakdown.total_landed_cost, result.currency, locale)}
              </div>
            </div>

            {result.normalized_legs.length > 0 ? (
              <div className="flex items-start gap-2 rounded-md border border-border bg-surface-raised p-3 text-xs text-secondary">
                <Info className="mt-0.5 h-4 w-4 shrink-0 text-accent-text" aria-hidden="true" />
                <span>
                  {t("suppliers.normalizedNotice")}: {result.normalized_legs.join(", ")}
                </span>
              </div>
            ) : null}

            <dl className="divide-y divide-border rounded-md border border-border text-sm">
              {[
                [isFr ? "Valeur marchandises" : "Goods value", result.breakdown.goods_value],
                [isFr ? "Fret export" : "Export freight", result.breakdown.export_freight],
                [isFr ? "Assurance maritime" : "Marine insurance", result.breakdown.marine_insurance],
                [isFr ? "Droits de douane" : "Customs duty", result.breakdown.customs_duty],
                [isFr ? "Manutention portuaire" : "Port handling", result.breakdown.port_handling],
                [isFr ? "Transport intérieur" : "Inland transport", result.breakdown.inland_transport],
                [isFr ? "Garantie bancaire" : "Bank guarantee fee", result.breakdown.bank_guarantee_fee],
                [isFr ? "Coût rendu total" : "Total landed cost", result.breakdown.total_landed_cost],
              ].map(([label, val]) => (
                <div key={label} className="flex items-center justify-between gap-4 px-3 py-2">
                  <dt className="text-secondary">{label}</dt>
                  <dd className="font-medium tabular-nums text-foreground">
                    {formatMoney(val, result.currency, locale)}
                  </dd>
                </div>
              ))}
            </dl>
          </div>
        ) : null}
      </div>
    </Drawer>
  );
}
