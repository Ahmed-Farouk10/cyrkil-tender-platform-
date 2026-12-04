/** Pure helpers of the AI-suggested bid inputs: wording and the confirmed-state update. No I/O. */

import type { BidInputItem, BidInputsResponse, DeadlineKind } from "@/lib/types";

const KIND_EN: Record<DeadlineKind, string> = {
  CLOSING: "Closing",
  ENQUIRY: "Enquiry",
  SITE_VISIT: "Site visit",
  OTHER: "Other",
};

const KIND_FR: Record<DeadlineKind, string> = {
  CLOSING: "Clôture",
  ENQUIRY: "Question",
  SITE_VISIT: "Visite de site",
  OTHER: "Autre",
};

/** The removed-suggestions line: the count is shown, never the removed text. */
export function droppedText(count: number, fr: boolean): string {
  if (fr) {
    return count === 1
      ? "1 suggestion écartée : non étayée par les documents"
      : `${count} suggestions écartées : non étayées par les documents`;
  }
  return count === 1
    ? "1 suggestion removed: not supported by the documents"
    : `${count} suggestions removed: not supported by the documents`;
}

export function deadlineKindLabel(kind: DeadlineKind, fr: boolean): string {
  return (fr ? KIND_FR : KIND_EN)[kind];
}

/** The same extraction with one item marked confirmed by `confirmedBy`. Every other item is unchanged. */
export function withConfirmed(data: BidInputsResponse, itemKey: string, confirmedBy: string): BidInputsResponse {
  const mark = (items: BidInputItem[]): BidInputItem[] =>
    items.map((item) =>
      item.item_key === itemKey
        ? { ...item, verification_status: "CONFIRMED" as const, confirmed_by: confirmedBy }
        : item
    );
  return {
    ...data,
    mandatory_conditions: mark(data.mandatory_conditions),
    evaluation_criteria: mark(data.evaluation_criteria),
    required_forms: mark(data.required_forms),
    deadlines: mark(data.deadlines),
  };
}
