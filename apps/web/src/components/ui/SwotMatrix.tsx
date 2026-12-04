import type { ReactNode } from "react";
import { cx } from "./cx";

export interface SwotCell {
  key: string;
  title: string;
  /** Shown when the quadrant has no point. */
  empty: string;
  count: number;
  children: ReactNode;
}

export interface SwotMatrixProps {
  cells: SwotCell[];
  className?: string;
}

/** The 2×2 SWOT grid. Two columns from 768 px, one column below. */
export function SwotMatrix({ cells, className }: SwotMatrixProps) {
  return (
    <div className={cx("grid grid-cols-1 gap-3 md:grid-cols-2", className)} data-testid="swot-matrix">
      {cells.map((cell) => (
        <section
          key={cell.key}
          aria-labelledby={`swot-${cell.key}`}
          className="min-w-0 rounded-md border border-border bg-surface p-4"
          data-testid={`swot-${cell.key}`}
        >
          <h3 id={`swot-${cell.key}`} className="mb-2 text-sm font-semibold text-foreground">
            {cell.title}
          </h3>
          {cell.count === 0 ? <p className="text-sm text-muted">{cell.empty}</p> : <ul className="space-y-3">{cell.children}</ul>}
        </section>
      ))}
    </div>
  );
}
