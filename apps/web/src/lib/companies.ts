import type { OrganisationFact } from "@/lib/types";

/** Order in which a dossier lists its fact kinds. Kinds not listed here come last. */
export const FACT_KIND_ORDER = [
  "LEGAL_NAME",
  "LEI",
  "REGISTRY_NUMBER",
  "COUNTRY",
  "ADDRESS",
  "ENTITY_STATUS",
  "REGISTRATION_STATUS",
  "RENEWAL_DATE",
  "CERTIFICATE",
  "PAST_AWARD",
  "CAPACITY",
  "DOCUMENT",
  "OTHER",
] as const;

/** Facts grouped by kind, in FACT_KIND_ORDER. Within a kind, the order the server sent is kept. */
export function groupFactsByKind(facts: readonly OrganisationFact[]): { kind: string; facts: OrganisationFact[] }[] {
  const groups = new Map<string, OrganisationFact[]>();
  for (const fact of facts) {
    groups.set(fact.kind, [...(groups.get(fact.kind) ?? []), fact]);
  }
  const rank = (kind: string) => {
    const index = FACT_KIND_ORDER.indexOf(kind as (typeof FACT_KIND_ORDER)[number]);
    return index === -1 ? FACT_KIND_ORDER.length : index;
  };
  return [...groups.entries()]
    .sort(([left], [right]) => rank(left) - rank(right))
    .map(([kind, list]) => ({ kind, facts: list }));
}

/**
 * A second person confirms a fact. The person who recorded it is not offered the button; the server refuses it too.
 * When the signed-in name is unknown, the button is offered and the server decides.
 */
export function canConfirmFact(
  fact: Pick<OrganisationFact, "status" | "recorded_by_name">,
  actorName: string | null
): boolean {
  return fact.status === "NEEDS_REVIEW" && (actorName === null || fact.recorded_by_name !== actorName);
}

/** "0.3333" becomes "33%". Null when no rate is shown. */
export function formatRatePercent(rate: string | null): string | null {
  if (rate === null) return null;
  const value = Number(rate);
  return Number.isFinite(value) ? `${Math.round(value * 100)}%` : null;
}

/** The backend's error code from a BFF error detail, e.g. "SAME_PERSON_CANNOT_CONFIRM", or null. */
export function errorCodeOf(detail: unknown): string | null {
  if (typeof detail === "object" && detail !== null && "code" in detail) {
    const code = (detail as { code: unknown }).code;
    return typeof code === "string" ? code : null;
  }
  return null;
}
