"use client";

import { Search } from "lucide-react";
import { useEffect, useId, useRef, useState, type KeyboardEvent, type RefObject } from "react";
import { Button, cx, Dialog, Input, StatusBadge } from "@/components/ui";
import { listWorkspaceTenders } from "@/lib/bffClient";
import { isPaletteShortcut, rankMatches } from "@/lib/commandPalette";
import { useI18n } from "@/lib/i18n";
import { WORKSPACE_VIEWS, type WorkspaceTab } from "@/lib/navigation";
import type { TenderSummaryItem } from "@/lib/types";

const MAX_TENDERS = 8;

export function isMacPlatform(): boolean {
  return typeof navigator !== "undefined" && /Mac|iPhone|iPad|iPod/.test(navigator.platform || navigator.userAgent);
}

/** Calls `onOpen` on Cmd+K (macOS) or Ctrl+K (elsewhere). Stable `onOpen` avoids re-binding. */
export function useCommandPaletteShortcut(onOpen: () => void) {
  useEffect(() => {
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (!isPaletteShortcut(event, isMacPlatform())) return;
      event.preventDefault();
      onOpen();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onOpen]);
}

/** Header button that shows the shortcut for the current platform. */
export function CommandPaletteTrigger({
  onOpen,
  buttonRef,
}: {
  onOpen: () => void;
  buttonRef: RefObject<HTMLButtonElement | null>;
}) {
  const { t } = useI18n();
  const [mac, setMac] = useState(false);
  useEffect(() => {
    setMac(isMacPlatform());
  }, []);
  return (
    <Button
      ref={buttonRef}
      variant="secondary"
      size="sm"
      data-testid="command-palette-trigger"
      onClick={onOpen}
      aria-keyshortcuts={mac ? "Meta+K" : "Control+K"}
      className="text-secondary"
    >
      <Search className="h-4 w-4 shrink-0" aria-hidden="true" />
      <span className="max-md:sr-only">{t("palette.trigger")}</span>
      <kbd className="font-sans text-xs text-muted max-md:hidden">{mac ? "⌘K" : "Ctrl K"}</kbd>
    </Button>
  );
}

interface Entry {
  key: string;
  kind: "view" | "tender" | "action";
  title: string;
  ref?: string;
  simulated?: boolean;
  run: () => void;
}

export interface CommandPaletteProps {
  open: boolean;
  onClose: () => void;
  onTabChange: (tab: WorkspaceTab) => void;
  onOpenTender: (tenderId: string) => void;
  /** Focus goes back here when the palette closes. */
  triggerRef: RefObject<HTMLButtonElement | null>;
}

/** Pages, the tracked tenders and a few actions. Modal: native dialog gives focus trap and Esc. */
export function CommandPalette({ open, onClose, onTabChange, onOpenTender, triggerRef }: CommandPaletteProps) {
  const { t } = useI18n();
  const inputRef = useRef<HTMLInputElement>(null);
  const wasOpen = useRef(false);
  const listId = useId();
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const [tenders, setTenders] = useState<TenderSummaryItem[] | null>(null);
  const [tendersFailed, setTendersFailed] = useState(false);

  // Fetched once per open. Reset on open so each session starts empty.
  useEffect(() => {
    if (!open) return;
    setQuery("");
    setActive(0);
    setTenders(null);
    setTendersFailed(false);
    let mounted = true;
    listWorkspaceTenders()
      .then((res) => {
        if (mounted) setTenders(res.items);
      })
      .catch(() => {
        if (mounted) setTendersFailed(true);
      });
    return () => {
      mounted = false;
    };
  }, [open]);

  // Runs after the dialog opens, so the input wins over the dialog's first focusable (the close button).
  useEffect(() => {
    if (open) {
      inputRef.current?.focus();
      wasOpen.current = true;
    } else if (wasOpen.current) {
      wasOpen.current = false;
      triggerRef.current?.focus();
    }
  }, [open, triggerRef]);

  const close = () => onClose();
  const choose = (entry: Entry) => {
    close();
    entry.run();
  };

  const destinations: Entry[] = WORKSPACE_VIEWS.map((view) => ({
    key: `view:${view}`,
    kind: "view",
    title: t(`nav.${view}`),
    run: () => onTabChange(view),
  }));
  const actions: Entry[] = [
    { key: "action:find-tenders", kind: "action", title: t("palette.findTenders"), run: () => onTabChange("search") },
  ];
  const tenderEntries: Entry[] = (tenders ?? []).map((item) => ({
    key: `tender:${item.id}`,
    kind: "tender",
    title: item.title,
    ref: item.external_ref,
    simulated: item.is_simulated_seed,
    run: () => onOpenTender(item.id),
  }));

  const results = [
    ...rankMatches(query, [...destinations, ...actions]),
    ...rankMatches(query, tenderEntries, MAX_TENDERS),
  ];
  const index = Math.min(active, results.length - 1);
  const optionId = (i: number) => `${listId}-${i}`;
  const kindLabel: Record<Entry["kind"], string> = {
    view: t("palette.kindView"),
    tender: t("palette.kindTender"),
    action: t("palette.kindAction"),
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "ArrowDown" && results.length) {
      event.preventDefault();
      setActive((i) => (i + 1) % results.length);
    } else if (event.key === "ArrowUp" && results.length) {
      event.preventDefault();
      setActive((i) => (i - 1 + results.length) % results.length);
    } else if (event.key === "Enter" && results.length) {
      event.preventDefault();
      choose(results[index]);
    }
  };

  return (
    <Dialog open={open} onClose={close} title={t("palette.title")} size="md" data-testid="command-palette-dialog">
      <Input
        ref={inputRef}
        type="text"
        role="combobox"
        aria-label={t("palette.title")}
        aria-expanded="true"
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={results.length ? optionId(index) : undefined}
        autoComplete="off"
        spellCheck={false}
        placeholder={t("palette.placeholder")}
        value={query}
        onChange={(event) => {
          setQuery(event.target.value);
          setActive(0);
        }}
        onKeyDown={onKeyDown}
        data-testid="command-palette-input"
        className="h-11 text-base sm:h-10 sm:text-sm"
      />
      {tendersFailed ? <p className="mt-3 text-xs text-caution">{t("palette.loadFailed")}</p> : null}
      {results.length === 0 ? (
        <p role="status" className="px-3 py-6 text-center text-sm text-muted">
          {tenders === null && !tendersFailed && query.trim() ? t("palette.loading") : t("palette.none")}
        </p>
      ) : null}
      <ul id={listId} role="listbox" aria-label={t("palette.results")} className="mt-3 space-y-1">
        {results.map((entry, i) => (
          <li
            key={entry.key}
            id={optionId(i)}
            role="option"
            aria-selected={i === index}
            data-testid="command-palette-item"
            data-kind={entry.kind}
            onMouseMove={() => setActive(i)}
            onClick={() => choose(entry)}
            className={cx(
              "flex min-h-11 cursor-pointer items-center justify-between gap-3 rounded-md px-3 py-2 text-sm",
              i === index ? "bg-surface-raised text-foreground" : "text-secondary"
            )}
          >
            <span className="min-w-0">
              <span className="block truncate font-medium text-foreground">{entry.title}</span>
              {entry.ref ? <span className="block truncate text-xs text-muted">{entry.ref}</span> : null}
            </span>
            <span className="flex shrink-0 items-center gap-2">
              {entry.simulated ? <StatusBadge code="SIMULATED_TRIAL_SEED" /> : null}
              <span className="text-xs text-muted">{kindLabel[entry.kind]}</span>
            </span>
          </li>
        ))}
      </ul>
    </Dialog>
  );
}
