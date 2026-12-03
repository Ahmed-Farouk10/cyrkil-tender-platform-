"use client";

import { X } from "lucide-react";
import { useEffect, useId, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { useI18n } from "@/lib/i18n";
import { Button } from "./Button";
import { cx } from "./cx";

export interface OverlayProps {
  open: boolean;
  /** Called on Esc, backdrop click and the close button. Set `open` to false in response. */
  onClose: () => void;
  title: ReactNode;
  description?: ReactNode;
  footer?: ReactNode;
  children: ReactNode;
  "data-testid"?: string;
}

/** Internal base of <Dialog> and <Drawer>: a native modal <dialog>, so focus moves in, the page
 *  behind is inert and focus returns on close. Scroll lock and motion live in globals.css. */
export function Overlay({
  open,
  onClose,
  title,
  description,
  footer,
  children,
  className,
  side,
  "data-testid": testId,
}: OverlayProps & { className: string; side?: "left" | "right" }) {
  const { t } = useI18n();
  const titleId = useId();
  const ref = useRef<HTMLDialogElement>(null);
  const pressedBackdrop = useRef(false);
  // Contents exist only while open or closing.
  const [mounted, setMounted] = useState(open);
  if (open && !mounted) setMounted(true);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open) {
      if (!dialog.open) dialog.showModal();
      return;
    }
    if (dialog.open) dialog.close();
    let stale = false;
    void Promise.allSettled(dialog.getAnimations().map((a) => a.finished)).then(() => {
      if (!stale) setMounted(false);
    });
    return () => {
      stale = true;
    };
  }, [open]);

  // Removed while still open: close first so the browser restores focus.
  useEffect(() => {
    const dialog = ref.current;
    return () => dialog?.close();
  }, []);

  return (
    <dialog
      ref={ref}
      data-testid={testId}
      data-side={side}
      aria-labelledby={titleId}
      onCancel={(e) => {
        if (e.target !== e.currentTarget) return;
        e.preventDefault();
        onClose();
      }}
      onClose={(e) => {
        // The browser can close on its own (a second Esc); keep the caller's state in step.
        if (e.target === e.currentTarget && open && !e.currentTarget.open) onClose();
      }}
      onPointerDown={(e) => {
        pressedBackdrop.current = e.target === e.currentTarget;
      }}
      onClick={(e) => {
        if (pressedBackdrop.current && e.target === e.currentTarget) onClose();
      }}
      className={cx("flex-col overflow-hidden bg-surface p-0 text-foreground shadow-overlay open:flex", className)}
    >
      {mounted ? (
        <>
          <div className="flex items-start justify-between gap-3 border-b border-border px-4 py-3 sm:px-6">
            <div className="min-w-0 self-center">
              <h2 id={titleId} className="text-base font-semibold">
                {title}
              </h2>
              {description ? <p className="mt-1 text-sm text-muted">{description}</p> : null}
            </div>
            <Button variant="ghost" size="sm" iconOnly onClick={onClose} aria-label={t("common.close")}>
              <X className="h-4 w-4" aria-hidden="true" />
            </Button>
          </div>
          <div
            className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-4 sm:p-6"
            style={{ "--sticky-top": "0px" } as CSSProperties}
          >
            {children}
          </div>
          {footer ? (
            <div className="flex flex-wrap justify-end gap-2 border-t border-border px-4 py-3 sm:px-6">{footer}</div>
          ) : null}
        </>
      ) : null}
    </dialog>
  );
}
