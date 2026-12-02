"use client";

import { useState, type ReactNode } from "react";
import {
  BarChart3,
  Bell,
  Compass,
  Cpu,
  FileSearch,
  HelpCircle,
  LogOut,
  Scale,
  ShieldCheck,
  X,
} from "lucide-react";
import { AlertsDrawer } from "@/components/shell/AlertsDrawer";
import { CyrkilLogo } from "@/components/shell/CyrkilLogo";
import { setActiveActor } from "@/lib/bffClient";
import { DEMO_ACTORS } from "@/lib/demoConfig";
import { useI18n } from "@/lib/i18n";
import { useTheme } from "@/lib/theme";
import type { DemoActor, DemoActorKey, TenderSummaryItem } from "@/lib/types";

export type WorkspaceTab =
  | "workspace"
  | "sourcing"
  | "governance"
  | "market"
  | "ai-lab";

interface AppShellProps {
  activeTab: WorkspaceTab;
  onTabChange: (tab: WorkspaceTab) => void;
  tenderId: string;
  tenders?: TenderSummaryItem[];
  onSelectTender?: (tenderId: string) => void;
  refreshKey: number;
  actor: DemoActor;
  onActorChange: (actor: DemoActor) => void;
  children: ReactNode;
}

export function AppShell({
  activeTab,
  onTabChange,
  tenderId,
  tenders = [],
  onSelectTender,
  refreshKey,
  actor,
  onActorChange,
  children,
}: AppShellProps) {
  const { locale, toggleLocale, t } = useI18n();
  const { theme, toggleTheme } = useTheme();
  const [alertsOpen, setAlertsOpen] = useState(false);
  const [pendingAlertsCount, setPendingAlertsCount] = useState(0);
  const [switchingActor, setSwitchingActor] = useState(false);
  const [guideOpen, setGuideOpen] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);

  const handleLogout = async () => {
    setLoggingOut(true);
    try {
      await fetch("/api/auth/logout", { method: "POST" });
    } finally {
      window.location.assign("/login");
    }
  };

  const handleActorSelect = async (key: DemoActorKey) => {
    setSwitchingActor(true);
    try {
      const updated = await setActiveActor(key);
      onActorChange(updated);
    } catch {
      onActorChange(DEMO_ACTORS[key]);
    } finally {
      setSwitchingActor(false);
    }
  };

  const workspaceNavItems: Array<{
    id: WorkspaceTab;
    testId: string;
    label: string;
    Icon: typeof FileSearch;
  }> = [
    {
      id: "workspace",
      testId: "nav-workspace",
      label: locale === "fr" ? "Espace Appel d'Offres" : "Tender Workspace",
      Icon: FileSearch,
    },
    {
      id: "sourcing",
      testId: "nav-sourcing",
      label: locale === "fr" ? "Sourcing & Coût Rendu" : "Sourcing & Landed Cost",
      Icon: Scale,
    },
    {
      id: "governance",
      testId: "nav-governance",
      label: locale === "fr" ? "Gouvernance & Audit" : "Governance & Audit",
      Icon: ShieldCheck,
    },
  ];

  const intelligenceNavItems: Array<{
    id: WorkspaceTab;
    testId: string;
    label: string;
    Icon: typeof FileSearch;
  }> = [
    {
      id: "market",
      testId: "nav-market",
      label: locale === "fr" ? "Intelligence Marché" : "Market Intelligence",
      Icon: BarChart3,
    },
    {
      id: "ai-lab",
      testId: "nav-ai-lab",
      label: locale === "fr" ? "Labo IA Documentaire" : "AI Document Lab",
      Icon: Cpu,
    },
  ];

  const activeTender = tenders.find((item) => item.id === tenderId);
  const isLiveTender = activeTender ? !activeTender.is_simulated_seed : false;
  const actorInitials = actor.name
    .split(" ")
    .map((p) => p[0])
    .filter(Boolean)
    .slice(0, 2)
    .join("")
    .toUpperCase();

  return (
    <div className="min-h-screen bg-canvas text-foreground">
      {/* Slim Enterprise Top Header */}
      <header className="sticky top-0 z-40 border-b border-border bg-surface">
        <div className="mx-auto flex h-14 max-w-[1440px] items-center justify-between gap-3 px-4 sm:px-6">
          {/* Left: Brand + Active Tender Context */}
          <div className="flex min-w-0 items-center gap-3">
            <div className="flex items-center gap-2.5 shrink-0">
              <CyrkilLogo size="sm" />
              <span className="font-display text-sm font-bold tracking-tight text-foreground">
                CYRKIL
              </span>
            </div>

            <span className="hidden h-4 w-px bg-border sm:inline-block" aria-hidden="true" />

            {tenders.length > 0 && onSelectTender ? (
              <div className="flex items-center gap-1.5 rounded-lg border border-border bg-surface-raised px-2.5 py-1">
                <label htmlFor="workspace-tender-select" className="sr-only">
                  Active Workspace Tender
                </label>
                <select
                  id="workspace-tender-select"
                  data-testid="workspace-tender-select"
                  value={tenderId}
                  onChange={(e) => onSelectTender(e.target.value)}
                  className="max-w-[180px] truncate bg-transparent font-mono text-xs font-medium text-foreground focus:outline-none sm:max-w-[240px]"
                >
                  {tenders.map((item) => (
                    <option
                      key={item.id}
                      value={item.id}
                      className="bg-surface text-foreground"
                    >
                      {item.is_simulated_seed ? "[SEED]" : "[LIVE]"} {item.external_ref} · {item.buyer_country}
                    </option>
                  ))}
                </select>
              </div>
            ) : null}

            {isLiveTender ? (
              <span className="hidden items-center gap-1.5 rounded-md border border-success/30 bg-success/10 px-2 py-0.5 font-mono text-[10px] font-semibold tracking-wider text-success uppercase md:inline-flex">
                <span className="h-1.5 w-1.5 rounded-full bg-success" aria-hidden="true" />
                LIVE OFFICIAL TENDER
              </span>
            ) : (
              <span className="hidden items-center gap-1.5 rounded-md border border-premium/35 bg-premium/10 px-2 py-0.5 font-mono text-[10px] font-semibold tracking-wider text-premium uppercase md:inline-flex">
                <span className="h-1.5 w-1.5 rounded-full bg-premium" aria-hidden="true" />
                SIMULATED TRIAL SEED
              </span>
            )}
          </div>

          {/* Right: Compact Utility Controls + Active Reviewer Identity */}
          <div className="flex items-center gap-1.5 shrink-0">
            <div
              className="hidden h-8 items-center gap-2 rounded-lg border border-border bg-surface-raised px-2 sm:inline-flex"
              title={t("header.actorLabel")}
            >
              <span className="inline-flex h-5 w-5 items-center justify-center rounded-full bg-primary/15 font-mono text-[10px] font-bold text-primary">
                {actorInitials}
              </span>
              <label htmlFor="demo-actor-select" className="sr-only">
                {t("header.actorLabel")}
              </label>
              <select
                id="demo-actor-select"
                data-testid="actor-select"
                value={actor.key}
                disabled={switchingActor}
                onChange={(e) => void handleActorSelect(e.target.value as DemoActorKey)}
                className="max-w-[210px] truncate bg-transparent text-xs font-medium text-foreground focus:outline-none"
              >
                {Object.values(DEMO_ACTORS).map((item) => (
                  <option
                    key={item.key}
                    value={item.key}
                    className="bg-surface text-foreground"
                  >
                    {item.name} · {item.title}
                  </option>
                ))}
              </select>
            </div>

            <button
              type="button"
              onClick={() => setGuideOpen((prev) => !prev)}
              aria-expanded={guideOpen}
              className={`btn-secondary inline-flex h-8 items-center gap-1.5 px-2.5 text-xs ${
                guideOpen ? "border-border-strong text-foreground" : ""
              }`}
              title={locale === "fr" ? "Guide du parcours" : "Workflow guide"}
            >
              <HelpCircle className="h-3.5 w-3.5" aria-hidden="true" />
              <span className="hidden sm:inline">
                {locale === "fr" ? "Guide" : "Guide"}
              </span>
            </button>

            <button
              type="button"
              data-testid="lang-toggle"
              onClick={toggleLocale}
              className="btn-secondary inline-flex h-8 items-center px-2.5 font-mono text-xs font-semibold"
            >
              {locale === "en" ? "EN / FR" : "FR / EN"}
            </button>

            <button
              type="button"
              data-testid="theme-toggle"
              aria-label="Toggle light/dark theme"
              title={t("header.themeToggle")}
              onClick={toggleTheme}
              className="btn-secondary inline-flex h-8 w-8 items-center justify-center text-sm"
            >
              {theme === "dark" ? "◐" : "◑"}
            </button>

            <button
              type="button"
              data-testid="alerts-bell-btn"
              onClick={() => setAlertsOpen(true)}
              aria-label={t("audit.alertsTitle")}
              className="btn-secondary relative inline-flex h-8 items-center gap-1.5 px-2.5 text-xs"
            >
              <Bell className="h-3.5 w-3.5" aria-hidden="true" />
              <span className="hidden sm:inline">
                {locale === "fr" ? "Alertes" : "Alerts"}
              </span>
              {pendingAlertsCount > 0 ? (
                <span className="inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-caution px-1 font-mono text-[10px] font-bold text-black">
                  {pendingAlertsCount}
                </span>
              ) : null}
            </button>

            <button
              type="button"
              data-testid="logout-btn"
              disabled={loggingOut}
              onClick={() => void handleLogout()}
              title={locale === "fr" ? "Se déconnecter" : "Sign out"}
              className="btn-secondary inline-flex h-8 items-center gap-1.5 px-2.5 text-xs hover:border-critical/40 hover:text-critical"
            >
              <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
              <span className="hidden md:inline">
                {locale === "fr" ? "Quitter" : "Sign out"}
              </span>
            </button>
          </div>
        </div>
      </header>

      {/* Main Layout */}
      <div className="mx-auto flex max-w-[1440px] flex-col gap-6 px-4 py-6 sm:px-6 lg:flex-row">
        {/* Linear-style Left Navigation */}
        <aside className="flex w-full shrink-0 flex-col gap-5 lg:w-60">
          <nav aria-label="Workspace navigation" className="space-y-5">
            <div>
              <div className="mb-1.5 px-2.5 font-mono text-[10px] font-semibold tracking-wider text-muted uppercase">
                {locale === "fr" ? "Dossier" : "Workspace"}
              </div>
              <div className="flex gap-1.5 overflow-x-auto pb-1 lg:flex-col lg:gap-1 lg:overflow-visible lg:pb-0">
                {workspaceNavItems.map(({ id, testId, label, Icon }) => {
                  const active = activeTab === id;
                  return (
                    <button
                      key={id}
                      type="button"
                      data-testid={testId}
                      onClick={() => onTabChange(id)}
                      className={`relative flex h-9 shrink-0 items-center gap-2.5 rounded-lg px-2.5 text-left text-[13px] transition-colors lg:w-full ${
                        active
                          ? "bg-primary/12 font-semibold text-foreground"
                          : "font-medium text-secondary hover:bg-surface-raised hover:text-foreground"
                      }`}
                    >
                      {active ? (
                        <span
                          className="absolute top-1.5 bottom-1.5 left-0 hidden w-0.5 rounded-full bg-primary lg:block"
                          aria-hidden="true"
                        />
                      ) : null}
                      <Icon
                        className={`h-4 w-4 shrink-0 ${
                          active ? "text-primary" : "text-muted"
                        }`}
                        aria-hidden="true"
                      />
                      <span className="truncate">{label}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div>
              <div className="mb-1.5 px-2.5 font-mono text-[10px] font-semibold tracking-wider text-muted uppercase">
                {locale === "fr" ? "Intelligence & IA" : "Intelligence & AI"}
              </div>
              <div className="flex gap-1.5 overflow-x-auto pb-1 lg:flex-col lg:gap-1 lg:overflow-visible lg:pb-0">
                {intelligenceNavItems.map(({ id, testId, label, Icon }) => {
                  const active = activeTab === id;
                  return (
                    <button
                      key={id}
                      type="button"
                      data-testid={testId}
                      onClick={() => onTabChange(id)}
                      className={`relative flex h-9 shrink-0 items-center gap-2.5 rounded-lg px-2.5 text-left text-[13px] transition-colors lg:w-full ${
                        active
                          ? "bg-primary/12 font-semibold text-foreground"
                          : "font-medium text-secondary hover:bg-surface-raised hover:text-foreground"
                      }`}
                    >
                      {active ? (
                        <span
                          className="absolute top-1.5 bottom-1.5 left-0 hidden w-0.5 rounded-full bg-primary lg:block"
                          aria-hidden="true"
                        />
                      ) : null}
                      <Icon
                        className={`h-4 w-4 shrink-0 ${
                          active ? "text-primary" : "text-muted"
                        }`}
                        aria-hidden="true"
                      />
                      <span className="truncate">{label}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          </nav>

          {/* Governance & Compliance Note */}
          <div className="hidden rounded-xl border border-border bg-surface p-3 text-[11px] leading-relaxed text-muted lg:block">
            <div className="font-medium text-secondary">
              {t("header.governancePill")}
            </div>
            <div className="mt-1">{t("header.humanLoop")}</div>
          </div>
        </aside>

        {/* Active View */}
        <main className="min-w-0 flex-1 space-y-5">
          {/* Optional Workflow Guide (Closed by default) */}
          {guideOpen ? (
            <section className="glass-panel rounded-xl p-4 sm:p-5">
              <div className="flex items-center justify-between gap-2 border-b border-border pb-3">
                <div className="flex items-center gap-2">
                  <Compass className="h-4 w-4 text-primary" aria-hidden="true" />
                  <span className="font-display text-sm font-semibold text-foreground">
                    {locale === "fr"
                      ? "Parcours Bid-to-Audit en 4 étapes"
                      : "4-Step Bid-to-Audit Workflow"}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setGuideOpen(false)}
                  aria-label="Close guide"
                  className="btn-secondary inline-flex h-7 w-7 items-center justify-center"
                >
                  <X className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </div>

              <div className="mt-3 grid grid-cols-1 gap-2.5 sm:grid-cols-2 xl:grid-cols-4">
                {[
                  {
                    tab: "workspace" as const,
                    step: "01",
                    title: locale === "fr" ? "Rechercher & Analyser" : "Research & Readiness",
                    desc:
                      locale === "fr"
                        ? "Recherchez clauses et historiques, vérifiez les délais et testez COR1 v2."
                        : "Search tenders, clauses & awards; inspect deadlines and test COR1 v2.",
                  },
                  {
                    tab: "sourcing" as const,
                    step: "02",
                    title: locale === "fr" ? "Sourcer & Chiffrer" : "Source & Price",
                    desc:
                      locale === "fr"
                        ? "Comparez la conformité usine, scorez les partenaires et calculez le coût rendu."
                        : "Compare factory compliance, score local partners & calculate landed cost.",
                  },
                  {
                    tab: "governance" as const,
                    step: "03",
                    title: locale === "fr" ? "Valider & Exporter" : "Approve & Export",
                    desc:
                      locale === "fr"
                        ? "Approuvez les 4 sections, testez le blocage 409 et vérifiez la chaîne SHA-256."
                        : "Sign off all 4 sections, test the 409 lock & verify the SHA-256 Vault.",
                  },
                  {
                    tab: "market" as const,
                    step: "04",
                    title: locale === "fr" ? "Intelligence Marché" : "Market Intelligence",
                    desc:
                      locale === "fr"
                        ? "Analysez la demande par acheteur/pays et filtrez les attributions passées."
                        : "Analyze demand by buyer/country & filter competitor award history.",
                  },
                ].map((item) => {
                  const isCurrent = activeTab === item.tab;
                  return (
                    <button
                      key={item.tab}
                      type="button"
                      onClick={() => onTabChange(item.tab)}
                      className={`rounded-lg border p-3 text-left transition-colors ${
                        isCurrent
                          ? "border-primary/40 bg-primary/10"
                          : "border-border bg-surface-raised hover:border-border-strong"
                      }`}
                    >
                      <div className="flex items-center gap-1.5 font-mono text-[10px] font-bold text-primary uppercase">
                        <span>{item.step}</span>
                        <span>·</span>
                        <span className="text-foreground">{item.title}</span>
                      </div>
                      <p className="mt-1 text-[11px] leading-snug text-muted">
                        {item.desc}
                      </p>
                    </button>
                  );
                })}
              </div>
            </section>
          ) : null}

          {children}
        </main>
      </div>

      <AlertsDrawer
        open={alertsOpen}
        onClose={() => setAlertsOpen(false)}
        tenderId={tenderId}
        refreshKey={refreshKey}
        onAlertsCountChange={setPendingAlertsCount}
      />
    </div>
  );
}
