"use client";

import { useState, type ReactNode } from "react";
import {
  BarChart3,
  Bell,
  ChevronDown,
  ChevronUp,
  Compass,
  Cpu,
  FileSearch,
  LogOut,
  Scale,
  ShieldCheck,
  Sparkles,
  UserCheck,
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
  const [guideOpen, setGuideOpen] = useState(true);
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

  const navItems: Array<{
    id: WorkspaceTab;
    testId: string;
    label: string;
    subtitle: string;
    Icon: typeof FileSearch;
  }> = [
    {
      id: "workspace",
      testId: "nav-workspace",
      label: locale === "fr" ? "Espace Appel d'Offres" : "Tender Workspace",
      subtitle:
        locale === "fr"
          ? "DCE, Clauses, Additif COR1 & Sources"
          : "Readiness, Clauses, COR1 Diff & Portals",
      Icon: FileSearch,
    },
    {
      id: "sourcing",
      testId: "nav-sourcing",
      label: locale === "fr" ? "Sourcing & Coût Rendu" : "Sourcing & Landed Cost",
      subtitle:
        locale === "fr"
          ? "Fournisseurs, Incoterms & Partenaires"
          : "Suppliers, Incoterms & Local Partners",
      Icon: Scale,
    },
    {
      id: "governance",
      testId: "nav-governance",
      label: locale === "fr" ? "Gouvernance & Audit" : "Governance & Audit",
      subtitle:
        locale === "fr"
          ? "Sections, Export & Chaîne SHA-256"
          : "Approvals, Export Gate & SHA-256 Log",
      Icon: ShieldCheck,
    },
    {
      id: "market",
      testId: "nav-market",
      label: locale === "fr" ? "Intelligence Marché" : "Market Intelligence",
      subtitle:
        locale === "fr"
          ? "Couches 06/09 · Demande & Attributions"
          : "Layer 06/09 · Demand & Award Register",
      Icon: BarChart3,
    },
    {
      id: "ai-lab",
      testId: "nav-ai-lab",
      label: locale === "fr" ? "Labo IA Documentaire" : "AI Document Lab",
      subtitle:
        locale === "fr"
          ? "Cloudflare Workers AI · Garde-fous & EN/FR/AR"
          : "Cloudflare Workers AI · Guardrails & EN/FR/AR",
      Icon: Cpu,
    },
  ];

  return (
    <div className="min-h-screen bg-canvas text-foreground">
      {/* Top Header */}
      <header className="sticky top-0 z-40 border-b border-border bg-surface/85 backdrop-blur-md">
        <div className="mx-auto flex max-w-[1380px] flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
          {/* Brand + Pills */}
          <div className="flex flex-wrap items-center gap-3">
            <div className="flex items-center gap-2.5">
              <CyrkilLogo size="md" />
              <div>
                <div className="font-display text-sm font-bold tracking-tight text-foreground sm:text-base">
                  CYRKIL Intelligence · Global Tenders
                </div>
                <div className="text-[11px] text-muted">{t("brand.tagline")}</div>
              </div>
            </div>

            <span className="hidden items-center gap-1 rounded-full border border-highlight/30 bg-highlight/10 px-2.5 py-0.5 font-mono text-[10px] font-medium text-highlight xl:inline-flex">
              <Sparkles className="h-3 w-3" aria-hidden="true" />
              <span>Connect → Reason → Audit</span>
            </span>

            {(() => {
              const activeTender = tenders.find((item) => item.id === tenderId);
              const isLive = activeTender ? !activeTender.is_simulated_seed : false;
              return isLive ? (
                <span className="inline-flex items-center rounded-full border border-success/45 bg-success/15 px-2.5 py-0.5 font-mono text-[10px] font-semibold tracking-wider text-success uppercase">
                  LIVE OFFICIAL TENDER
                </span>
              ) : (
                <span className="inline-flex items-center rounded-full border border-premium/45 bg-premium/15 px-2.5 py-0.5 font-mono text-[10px] font-semibold tracking-wider text-premium uppercase">
                  SIMULATED TRIAL SEED
                </span>
              );
            })()}
          </div>

          {/* Right Controls */}
          <div className="flex flex-wrap items-center gap-2">
            {tenders.length > 0 && onSelectTender ? (
              <div className="flex items-center gap-1.5 rounded-full border border-border bg-surface-raised px-2.5 py-1">
                <FileSearch className="h-3.5 w-3.5 text-highlight" aria-hidden="true" />
                <label htmlFor="workspace-tender-select" className="sr-only">
                  Active Workspace Tender
                </label>
                <select
                  id="workspace-tender-select"
                  data-testid="workspace-tender-select"
                  value={tenderId}
                  onChange={(e) => onSelectTender(e.target.value)}
                  className="max-w-[220px] truncate bg-transparent font-mono text-xs font-medium text-foreground focus:outline-none"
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
            {/* Demo Role Switcher */}
            <div className="flex items-center gap-1.5 rounded-full border border-border bg-surface-raised px-2.5 py-1">
              <UserCheck className="h-3.5 w-3.5 text-highlight" aria-hidden="true" />
              <label htmlFor="demo-actor-select" className="sr-only">
                {t("header.actorLabel")}
              </label>
              <select
                id="demo-actor-select"
                data-testid="actor-select"
                value={actor.key}
                disabled={switchingActor}
                onChange={(e) => void handleActorSelect(e.target.value as DemoActorKey)}
                className="bg-transparent text-xs font-medium text-foreground focus:outline-none"
              >
                {Object.values(DEMO_ACTORS).map((item) => (
                  <option
                    key={item.key}
                    value={item.key}
                    className="bg-surface text-foreground"
                  >
                    {item.name} ({item.title})
                  </option>
                ))}
              </select>
            </div>

            {/* EN / FR Switcher */}
            <button
              type="button"
              data-testid="lang-toggle"
              onClick={toggleLocale}
              className="rounded-full border border-border bg-surface-raised px-3 py-1 font-mono text-xs font-semibold text-secondary transition hover:border-highlight/50 hover:text-foreground"
            >
              {locale === "en" ? "EN / FR" : "FR / EN"}
            </button>

            {/* Theme Toggle */}
            <button
              type="button"
              data-testid="theme-toggle"
              aria-label="Toggle light/dark theme"
              title={t("header.themeToggle")}
              onClick={toggleTheme}
              className="inline-flex h-8 w-8 items-center justify-center rounded-full border border-border bg-surface-raised text-sm text-secondary transition hover:border-highlight/50 hover:text-foreground"
            >
              {theme === "dark" ? "◐" : "◑"}
            </button>

            {/* Alerts Bell */}
            <button
              type="button"
              data-testid="alerts-bell-btn"
              onClick={() => setAlertsOpen(true)}
              aria-label={t("audit.alertsTitle")}
              className="relative inline-flex items-center gap-1.5 rounded-full border border-border bg-surface-raised px-3 py-1 text-xs font-medium text-secondary transition hover:border-highlight/50 hover:text-foreground"
            >
              <Bell className="h-3.5 w-3.5 text-highlight" aria-hidden="true" />
              <span className="hidden sm:inline">
                {locale === "fr" ? "Alertes" : "Alerts"}
              </span>
              {pendingAlertsCount > 0 ? (
                <span className="inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-caution px-1 font-mono text-[10px] font-bold text-black">
                  {pendingAlertsCount}
                </span>
              ) : null}
            </button>

            {/* Sign Out */}
            <button
              type="button"
              data-testid="logout-btn"
              disabled={loggingOut}
              onClick={() => void handleLogout()}
              title={locale === "fr" ? "Se déconnecter" : "Sign out"}
              className="inline-flex items-center gap-1 rounded-full border border-border bg-surface-raised px-2.5 py-1 text-xs font-medium text-secondary transition hover:border-critical/50 hover:text-critical disabled:opacity-50"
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
      <div className="mx-auto flex max-w-[1380px] flex-col gap-6 px-4 py-6 sm:px-6 lg:flex-row">
        {/* Left Navigation */}
        <aside className="w-full shrink-0 lg:w-64">
          <nav
            aria-label="Workspace navigation"
            className="flex gap-2 overflow-x-auto pb-1 lg:flex-col lg:overflow-visible lg:pb-0"
          >
            {navItems.map(({ id, testId, label, subtitle, Icon }) => {
              const active = activeTab === id;
              return (
                <button
                  key={id}
                  type="button"
                  data-testid={testId}
                  onClick={() => onTabChange(id)}
                  className={`flex min-w-[200px] items-start gap-3 rounded-2xl border p-3.5 text-left transition lg:min-w-0 ${
                    active
                      ? "border-highlight/50 bg-primary/15 shadow-sm"
                      : "border-border bg-surface/70 hover:border-highlight/30 hover:bg-surface-raised"
                  }`}
                >
                  <Icon
                    className={`mt-0.5 h-4 w-4 shrink-0 ${
                      active ? "text-highlight" : "text-muted"
                    }`}
                    aria-hidden="true"
                  />
                  <div>
                    <div
                      className={`font-display text-sm font-semibold ${
                        active ? "text-foreground" : "text-secondary"
                      }`}
                    >
                      {label}
                    </div>
                    <div className="mt-0.5 text-[11px] leading-snug text-muted">
                      {subtitle}
                    </div>
                  </div>
                </button>
              );
            })}
          </nav>

          {/* Governance Microcopy */}
          <div className="mt-4 hidden space-y-2 rounded-2xl border border-border bg-surface/60 p-3.5 text-[11px] text-muted lg:block">
            <div className="font-medium text-secondary">
              {t("header.governancePill")}
            </div>
            <div>{t("header.humanLoop")}</div>
          </div>
        </aside>

        {/* Active View */}
        <main className="min-w-0 flex-1 space-y-5">
          {/* Collapsible 4-Step Guided Workflow Bar */}
          <section className="glass-panel rounded-2xl px-4 py-3 sm:px-5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Compass className="h-4 w-4 text-highlight" aria-hidden="true" />
                <span className="font-display text-xs font-semibold text-foreground sm:text-sm">
                  {locale === "fr"
                    ? "Comment utiliser CYRKIL — Parcours en 4 étapes"
                    : "How CYRKIL Works — 4-Step Bid Workflow"}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setGuideOpen((prev) => !prev)}
                className="inline-flex items-center gap-1 rounded-full border border-border bg-surface-raised px-2.5 py-0.5 text-[11px] text-secondary transition hover:border-highlight/40 hover:text-foreground"
              >
                <span>
                  {guideOpen
                    ? locale === "fr"
                      ? "Masquer"
                      : "Hide"
                    : locale === "fr"
                      ? "Afficher"
                      : "Show"}
                </span>
                {guideOpen ? (
                  <ChevronUp className="h-3 w-3" aria-hidden="true" />
                ) : (
                  <ChevronDown className="h-3 w-3" aria-hidden="true" />
                )}
              </button>
            </div>

            {guideOpen ? (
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
                      className={`rounded-xl border p-3 text-left transition ${
                        isCurrent
                          ? "border-highlight/50 bg-primary/10"
                          : "border-border bg-surface-raised/60 hover:border-highlight/35"
                      }`}
                    >
                      <div className="flex items-center gap-1.5 font-mono text-[10px] font-bold text-highlight uppercase">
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
            ) : null}
          </section>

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
