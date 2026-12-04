import { foldText } from "./sectors";

export interface Matchable {
  title: string;
  /** Official reference, e.g. "TED-2026-418920". Matched exactly before anything else. */
  ref?: string;
}

/**
 * Filters and ranks by accent-folded text. Every word of the query must appear in the title or ref.
 * Order: exact ref, ref prefix, title prefix, word prefix in the title, anything else. Ties keep input order.
 */
export function rankMatches<T extends Matchable>(query: string, items: readonly T[], limit = Infinity): T[] {
  const q = foldText(query);
  if (!q) return items.slice(0, limit);
  const words = q.split(" ");
  const scored: { item: T; score: number; index: number }[] = [];
  items.forEach((item, index) => {
    const ref = foldText(item.ref ?? "");
    const title = foldText(item.title);
    if (!words.every((word) => `${ref} ${title}`.includes(word))) return;
    const score =
      ref === q ? 0 : ref.startsWith(q) ? 1 : title.startsWith(q) ? 2 : ` ${title}`.includes(` ${q}`) ? 3 : 4;
    scored.push({ item, score, index });
  });
  scored.sort((a, b) => a.score - b.score || a.index - b.index);
  return scored.slice(0, limit).map((entry) => entry.item);
}

export interface ShortcutEvent {
  key: string;
  metaKey: boolean;
  ctrlKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
}

/** Cmd+K on macOS, Ctrl+K elsewhere. */
export function isPaletteShortcut(event: ShortcutEvent, isMac: boolean): boolean {
  if (event.altKey || event.shiftKey || event.key.toLowerCase() !== "k") return false;
  return isMac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
}
