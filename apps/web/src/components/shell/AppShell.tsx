"use client";

import { useCallback, useEffect, useId, useRef, useState, type CSSProperties, type ReactNode } from "react";
import {
  BarChart3,
  Bell,
  Building2,
  ChevronDown,
  CircleHelp,
  FileSearch,
  Gauge,
  Globe,
  Network,
  List,
  LogOut,
  Menu,
  Moon,
  Scale,
  Search,
  ShieldCheck,
  Sun,
  Users,
} from "lucide-react";
import { AlertsDrawer } from "@/components/shell/AlertsDrawer";
import { CommandPalette, CommandPaletteTrigger, useCommandPaletteShortcut } from "@/components/shell/CommandPalette";
import { CreateUserModal } from "@/components/shell/CreateUserModal";
import { CyrkilLogo } from "@/components/shell/CyrkilLogo";
import { Button, cx, Drawer, Select, StatusBadge } from "@/components/ui";
import { SLOW_REQUESTS_EVENT } from "@/lib/bffClient";
import { useI18n } from "@/lib/i18n";
import { codeLabel } from "@/lib/labels";
import type { WorkspaceTab } from "@/lib/navigation";
import { useTheme } from "@/lib/theme";
import type { DemoActor, Locale, TenderSummaryItem } from "@/lib/types";

const NAV_GROUPS: Array<{ heading: string; items: Array<[WorkspaceTab, typeof List]> }> = [
  { heading: "nav.find", items: [["tenders", List], ["search", Search], ["countries", Globe]] },
  { heading: "nav.current", items: [["workspace", FileSearch], ["sourcing", Scale], ["governance", ShieldCheck]] },
  { heading: "nav.research", items: [["market", BarChart3], ["companies", Building2], ["network", Network], ["ai-quality", Gauge]] },
];

const HELP_STEPS: Array<{ tab: WorkspaceTab; key: string }> = [
  { tab: "search", key: "help.find" },
  { tab: "workspace", key: "help.decide" },
  { tab: "sourcing", key: "help.price" },
  { tab: "governance", key: "help.signOff" },
];

const NAV_ITEM =
  "flex min-h-11 w-full cursor-pointer items-center gap-3 rounded-md px-3 text-left text-sm transition-colors lg:min-h-10";
const NAV_IDLE = "font-medium text-secondary hover:bg-surface-raised hover:text-foreground";

function NavList({
  activeTab,
  onSelect,
  testIdPrefix,
}: {
  activeTab: WorkspaceTab;
  onSelect: (tab: WorkspaceTab) => void;
  testIdPrefix: string;
}) {
  const { t } = useI18n();
  return (
    <nav aria-label={t("nav.label")} className="space-y-4">
      {NAV_GROUPS.map((group) => (
        <div key={group.heading}>
          <p className="mb-1 px-3 text-xs font-medium text-muted">{t(group.heading)}</p>
          <ul className="space-y-1">
            {group.items.map(([id, Icon]) => {
              const active = activeTab === id;
              return (
                <li key={id}>
                  <button
                    type="button"
                    data-testid={`${testIdPrefix}-${id}`}
                    aria-current={active ? "page" : undefined}
                    onClick={() => onSelect(id)}
                    className={cx(NAV_ITEM, active ? "bg-surface-raised font-semibold text-foreground" : NAV_IDLE)}
                  >
                    <Icon
                      className={cx("h-4 w-4 shrink-0", active ? "text-accent-text" : "text-muted")}
                      aria-hidden="true"
                    />
                    <span className="min-w-0 truncate">{t(`nav.${id}`)}</span>
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </nav>
  );
}

/** Segmented EN·FR. `testId` goes on the language not in use, so one click on it switches. */
function LanguageSwitch({ testId }: { testId?: string }) {
  const { locale, setLocale, t } = useI18n();
  return (
    <div role="group" aria-label={t("header.language")} className="inline-flex rounded-md border border-border-strong p-0.5">
      {(["en", "fr"] satisfies Locale[]).map((code) => (
        <button
          key={code}
          type="button"
          lang={code}
          data-testid={locale === code ? undefined : testId}
          aria-pressed={locale === code}
          onClick={() => setLocale(code)}
          className={cx(
            "min-h-10 min-w-11 cursor-pointer rounded-sm px-2 text-xs font-semibold transition-colors lg:min-h-8 lg:min-w-9",
            locale === code ? "bg-surface-raised text-foreground" : "text-muted hover:text-foreground"
          )}
        >
          {code.toUpperCase()}
        </button>
      ))}
    </div>
  );
}

function ThemeButton({ testId, className }: { testId?: string; className?: string }) {
  const { theme, toggleTheme } = useTheme();
  const { t } = useI18n();
  const Icon = theme === "dark" ? Sun : Moon;
  return (
    <Button
      variant="ghost"
      size="sm"
      iconOnly
      data-testid={testId}
      onClick={toggleTheme}
      aria-label={t("header.themeToggle")}
      title={t("header.themeToggle")}
      className={className}
    >
      <Icon className="h-4 w-4" aria-hidden="true" />
    </Button>
  );
}

function UserMenu({
  actor,
  onManageUsers,
  onOpenOwnCompany,
}: {
  actor: DemoActor | null;
  onManageUsers: () => void;
  onOpenOwnCompany: () => void;
}) {
  const { locale, t } = useI18n();
  const menuId = useId();
  const menuRef = useRef<HTMLDivElement>(null);
  const [loggingOut, setLoggingOut] = useState(false);
  const role = actor ? codeLabel(actor.role, locale) : "";
  const initials = (actor?.name ?? "")
    .split(" ")
    .map((part) => part[0])
    .filter(Boolean)
    .slice(0, 2)
    .join("")
    .toUpperCase();

  const handleLogout = async () => {
    setLoggingOut(true);
    try {
      await fetch("/api/auth/logout", { method: "POST" });
    } finally {
      window.location.assign("/login");
    }
  };

  // A native popover: Esc, outside click and aria-expanded come from the browser.
  return (
    <>
      <button
        type="button"
        popoverTarget={menuId}
        data-testid={actor ? "signed-in-user" : undefined}
        data-actor={actor?.key}
        title={actor ? `${t("header.actorLabel")} ${actor.name} (${role})` : t("header.account")}
        className="inline-flex min-h-11 min-w-11 cursor-pointer items-center justify-center gap-2 rounded-md px-2 text-sm font-medium text-foreground transition-colors hover:bg-surface-raised lg:min-h-9"
      >
        <span
          aria-hidden="true"
          className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-border-strong text-xs font-semibold"
        >
          {initials || "?"}
        </span>
        <span className="sr-only">{actor ? `${t("header.actorLabel")} ${actor.name} (${role})` : t("header.account")}</span>
        {actor ? (
          <span aria-hidden="true" className="hidden max-w-72 truncate xl:inline">
            {actor.name} <span className="font-normal text-muted">({role})</span>
          </span>
        ) : null}
        <ChevronDown className="h-4 w-4 shrink-0 text-muted max-sm:hidden" aria-hidden="true" />
      </button>

      <div
        ref={menuRef}
        id={menuId}
        popover="auto"
        className="ui-menu fixed inset-auto top-[3.25rem] right-4 m-0 w-64 rounded-lg border border-border-strong bg-surface p-1 text-foreground shadow-overlay lg:right-6"
      >
        {actor ? (
          <div className="border-b border-border px-3 py-2">
            <p className="truncate text-sm font-semibold">{actor.name}</p>
            <p className="text-xs text-muted">{role}</p>
          </div>
        ) : null}
        <div className="pt-1">
          <button
            type="button"
            data-testid="our-company-btn"
            onClick={() => {
              menuRef.current?.hidePopover();
              onOpenOwnCompany();
            }}
            className={cx(NAV_ITEM, NAV_IDLE)}
          >
            <Building2 className="h-4 w-4 text-muted" aria-hidden="true" />
            {t("header.ourCompany")}
          </button>
          {actor?.role === "AUTHORIZED_SIGNATORY" ? (
            <button
              type="button"
              data-testid="users-admin-btn"
              onClick={() => {
                menuRef.current?.hidePopover();
                onManageUsers();
              }}
              className={cx(NAV_ITEM, NAV_IDLE)}
            >
              <Users className="h-4 w-4 text-muted" aria-hidden="true" />
              {t("header.users")}
            </button>
          ) : null}
          <button
            type="button"
            data-testid="logout-btn"
            disabled={loggingOut}
            onClick={() => void handleLogout()}
            className={cx(NAV_ITEM, NAV_IDLE, "disabled:opacity-50")}
          >
            <LogOut className="h-4 w-4 text-muted" aria-hidden="true" />
            {t("header.signOut")}
          </button>
        </div>
      </div>
    </>
  );
}

interface AppShellProps {
  activeTab: WorkspaceTab;
  onTabChange: (tab: WorkspaceTab) => void;
  tenderId: string;
  tenders?: TenderSummaryItem[];
  onSelectTender?: (tenderId: string) => void;
  /** Opens a tender's workspace, as the tender list does. Used by the command palette. */
  onOpenTender: (tenderId: string) => void;
  /** Opens our company's file in the Companies view. */
  onOpenOwnCompany: () => void;
  refreshKey: number;
  actor: DemoActor | null;
  children: ReactNode;
}

/** Shown while a request is taking long, usually the database waking after a quiet period. Clears by itself. */
function SlowRequestsNotice() {
  const { locale } = useI18n();
  const [waiting, setWaiting] = useState(0);
  useEffect(() => {
    const onSlow = (event: Event) => setWaiting((event as CustomEvent<number>).detail);
    window.addEventListener(SLOW_REQUESTS_EVENT, onSlow);
    return () => window.removeEventListener(SLOW_REQUESTS_EVENT, onSlow);
  }, []);
  return (
    <div role="status" aria-live="polite" data-testid="slow-requests-notice">
      {waiting > 0 ? (
        <p className="border-b border-primary/30 bg-primary/10 px-4 py-2 text-sm text-foreground">
          {locale === "fr"
            ? "La base de données redémarre après une période d'inactivité. Votre action se termine dans quelques secondes, inutile de recliquer."
            : "The database is waking up after a quiet period. Your action will finish in a few seconds, no need to click again."}
        </p>
      ) : null}
    </div>
  );
}

export function AppShell({
  activeTab,
  onTabChange,
  tenderId,
  tenders = [],
  onSelectTender,
  onOpenTender,
  onOpenOwnCompany,
  refreshKey,
  actor,
  children,
}: AppShellProps) {
  const { t } = useI18n();
  const [menuOpen, setMenuOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [alertsOpen, setAlertsOpen] = useState(false);
  const [usersOpen, setUsersOpen] = useState(false);
  const [pendingAlertsCount, setPendingAlertsCount] = useState(0);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const paletteTriggerRef = useRef<HTMLButtonElement>(null);
  const openPalette = useCallback(() => setPaletteOpen(true), []);
  useCommandPaletteShortcut(openPalette);

  const activeTender = tenders.find((item) => item.id === tenderId);
  const sourceTag = activeTender ? (
    <StatusBadge
      code={activeTender.is_simulated_seed ? "SIMULATED_TRIAL_SEED" : "OFFICIAL_NOTICE"}
      className="whitespace-nowrap"
    />
  ) : null;

  const openHelp = () => {
    setMenuOpen(false);
    setHelpOpen(true);
  };
  const helpButton = (testId?: string) => (
    <button type="button" data-testid={testId} onClick={openHelp} className={cx(NAV_ITEM, NAV_IDLE)}>
      <CircleHelp className="h-4 w-4 text-muted" aria-hidden="true" />
      {t("nav.help")}
    </button>
  );
  const brand = (
    <span className="flex shrink-0 items-center gap-2">
      <CyrkilLogo size="sm" />
      <span className="text-sm font-bold tracking-tight">CYRKIL</span>
    </span>
  );

  return (
    <div className="min-h-screen bg-canvas text-foreground lg:flex">
      <aside className="sticky top-0 hidden h-dvh w-60 shrink-0 flex-col border-r border-border bg-surface lg:flex">
        <div className="flex h-14 shrink-0 items-center border-b border-border px-5">{brand}</div>
        <div className="min-h-0 flex-1 overflow-y-auto px-2 py-4">
          <NavList activeTab={activeTab} onSelect={onTabChange} testIdPrefix="nav" />
        </div>
        <div className="border-t border-border p-2">{helpButton("help-btn")}</div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <SlowRequestsNotice />
        <header className="sticky top-0 z-40 flex h-14 items-center gap-2 border-b border-border bg-surface px-2 sm:px-4 lg:px-6">
          <Button
            variant="ghost"
            size="sm"
            iconOnly
            data-testid="nav-menu-btn"
            onClick={() => setMenuOpen(true)}
            aria-label={t("nav.menu")}
            className="lg:hidden"
          >
            <Menu className="h-5 w-5" aria-hidden="true" />
          </Button>
          <span className="max-sm:hidden lg:hidden">{brand}</span>

          {tenders.length > 0 && onSelectTender ? (
            <div className="max-w-md min-w-0 flex-1">
              <label htmlFor="workspace-tender-select" className="sr-only">
                {t("header.tender")}
              </label>
              <Select
                id="workspace-tender-select"
                data-testid="workspace-tender-select"
                value={tenderId}
                onChange={(e) => onSelectTender(e.target.value)}
                className="truncate lg:min-h-9"
              >
                {tenders.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.title.length > 60 ? `${item.title.slice(0, 59)}…` : item.title} ({item.external_ref}
                    {item.is_simulated_seed ? `, ${t("header.simulated")}` : ""})
                  </option>
                ))}
              </Select>
            </div>
          ) : null}
          <span className="max-md:hidden">{sourceTag}</span>

          <div className="ml-auto flex shrink-0 items-center gap-1">
            <CommandPaletteTrigger onOpen={openPalette} buttonRef={paletteTriggerRef} />
            <span className="max-lg:hidden">
              <LanguageSwitch testId="lang-toggle" />
            </span>
            <ThemeButton testId="theme-toggle" className="max-lg:hidden" />
            <Button
              variant="ghost"
              size="sm"
              iconOnly
              data-testid="alerts-bell-btn"
              onClick={() => setAlertsOpen(true)}
              aria-label={
                pendingAlertsCount > 0 ? `${t("audit.alertsTitle")} (${pendingAlertsCount})` : t("audit.alertsTitle")
              }
              title={t("audit.alertsTitle")}
              className="relative"
            >
              <Bell className="h-4 w-4" aria-hidden="true" />
              {pendingAlertsCount > 0 ? (
                <span
                  aria-hidden="true"
                  className="absolute top-0.5 right-0.5 inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-primary px-1 text-xs leading-none font-semibold text-white tabular-nums"
                >
                  {pendingAlertsCount}
                </span>
              ) : null}
            </Button>
            <UserMenu actor={actor} onManageUsers={() => setUsersOpen(true)} onOpenOwnCompany={onOpenOwnCompany} />
          </div>
        </header>

        {/* --sticky-top: where sticky table headers stop, below the header. */}
        <main
          className="mx-auto w-full max-w-[1280px] min-w-0 flex-1 space-y-6 px-4 py-6 lg:px-8"
          style={{ "--sticky-top": "3.5rem" } as CSSProperties}
        >
          {sourceTag ? <div className="md:hidden">{sourceTag}</div> : null}
          {children}
        </main>
      </div>

      <Drawer open={menuOpen} onClose={() => setMenuOpen(false)} side="left" title="CYRKIL" data-testid="nav-drawer">
        <div className="space-y-4">
          <NavList
            activeTab={activeTab}
            onSelect={(tab) => {
              setMenuOpen(false);
              onTabChange(tab);
            }}
            testIdPrefix="nav-menu"
          />
          <div className="border-t border-border pt-2">{helpButton()}</div>
          <div className="flex items-center justify-between gap-2 border-t border-border pt-4">
            <LanguageSwitch />
            <ThemeButton />
          </div>
        </div>
      </Drawer>

      <Drawer open={helpOpen} onClose={() => setHelpOpen(false)} title={t("help.title")} data-testid="help-drawer">
        <ol className="list-decimal divide-y divide-border pl-5 marker:font-semibold marker:text-muted">
          {HELP_STEPS.map(({ tab, key }) => (
            <li key={tab} className="py-1">
              <button
                type="button"
                aria-current={activeTab === tab ? "step" : undefined}
                onClick={() => {
                  setHelpOpen(false);
                  onTabChange(tab);
                }}
                className="block w-full cursor-pointer rounded-md px-2 py-2 text-left transition-colors hover:bg-surface-raised"
              >
                <span className="block text-sm font-semibold">{t(key)}</span>
                <span className="mt-1 block text-sm text-secondary">{t(`${key}Text`)}</span>
              </button>
            </li>
          ))}
        </ol>
      </Drawer>

      <AlertsDrawer
        open={alertsOpen}
        onClose={() => setAlertsOpen(false)}
        tenderId={tenderId}
        refreshKey={refreshKey}
        onAlertsCountChange={setPendingAlertsCount}
      />

      <CommandPalette
        open={paletteOpen}
        onClose={() => setPaletteOpen(false)}
        onTabChange={onTabChange}
        onOpenTender={onOpenTender}
        triggerRef={paletteTriggerRef}
      />

      <CreateUserModal open={usersOpen} onClose={() => setUsersOpen(false)} />
    </div>
  );
}
