import { Loader2 } from "lucide-react";
import type { ComponentProps } from "react";
import { cx } from "./cx";

export type ButtonVariant = "primary" | "secondary" | "ghost" | "danger";
export type ButtonSize = "sm" | "md";

const VARIANTS: Record<ButtonVariant, string> = {
  primary: "border-transparent bg-primary text-white hover:bg-primary-hover",
  secondary: "border-border-strong bg-surface text-foreground hover:bg-surface-raised",
  ghost: "border-transparent text-secondary hover:bg-surface-raised hover:text-foreground",
  danger: "border-critical/40 bg-critical/10 text-critical hover:border-critical",
};

// 44px touch targets under `sm`; 36px (sm) and 40px (md) from there up.
const SIZES: Record<ButtonSize, { box: string; text: string; square: string }> = {
  sm: { box: "min-h-11 sm:min-h-9", text: "px-3 text-xs", square: "min-w-11 sm:min-w-9" },
  md: { box: "min-h-11 sm:min-h-10", text: "px-4 text-sm", square: "min-w-11 sm:min-w-10" },
};

/** Button styling for links: `<Link className={buttonClass("primary")}>`. */
export function buttonClass(
  variant: ButtonVariant = "secondary",
  size: ButtonSize = "md",
  className?: string,
  iconOnly = false
): string {
  const s = SIZES[size];
  return cx(
    "inline-flex cursor-pointer items-center justify-center gap-2 rounded-md border font-medium",
    "transition-[color,background-color,border-color,opacity,scale] duration-120 ease-out",
    "motion-safe:not-disabled:active:scale-[0.97] disabled:cursor-not-allowed disabled:opacity-50",
    VARIANTS[variant],
    s.box,
    iconOnly ? s.square : s.text,
    className
  );
}

export interface ButtonProps extends ComponentProps<"button"> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  /** Square button holding one icon; give it an `aria-label`. */
  iconOnly?: boolean;
  /** Shows a spinner, disables the button and sets `aria-busy`. */
  loading?: boolean;
}

export function Button({
  variant,
  size,
  iconOnly,
  loading = false,
  disabled,
  className,
  children,
  type = "button",
  ...rest
}: ButtonProps) {
  return (
    <button
      {...rest}
      type={type}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      className={buttonClass(variant, size, className, iconOnly)}
    >
      {loading ? (
        <Loader2 className="h-4 w-4 shrink-0 motion-safe:animate-spin" aria-hidden="true" />
      ) : null}
      {loading && iconOnly ? null : children}
    </button>
  );
}
