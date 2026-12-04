/** Pure helpers of the document Q&A panel: citation labels and the quote highlight. No I/O. */

export interface PassageSegment {
  text: string;
  marked: boolean;
}

const escapeRegExp = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** The passage split around the quote. The quote matches whatever whitespace the passage uses. */
export function highlightSegments(passage: string, quote: string): PassageSegment[] {
  const words = quote.trim().split(/\s+/).filter(Boolean);
  const match = words.length === 0 ? null : new RegExp(words.map(escapeRegExp).join("\\s+")).exec(passage);
  if (!match) return [{ text: passage, marked: false }];
  return [
    { text: passage.slice(0, match.index), marked: false },
    { text: match[0], marked: true },
    { text: passage.slice(match.index + match[0].length), marked: false },
  ].filter((segment) => segment.text.length > 0);
}

/** Citation chip text: `p.14 · 4.2`, or `p.14` when the passage has no clause reference. */
export function citationLabel(page: number, clauseRef: string | null): string {
  return clauseRef ? `p.${page} · ${clauseRef}` : `p.${page}`;
}

/** The label every AI sentence carries, in the language of the screen. */
export function aiWordingLabel(fr: boolean): string {
  return fr ? "Formulation IA : vérifiez la citation" : "AI wording: check the quote";
}
