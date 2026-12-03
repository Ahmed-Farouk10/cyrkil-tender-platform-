"use client";

import { cx } from "./cx";
import { Overlay, type OverlayProps } from "./Overlay";

export interface DrawerProps extends OverlayProps {
  side?: "left" | "right";
}

/** Edge sheet for secondary content that keeps the page in mind: menu, help, alerts, forms. */
export function Drawer({ side = "right", ...props }: DrawerProps) {
  return (
    <Overlay
      {...props}
      side={side}
      className={cx(
        "ui-drawer my-0 h-dvh max-h-dvh max-w-full border-border",
        side === "right" ? "mr-0 ml-auto w-full border-l sm:w-[28rem]" : "mr-auto ml-0 w-[min(20rem,85vw)] border-r"
      )}
    />
  );
}
