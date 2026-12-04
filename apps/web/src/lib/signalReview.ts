/**
 * Pure helpers of early-signal review: which decision each signal has, and which signals a filter shows.
 * The list from core-api is newest first, so the first decision seen for a signal is its current one.
 */
import type { SignalDecision, SignalReviewItem } from "@/lib/types";

export type SignalFilter = "ALL" | "UNREVIEWED" | SignalDecision;

export function latestReviewBySignal(reviews: SignalReviewItem[]): Map<string, SignalReviewItem> {
  const bySignal = new Map<string, SignalReviewItem>();
  for (const review of reviews) {
    if (!bySignal.has(review.signal_id)) bySignal.set(review.signal_id, review);
  }
  return bySignal;
}

export function matchesFilter(
  signalId: string,
  reviews: Map<string, SignalReviewItem>,
  filter: SignalFilter
): boolean {
  if (filter === "ALL") return true;
  const review = reviews.get(signalId);
  if (filter === "UNREVIEWED") return review === undefined;
  return review?.status === filter;
}

/** A dismissal is saved only with a reason in words; a confirmation needs none. */
export function canSave(status: SignalDecision, note: string): boolean {
  return status === "CONFIRMED" || note.trim().length > 0;
}
