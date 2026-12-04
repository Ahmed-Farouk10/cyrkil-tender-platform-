/**
 * The context the executive brief cannot read from the database: the source registry's coverage for the tender's
 * country, and the countries of the confirmed early signals. Pure; the panel fetches the signals and reviews.
 */
import type { EarlySignal } from "@/lib/earlySignals";
import { COUNTRY_CODES, coverageLevel, sourcesForCountry } from "./sourceRegistry";
import { latestReviewBySignal } from "./signalReview";
import type { ExecBriefContext, SignalReviewItem } from "@/lib/types";

/** Country name to ISO code, from the runtime's own region names. The World Bank feed gives names, not codes. */
function codeByName(): Map<string, string> {
  const names = new Intl.DisplayNames(["en"], { type: "region" });
  const byName = new Map<string, string>();
  for (const code of COUNTRY_CODES) {
    try {
      const name = names.of(code);
      if (name) byName.set(name.toLowerCase(), code);
    } catch {
      // A code the runtime cannot name is simply not matched.
    }
  }
  return byName;
}

/** Coverage of the tender's country, and the national sources not connected for it, as the registry states them. */
export function registryContext(country: string): ExecBriefContext["registry"] {
  const sources = sourcesForCountry(country)
    .filter((s) => !s.portal && s.reason !== undefined && Array.isArray(s.countries) && s.countries.includes(country))
    .map((s) => s.name);
  return { coverage: coverageLevel(country), sources };
}

/** The confirmed World Bank signals whose country the feed names, as ISO codes. Signals the feed no longer lists are left out. */
export function confirmedSignalCountries(
  signals: EarlySignal[],
  reviews: SignalReviewItem[]
): ExecBriefContext["signal_countries"] {
  const byName = codeByName();
  const countryOf = new Map(signals.map((s): [string, string | null] => [s.id, s.country]));
  const out: ExecBriefContext["signal_countries"] = [];
  for (const [signalId, review] of latestReviewBySignal(reviews)) {
    if (review.signal_source !== "WORLD_BANK" || review.status !== "CONFIRMED") continue;
    const name = countryOf.get(signalId);
    const code = name ? byName.get(name.toLowerCase()) : undefined;
    if (code) out.push({ signal_id: signalId, country: code });
  }
  return out;
}
