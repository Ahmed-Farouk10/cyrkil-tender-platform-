"use client";

import { useEffect, useState, type ReactNode } from "react";
import {
  BarChart3,
  Bell,
  Compass,
  Cpu,
  FileSearch,
  HelpCircle,
  List,
  LogOut,
  Scale,
  Search,
  ShieldCheck,
  Users,
  X,
} from "lucide-react";
import { AlertsDrawer } from "@/components/shell/AlertsDrawer";
import { CreateUserModal } from "@/components/shell/CreateUserModal";
import { CyrkilLogo } from "@/components/shell/CyrkilLogo";
import { useI18n } from "@/lib/i18n";
import { codeLabel } from "@/lib/labels";
import type { WorkspaceTab } from "@/lib/navigation";
import { useTheme } from "@/lib/theme";
import type { DemoActor, TenderSummaryItem } from "@/lib/types";

const GUIDE_SEEN_KEY = "cyrkil_guide_seen";

interface AppShellProps {
  activeTab: WorkspaceTab;
  onTabChange: (tab: WorkspaceTab) => void;
  tenderId: string;
  tenders?: TenderSummaryItem[];
  onSelectTender?: (tenderId: string) => void;
  refreshKey: number;
  actor: DemoActor | null;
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
  children,
}: AppShellProps) {
  const { locale, toggleLocale, t } = useI18n();
  const { theme, toggleTheme } = useTheme();
  const [alertsOpen, setAlertsOpen] = useState(false);
  const [pendingAlertsCount, setPendingAlertsCount] = useState(0);
  const [guideOpen, setGuideOpen] = useState(false);
  const [usersOpen, setUsersOpen] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);

  // Open the guide on the very first visit only.
  useEffect(() => {
    try {
      if (window.localStorage.getItem(GUIDE_SEEN_KEY)) return;
      window.localStorage.setItem(GUIDE_SEEN_KEY, "1");
      setGuideOpen(true);
    } catch {
      // Storage unavailable: the Guide button still works
    }
  }, []);

  const handleLogout = async () => {
    setLoggingOut(true);
    try {
      await fetch("/api/auth/logout", { method: "POST" });
    } finally {
      window.location.assign("/login");
    }
  };

  const fr = locale === "fr";
  const navGroups: Array<{
    heading: string;
    items: Array<{ id: WorkspaceTab; label: string; Icon: typeof FileSearch }>;
  }> = [
    {
      heading: fr ? "Opportunités" : "Opportunities",
      items: [
        { id: "tenders", label: fr ? "Appels d'offres" : "Tenders", Icon: List },
        { id: "search", label: fr ? "Recherche" : "Search", Icon: Search },
      ],
    },
    {
      heading: fr ? "Dossier actif" : "Current tender",
      items: [
        { id: "workspace", label: fr ? "Espace Appel d'Offres" : "Tender Workspace", Icon: FileSearch },
        { id: "sourcing", label: fr ? "Sourcing & Coût Rendu" : "Sourcing & Landed Cost", Icon: Scale },
        { id: "governance", label: fr ? "Gouvernance & Audit" : "Governance & Audit", Icon: ShieldCheck },
      ],
    },
    {
      heading: fr ? "Intelligence & IA" : "Intelligence & AI",
      items: [
        { id: "market", label: fr ? "Intelligence Marché" : "Market Intelligence", Icon: BarChart3 },
        { id: "ai-lab", label: fr ? "Labo IA Documentaire" : "AI Document Lab", Icon: Cpu },
      ],
    },
  ];

  const activeTender = tenders.find((item) => item.id === tenderId);
  const actorInitials = (actor?.name ?? "")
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
        <div className="mx-auto flex min-h-14 max-w-[1440px] flex-wrap items-center justify-between gap-x-3 gap-y-2 px-4 py-2 sm:px-6">
          {/* Left: Brand + Active Tender Context */}
          <div className="flex min-w-0 flex-1 basis-auto items-center gap-2 sm:gap-3">
            <div className="flex shrink-0 items-center gap-2.5">
              <CyrkilLogo size="sm" />
              <span className="font-display text-sm font-bold tracking-tight text-foreground">
                CYRKIL
              </span>
            </div>

            <span className="hidden h-4 w-px bg-border sm:inline-block" aria-hidden="true" />

            {tenders.length > 0 && onSelectTender ? (
              <div className="flex min-w-0 flex-1 items-center gap-1.5 rounded-lg border border-border bg-surface-raised px-2.5 py-1 sm:max-w-[240px] lg:max-w-[260px] 2xl:max-w-[320px]">
                <label htmlFor="workspace-tender-select" className="sr-only">
                  Active Workspace Tender
                </label>
                <select
                  id="workspace-tender-select"
                  data-testid="workspace-tender-select"
                  value={tenderId}
                  onChange={(e) => onSelectTender(e.target.value)}
                  className="w-full min-w-0 truncate bg-transparent text-xs font-medium text-foreground focus:outline-none"
                >
                  {tenders.map((item) => (
                    <option
                      key={item.id}
                      value={item.id}
                      className="bg-surface text-foreground"
                    >
                      {item.is_simulated_seed ? "[SEED]" : "[LIVE]"}{" "}
                      {item.title.length > 44 ? `${item.title.slice(0, 43)}…` : item.title} (
                      {item.external_ref})
                    </option>
                  ))}
                </select>
              </div>
            ) : null}

            {!activeTender ? null : !activeTender.is_simulated_seed ? (
              <span className="hidden shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md border border-success/30 bg-success/10 px-2 py-0.5 font-mono text-[10px] font-semibold tracking-wider text-success uppercase xl:inline-flex">
                <span className="h-1.5 w-1.5 rounded-full bg-success" aria-hidden="true" />
                LIVE OFFICIAL TENDER
              </span>
            ) : (
              <span className="hidden shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md border border-premium/35 bg-premium/10 px-2 py-0.5 font-mono text-[10px] font-semibold tracking-wider text-premium uppercase xl:inline-flex">
                <span className="h-1.5 w-1.5 rounded-full bg-premium" aria-hidden="true" />
                SIMULATED TRIAL SEED
              </span>
            )}
          </div>

          {/* Right: Compact Utility Controls + Signed-in User */}
          <div className="flex max-w-full flex-wrap items-center justify-end gap-1.5">
            {actor ? (
              <div
                data-testid="signed-in-user"
                data-actor={actor.key}
                className="inline-flex h-8 min-w-0 max-w-full items-center gap-2 rounded-lg border border-border bg-surface-raised px-2"
                title={`${t("header.actorLabel")} ${actor.name} (${codeLabel(actor.role, locale)})`}
              >
                <span
                  aria-hidden="true"
                  className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-primary/15 font-mono text-[10px] font-bold text-primary"
                >
                  {actorInitials}
                </span>
                <span className="min-w-0 max-w-[360px] truncate text-xs font-medium text-foreground">
                  <span className="sr-only text-secondary 2xl:not-sr-only">
                    {t("header.actorLabel")}{" "}
                  </span>
                  {actor.name} ({codeLabel(actor.role, locale)})
                </span>
              </div>
            ) : null}

            {actor?.role === "AUTHORIZED_SIGNATORY" ? (
              <button
                type="button"
                data-testid="users-admin-btn"
                onClick={() => setUsersOpen(true)}
                className="btn-secondary inline-flex h-8 items-center gap-1.5 px-2.5 text-xs"
                title={fr ? "Gérer les utilisateurs" : "Manage users"}
              >
                <Users className="h-3.5 w-3.5" aria-hidden="true" />
                <span className="hidden sm:inline">
                  {fr ? "Utilisateurs" : "Users"}
                </span>
              </button>
            ) : null}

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
                <span
                  title={
                    locale === "fr"
                      ? `${pendingAlertsCount} enregistré(s)`
                      : `${pendingAlertsCount} recorded`
                  }
                  className="inline-flex h-4 min-w-4 items-center justify-center rounded-full border border-border bg-canvas px-1.5 font-mono text-[10px] font-semibold text-secondary"
                >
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
                {locale === "fr" ? "Se déconnecter" : "Sign out"}
              </span>
            </button>
          </div>
        </div>
      </header>

      {/* Main Layout */}
      <div className="mx-auto flex max-w-[1440px] flex-col gap-6 overflow-x-hidden px-4 py-6 sm:px-6 lg:flex-row">
        {/* Linear-style Left Navigation */}
        <aside className="flex w-full min-w-0 shrink-0 flex-col gap-5 lg:w-60">
          <nav aria-label="Workspace navigation" className="min-w-0 space-y-5">
            {navGroups.map((group) => (
              <div key={group.heading} className="min-w-0">
                <div className="mb-1.5 px-2.5 font-mono text-[10px] font-semibold tracking-wider text-muted uppercase">
                  {group.heading}
                </div>
                <div className="flex flex-wrap gap-1.5 lg:flex-col lg:gap-1">
                  {group.items.map(({ id, label, Icon }) => {
                    const active = activeTab === id;
                    return (
                      <button
                        key={id}
                        type="button"
                        data-testid={`nav-${id}`}
                        aria-current={active ? "page" : undefined}
                        onClick={() => onTabChange(id)}
                        className={`relative flex min-h-9 max-w-full shrink-0 items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left text-[13px] transition-colors lg:w-full ${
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
                          className={`h-4 w-4 shrink-0 ${active ? "text-primary" : "text-muted"}`}
                          aria-hidden="true"
                        />
                        <span className="truncate">{label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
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
        <main className="min-w-0 flex-1 space-y-5 overflow-x-hidden">
          {/* Optional Workflow Guide (Closed by default) */}
          {guideOpen ? (
            <section className="glass-panel rounded-xl p-4 sm:p-5">
              <div className="flex items-center justify-between gap-2 border-b border-border pb-3">
                <div className="flex items-center gap-2">
                  <Compass className="h-4 w-4 text-primary" aria-hidden="true" />
                  <span className="font-display text-sm font-semibold text-foreground">
                    {locale === "fr"
                      ? "De la recherche à l'export en 4 étapes"
                      : "From search to export in 4 steps"}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setGuideOpen(false)}
                  aria-label={fr ? "Fermer le guide" : "Close guide"}
                  className="btn-secondary inline-flex h-7 w-7 items-center justify-center"
                >
                  <X className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </div>

              <div className="mt-3 grid grid-cols-1 gap-2.5 sm:grid-cols-2 xl:grid-cols-4">
                {[
                  {
                    tab: "search" as const,
                    step: "01",
                    title: fr ? "Trouver" : "Find a tender",
                    desc: fr
                      ? "Cherchez sur les portails officiels et importez un avis."
                      : "Search the official portals and import a notice.",
                  },
                  {
                    tab: "workspace" as const,
                    step: "02",
                    title: fr ? "Décider" : "Decide to bid",
                    desc: fr
                      ? "Vérifiez la date limite, les documents manquants et la recommandation."
                      : "Check the deadline, missing documents and the recommendation.",
                  },
                  {
                    tab: "sourcing" as const,
                    step: "03",
                    title: fr ? "Sourcer & Chiffrer" : "Source & price",
                    desc: fr
                      ? "Comparez la conformité des fournisseurs et calculez le coût rendu."
                      : "Compare supplier compliance and calculate landed cost.",
                  },
                  {
                    tab: "governance" as const,
                    step: "04",
                    title: fr ? "Valider & Exporter" : "Approve & export",
                    desc: fr
                      ? "Approuvez les 4 sections, exportez le dossier et vérifiez le journal."
                      : "Sign off all 4 sections, export the bid and verify the audit trail.",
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

      <CreateUserModal
        open={usersOpen}
        onClose={() => setUsersOpen(false)}
      />
    </div>
  );
}
