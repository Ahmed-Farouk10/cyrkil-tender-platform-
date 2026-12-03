import { AlertTriangle } from "lucide-react";
import type { ReactNode } from "react";
import { cx } from "./cx";

export interface EmptyStateProps {
  title: ReactNode;
  /** What happened and what to do next. */
  description?: ReactNode;
  /** Usually one <Button>: the next step, or Retry. */
  action?: ReactNode;
  tone?: "neutral" | "error";
  className?: string;
}

export function EmptyState({ title, description, action, tone = "neutral", className }: EmptyStateProps) {
  const error = tone === "error";
  return (
    <div
      role={error ? "alert" : "status"}
      className={cx("flex flex-col items-center gap-2 px-4 py-12 text-center", className)}
    >
      {error ? <AlertTriangle className="h-5 w-5 text-critical" aria-hidden="true" /> : null}
      <p className={cx("text-base font-semibold", error ? "text-critical" : "text-foreground")}>{title}</p>
      {description ? <p className="max-w-[60ch] text-sm text-secondary">{description}</p> : null}
      {action ? <div className="mt-2 flex flex-wrap justify-center gap-2">{action}</div> : null}
    </div>
  );
}
