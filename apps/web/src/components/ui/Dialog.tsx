"use client";

import { cx } from "./cx";
import { Overlay, type OverlayProps } from "./Overlay";

const SIZES = { sm: "sm:w-[28rem]", md: "sm:w-[40rem]", lg: "sm:w-[56rem]" } as const;

export interface DialogProps extends OverlayProps {
  size?: keyof typeof SIZES;
}

/** Centred modal; full screen under `sm`. For confirmations and short focused forms. */
export function Dialog({ size = "sm", ...props }: DialogProps) {
  return (
    <Overlay
      {...props}
      className={cx(
        "ui-dialog m-auto h-dvh max-h-dvh w-full max-w-full",
        "sm:h-fit sm:max-h-[85dvh] sm:max-w-[calc(100vw-2rem)] sm:rounded-lg sm:border sm:border-border",
        SIZES[size]
      )}
    />
  );
}
