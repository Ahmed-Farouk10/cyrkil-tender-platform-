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

interface LandedCostCalculatorProps {
  tenderId: string;
}

const INCOTERMS: IncotermType[] = ["EXW", "FOB", "CIF", "CIP", "DAP", "DDP"];

export function LandedCostCalculator({ tenderId }: LandedCostCalculatorProps) {
  const { t } = useI18n();

  const [incoterm, setIncoterm] = useState<IncotermType>("FOB");
  const [pricingBasis, setPricingBasis] =
    useState<PricingBasisType>("CONFIRMED_QUOTE");
  const [currency, setCurrency] = useState("EUR");
  const [goodsValue, setGoodsValue] = useState("100000.0000");
  const [exportFreight, setExportFreight] = useState("4500.0000");
  const [marineInsurance, setMarineInsurance] = useState("750.0000");
  const [customsDutyRate, setCustomsDutyRate] = useState("0.0500");
  const [portHandling, setPortHandling] = useState("1200.0000");
  const [inlandTransport, setInlandTransport] = useState("1800.0000");
  const [bankGuaranteeFee, setBankGuaranteeFee] = useState("950.0000");
  const [transitDays, setTransitDays] = useState("18");
  const [dutyExempt, setDutyExempt] = useState(false);

  const [result, setResult] = useState<LandedCostCalculateResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError(null);
    try {
      const res = await calculateLandedCost(tenderId, {
        incoterm,
        currency,
        pricing_basis: pricingBasis,
        goods_value: goodsValue || "0",
        export_freight: exportFreight || "0",
        marine_insurance: marineInsurance || "0",
        customs_duty_rate: customsDutyRate || "0",
        port_handling: portHandling || "0",
        inland_transport: inlandTransport || "0",
        bank_guarantee_fee: bankGuaranteeFee || "0",
        duty_exempt: dutyExempt,
        transit_days: Number.parseInt(transitDays, 10) || 0,
      });
      setResult(res);
    } catch (err) {
      setError(err instanceof BffHttpError ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }

  return (
    <section
      className="glass-panel rounded-2xl p-6"
      data-testid="landed-cost-calculator"
    >
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[var(--border-default)] pb-4">
        <div className="flex items-center gap-2.5">
          <Calculator className="h-5 w-5 text-[var(--accent-highlight)]" />
          <div>
            <h2 className="text-lg font-semibold tracking-tight text-[var(--text-primary)]">
              {t("suppliers.landedCostTitle")}
            </h2>
            <p className="text-xs text-[var(--text-muted)]">
              Incoterms 2020 · Exact 4-decimal Decimal arithmetic
            </p>
          </div>
        </div>
        <span
          className={`rounded-full border px-3 py-1 font-mono text-xs font-semibold ${
            pricingBasis === "CONFIRMED_QUOTE"
              ? "border-emerald-500/40 bg-emerald-500/15 text-emerald-400"
              : "border-amber-500/40 bg-amber-500/15 text-amber-300"
          }`}
        >
          {pricingBasis}
        </span>
      </div>

      <form onSubmit={(e) => void handleSubmit(e)} className="mt-5 space-y-4">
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
              Pricing Basis
            </span>
            <select
              value={pricingBasis}
              onChange={(e) => setPricingBasis(e.target.value as PricingBasisType)}
              className="w-full rounded-lg border border-[var(--border-default)] bg-[var(--bg-surface)] px-3 py-2 font-mono text-xs text-[var(--text-primary)] focus:border-[var(--accent-highlight)] focus:outline-none"
            >
              <option value="CONFIRMED_QUOTE">CONFIRMED_QUOTE</option>
              <option value="INITIAL_ESTIMATE">INITIAL_ESTIMATE</option>
            </select>
          </label>

          <label className="space-y-1 text-xs">
            <span className="font-medium text-[var(--text-secondary)]">Currency</span>
            <input
              type="text"
              value={currency}
              onChange={(e) => setCurrency(e.target.value.toUpperCase())}
              maxLength={10}
              className="w-full rounded-lg border border-[var(--border-default)] bg-[var(--bg-surface)] px-3 py-2 font-mono text-xs text-[var(--text-primary)] focus:border-[var(--accent-highlight)] focus:outline-none"
            />
          </label>

          <label className="space-y-1 text-xs">
            <span className="font-medium text-[var(--text-secondary)]">
              Transit Days
            </span>
            <input
              type="number"
              min={0}
              value={transitDays}
              onChange={(e) => setTransitDays(e.target.value)}
              className="w-full rounded-lg border border-[var(--border-default)] bg-[var(--bg-surface)] px-3 py-2 font-mono text-xs tabular-nums text-[var(--text-primary)] focus:border-[var(--accent-highlight)] focus:outline-none"
            />
          </label>
        </div>

        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {[
            { label: "Goods Value", val: goodsValue, set: setGoodsValue },
            { label: "Export Freight", val: exportFreight, set: setExportFreight },
            { label: "Marine Insurance", val: marineInsurance, set: setMarineInsurance },
            { label: "Customs Duty Rate", val: customsDutyRate, set: setCustomsDutyRate },
            { label: "Port Handling", val: portHandling, set: setPortHandling },
            { label: "Inland Transport", val: inlandTransport, set: setInlandTransport },
            { label: "Bank Guarantee Fee", val: bankGuaranteeFee, set: setBankGuaranteeFee },
          ].map((field) => (
            <label key={field.label} className="space-y-1 text-xs">
              <span className="font-medium text-[var(--text-secondary)]">
                {field.label}
              </span>
              <input
                type="text"
                inputMode="decimal"
                value={field.val}
                onChange={(e) => field.set(e.target.value)}
                className="w-full rounded-lg border border-[var(--border-default)] bg-[var(--bg-surface)] px-3 py-2 font-mono text-xs tabular-nums text-[var(--text-primary)] focus:border-[var(--accent-highlight)] focus:outline-none"
              />
            </label>
          ))}

          <label className="flex items-center gap-2 self-end rounded-lg border border-[var(--border-default)] bg-[var(--bg-surface)] px-3 py-2 text-xs text-[var(--text-secondary)]">
            <input
              type="checkbox"
              checked={dutyExempt}
              onChange={(e) => setDutyExempt(e.target.checked)}
              className="h-4 w-4 accent-[var(--accent-primary)]"
            />
            <span>Duty Exempt</span>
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
            <span className="text-xs text-rose-400">
              {t("common.error")}: {error}
            </span>
          )}
        </div>
      </form>

      {result && (
        <div
          className="mt-5 rounded-xl border border-[var(--border-default)] bg-[var(--bg-surface)] p-4"
          data-testid="landed-cost-result"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-default)] pb-3">
            <div className="flex items-center gap-2">
              <span
                className={`rounded-full border px-2.5 py-0.5 font-mono text-[11px] font-semibold ${
                  result.pricing_basis === "CONFIRMED_QUOTE"
                    ? "border-emerald-500/40 bg-emerald-500/15 text-emerald-400"
                    : "border-amber-500/40 bg-amber-500/15 text-amber-300"
                }`}
              >
                {result.pricing_basis}
              </span>
              <span className="font-mono text-xs text-[var(--text-secondary)]">
                {result.incoterm} · {result.transit_days}d · Rate {result.customs_duty_rate}
              </span>
            </div>
            <div className="font-mono text-lg font-bold tabular-nums text-[var(--accent-highlight)]">
              {result.breakdown.total_landed_cost} {result.currency}
            </div>
          </div>

          {result.normalized_legs.length > 0 && (
            <div className="mt-3 flex items-center gap-2 rounded-lg border border-cyan-500/30 bg-cyan-500/10 px-3 py-2 text-xs text-cyan-200">
              <Info className="h-4 w-4 shrink-0 text-cyan-400" />
              <span>
                {t("suppliers.normalizedNotice")}: {result.normalized_legs.join(", ")}
              </span>
            </div>
          )}

          <div className="mt-3 grid grid-cols-2 gap-2 font-mono text-xs sm:grid-cols-4">
            {[
              ["Goods Value", result.breakdown.goods_value],
              ["Export Freight", result.breakdown.export_freight],
              ["Marine Insurance", result.breakdown.marine_insurance],
              ["Customs Duty", result.breakdown.customs_duty],
              ["Port Handling", result.breakdown.port_handling],
              ["Inland Transport", result.breakdown.inland_transport],
              ["Bank Guarantee Fee", result.breakdown.bank_guarantee_fee],
              ["Total Landed Cost", result.breakdown.total_landed_cost],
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
