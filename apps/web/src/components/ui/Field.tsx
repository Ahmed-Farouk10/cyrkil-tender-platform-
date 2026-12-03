"use client";

import { createContext, useContext, useId, type ReactNode } from "react";
import { cx } from "./cx";

const FieldContext = createContext<{ id: string; describedBy?: string; invalid: boolean } | null>(null);

export interface FieldProps {
  label: ReactNode;
  hint?: ReactNode;
  error?: ReactNode;
  /** Set the control's id here, not on the control. Generated when omitted. */
  id?: string;
  className?: string;
  /** One <Input>, <Select> or <Textarea>. */
  children: ReactNode;
}

export function Field({ label, hint, error, id, className, children }: FieldProps) {
  const generated = useId();
  const controlId = id ?? generated;
  const describedBy = cx(Boolean(hint) && `${controlId}-hint`, Boolean(error) && `${controlId}-error`);
  return (
    <div className={cx("flex min-w-0 flex-col gap-1", className)}>
      <label htmlFor={controlId} className="text-sm font-medium text-foreground">
        {label}
      </label>
      <FieldContext.Provider
        value={{ id: controlId, describedBy: describedBy || undefined, invalid: Boolean(error) }}
      >
        {children}
      </FieldContext.Provider>
      {hint ? (
        <p id={`${controlId}-hint`} className="text-xs text-muted">
          {hint}
        </p>
      ) : null}
      {error ? (
        <p id={`${controlId}-error`} role="alert" className="text-xs font-medium text-critical">
          {error}
        </p>
      ) : null}
    </div>
  );
}

/** Wires a control to its surrounding Field. 16px text on touch stops iOS zooming on focus. */
export function useFieldControl(props: {
  id?: string;
  className?: string;
  "aria-describedby"?: string;
  "aria-invalid"?: boolean | "true" | "false" | "grammar" | "spelling";
}) {
  const field = useContext(FieldContext);
  return {
    id: props.id ?? field?.id,
    "aria-describedby": props["aria-describedby"] ?? field?.describedBy,
    "aria-invalid": props["aria-invalid"] ?? (field?.invalid || undefined),
    className: cx(
      "w-full min-w-0 rounded-md border border-border-control bg-surface px-3 text-base text-foreground sm:text-sm",
      "min-h-11 transition-colors placeholder:text-muted sm:min-h-10 aria-invalid:border-critical",
      "disabled:cursor-not-allowed disabled:opacity-50",
      props.className
    ),
  };
}
