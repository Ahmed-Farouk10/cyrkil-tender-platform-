import type { ComponentProps, ReactNode } from "react";
import { cx } from "./cx";

export interface PanelProps extends Omit<ComponentProps<"section">, "title"> {
  title?: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  /** No body padding, for tables and divided lists. */
  flush?: boolean;
}

/** The one container. Never put a Panel inside a Panel: separate with `divide-y` instead. */
export function Panel({
  title,
  description,
  actions,
  flush = false,
  className,
  children,
  ...rest
}: PanelProps) {
  return (
    <section
      {...rest}
      className={cx("min-w-0 rounded-lg border border-border bg-surface shadow-panel", className)}
    >
      {title || actions ? (
        <header className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-4 py-3 sm:px-6">
          <div className="min-w-0">
            {title ? <h2 className="text-base font-semibold text-foreground">{title}</h2> : null}
            {description ? <p className="mt-1 text-sm text-muted">{description}</p> : null}
          </div>
          {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
        </header>
      ) : null}
      <div className={flush ? undefined : "p-4 sm:p-6"}>{children}</div>
    </section>
  );
}
