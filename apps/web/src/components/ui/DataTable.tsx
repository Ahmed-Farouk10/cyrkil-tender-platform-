"use client";

import type { CSSProperties, MouseEvent, ReactNode } from "react";
import { useI18n } from "@/lib/i18n";
import { cx } from "./cx";
import { EmptyState } from "./EmptyState";

export interface Column<T> {
  key: string;
  header: string;
  cell: (row: T) => ReactNode;
  /** Right-aligned with tabular figures. */
  numeric?: boolean;
  className?: string;
}

export interface DataTableProps<T> {
  /** Accessible name of the table; not shown. */
  caption: string;
  columns: Column<T>[];
  rows: T[];
  rowKey: (row: T) => string;
  /** Makes the whole row clickable. Keyboard users get a button in the first column, so keep
   *  that cell to inline content (text and spans, no links or buttons). */
  onRowClick?: (row: T) => void;
  rowTestId?: (row: T) => string;
  /** Shown instead of the table when there are no rows. */
  empty?: ReactNode;
  /** Scroll inside this height; otherwise the header sticks below the app header. */
  maxHeight?: string;
}

const INTERACTIVE = "a,button,input,select,textarea,label,summary";

/** Borderless: put it in `<Panel flush>`. Under `sm` each row stacks into labelled lines. */
export function DataTable<T>({
  caption,
  columns,
  rows,
  rowKey,
  onRowClick,
  rowTestId,
  empty,
  maxHeight,
}: DataTableProps<T>) {
  const { t } = useI18n();
  if (rows.length === 0) return <>{empty ?? <EmptyState title={t("common.empty")} />}</>;

  const clickRow = (row: T) => (event: MouseEvent) => {
    // Controls inside the row handle themselves; a text selection is not a click.
    if ((event.target as Element).closest(INTERACTIVE) || window.getSelection()?.toString()) return;
    onRowClick?.(row);
  };

  // The explicit roles keep table semantics once `display` changes under `sm`.
  const table = (
    <table role="table" className="w-full border-separate border-spacing-0 text-sm max-sm:block">
      <caption className="sr-only">{caption}</caption>
      <thead role="rowgroup" className="max-sm:sr-only">
        <tr role="row">
          {columns.map((col) => (
            <th
              key={col.key}
              role="columnheader"
              scope="col"
              className={cx(
                "sticky top-[var(--sticky-top,0px)] z-10 border-b border-border bg-surface px-4 py-3 text-xs font-medium text-muted sm:px-6",
                col.numeric ? "text-right" : "text-left",
                col.className
              )}
            >
              {col.header}
            </th>
          ))}
        </tr>
      </thead>
      <tbody role="rowgroup" className="max-sm:block">
        {rows.map((row) => (
          <tr
            key={rowKey(row)}
            role="row"
            data-testid={rowTestId?.(row)}
            onClick={onRowClick ? clickRow(row) : undefined}
            className={cx(
              "group transition-colors hover:bg-surface-raised max-sm:block max-sm:border-b max-sm:border-border max-sm:py-3 max-sm:last:border-b-0",
              onRowClick && "cursor-pointer"
            )}
          >
            {columns.map((col, index) => (
              <td
                key={col.key}
                role="cell"
                className={cx(
                  "border-b border-border px-4 py-3 align-top group-last:border-b-0 sm:px-6",
                  "max-sm:block max-sm:border-b-0 max-sm:py-1",
                  index > 0 && "max-sm:flex max-sm:items-baseline max-sm:justify-between max-sm:gap-4",
                  col.numeric && "text-right tabular-nums",
                  col.className
                )}
              >
                {index > 0 ? (
                  <span aria-hidden="true" className="shrink-0 text-xs text-muted sm:hidden">
                    {col.header}
                  </span>
                ) : null}
                {index === 0 && onRowClick ? (
                  <button
                    type="button"
                    onClick={() => onRowClick(row)}
                    className="block w-full cursor-pointer rounded-sm text-left max-sm:min-h-11"
                  >
                    {col.cell(row)}
                  </button>
                ) : (
                  <span className="min-w-0 break-words">{col.cell(row)}</span>
                )}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );

  // Wide tables scroll inside their panel instead of spilling past its edge.
  // The box becomes the sticky header's scroll parent, so the header offset must be 0 inside it.
  if (!maxHeight)
    return (
      <div className="relative max-w-full overflow-x-auto" style={{ "--sticky-top": "0px" } as CSSProperties}>
        {table}
      </div>
    );
  return (
    <div
      role="region"
      aria-label={caption}
      tabIndex={0}
      // `relative` keeps sr-only (absolute) cells inside this box; otherwise they stretch the page.
      className="relative overflow-auto"
      style={{ maxHeight, "--sticky-top": "0px" } as CSSProperties}
    >
      {table}
    </div>
  );
}
