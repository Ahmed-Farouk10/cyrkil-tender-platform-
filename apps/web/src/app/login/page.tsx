"use client";

import { useState, type FormEvent } from "react";
import { ArrowRight, Eye, EyeOff, Lock, ShieldCheck, Sparkles } from "lucide-react";
import { CyrkilLogo } from "@/components/shell/CyrkilLogo";
import { useI18n } from "@/lib/i18n";
import { useTheme } from "@/lib/theme";

export default function LoginPage() {
  const { locale, toggleLocale } = useI18n();
  const { theme, toggleTheme } = useTheme();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username, password }),
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        setError(
          data.error ??
            (locale === "fr"
              ? "Identifiants invalides. Vérifiez votre nom d'utilisateur et mot de passe."
              : "Invalid credentials. Check your username and password.")
        );
        return;
      }

      const params = new URLSearchParams(window.location.search);
      const next = params.get("next");
      const safeNext =
        next && next.startsWith("/") && !next.startsWith("//") ? next : "/";
      window.location.assign(safeNext);
    } catch {
      setError(
        locale === "fr"
          ? "Impossible de contacter le serveur d'authentification."
          : "Unable to reach the authentication service."
      );
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-canvas text-foreground">
      {/* Top Bar */}
      <header className="border-b border-border bg-surface/80 backdrop-blur-md">
        <div className="mx-auto flex max-w-[1240px] items-center justify-between px-4 py-3.5 sm:px-6">
          <div className="flex items-center gap-3">
            <CyrkilLogo size="md" />
            <div>
              <div className="font-display text-sm font-bold tracking-tight text-foreground sm:text-base">
                CYRKIL Intelligence
              </div>
              <div className="text-[11px] text-muted">
                {locale === "fr"
                  ? "Portail Industriel des Appels d'Offres"
                  : "Global Industrial Tender Platform"}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              data-testid="lang-toggle"
              onClick={toggleLocale}
              className="rounded-full border border-border bg-surface-raised px-3 py-1 font-mono text-xs font-semibold text-secondary transition hover:border-highlight/50 hover:text-foreground"
            >
              {locale === "en" ? "EN / FR" : "FR / EN"}
            </button>
            <button
              type="button"
              data-testid="theme-toggle"
              aria-label="Toggle light/dark theme"
              onClick={toggleTheme}
              className="inline-flex h-8 w-8 items-center justify-center rounded-full border border-border bg-surface-raised text-sm text-secondary transition hover:border-highlight/50 hover:text-foreground"
            >
              {theme === "dark" ? "◐" : "◑"}
            </button>
          </div>
        </div>
      </header>

      {/* Main Split Content */}
      <main className="mx-auto grid max-w-[1240px] grid-cols-1 items-center gap-8 px-4 py-10 sm:px-6 lg:grid-cols-12 lg:py-16">
        {/* Left Narrative */}
        <section className="space-y-6 lg:col-span-7">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-highlight/35 bg-highlight/10 px-3 py-1 font-mono text-[11px] font-semibold text-highlight">
              <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
              EU-HOSTED · GDPR · EU AI ACT
            </span>
            <span className="rounded-full border border-premium/45 bg-premium/15 px-3 py-1 font-mono text-[11px] font-semibold tracking-wider text-premium uppercase">
              SIMULATED TRIAL SEED
            </span>
          </div>

          <h1 className="font-display text-3xl leading-tight font-extrabold tracking-tight text-foreground sm:text-5xl">
            {locale === "fr" ? (
              <>
                Intelligence des Appels d&apos;Offres,{" "}
                <span className="text-highlight">Gouvernée de Bout en Bout.</span>
              </>
            ) : (
              <>
                Global Tender Intelligence,{" "}
                <span className="text-highlight">Governed End-to-End.</span>
              </>
            )}
          </h1>

          <p className="max-w-xl text-sm leading-relaxed text-secondary sm:text-base">
            {locale === "fr"
              ? "Identifiez les opportunités, recherchez dans les clauses et historiques d'attribution, évaluez vos fournisseurs et validez chaque soumission sous contrôle humain et audit cryptographique."
              : "Discover public procurement opportunities, search extracted clauses and historical awards, evaluate factory compliance and landed cost, and export bids only after human sign-off."}
          </p>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div className="glass-panel rounded-2xl p-4">
              <div className="font-mono text-[11px] font-bold tracking-wider text-highlight uppercase">
                01 · CONNECT
              </div>
              <div className="mt-1.5 font-display text-sm font-semibold text-foreground">
                {locale === "fr" ? "Portails Unifiés" : "Unified Portals"}
              </div>
              <p className="mt-1 text-xs leading-relaxed text-muted">
                {locale === "fr"
                  ? "TED, BOAMP, UNGM, SAM.gov & Etimad dans un dossier unique."
                  : "TED, BOAMP, UNGM, SAM.gov & Etimad normalized in one workspace."}
              </p>
            </div>

            <div className="glass-panel rounded-2xl p-4">
              <div className="font-mono text-[11px] font-bold tracking-wider text-highlight uppercase">
                02 · REASON
              </div>
              <div className="mt-1.5 font-display text-sm font-semibold text-foreground">
                {locale === "fr" ? "Preuves & Coûts" : "Grounded Research"}
              </div>
              <p className="mt-1 text-xs leading-relaxed text-muted">
                {locale === "fr"
                  ? "Clauses sourcées, conformité usine et calcul Incoterms exact."
                  : "Cited clauses, supplier readiness & deterministic Incoterms math."}
              </p>
            </div>

            <div className="glass-panel rounded-2xl p-4">
              <div className="font-mono text-[11px] font-bold tracking-wider text-highlight uppercase">
                03 · AUDIT
              </div>
              <div className="mt-1.5 font-display text-sm font-semibold text-foreground">
                {locale === "fr" ? "Chaîne SHA-256" : "Immutable Vault"}
              </div>
              <p className="mt-1 text-xs leading-relaxed text-muted">
                {locale === "fr"
                  ? "Blocage 409 si additif non ré-approuvé et piste SHA-256."
                  : "409 export lock on stale approvals & verifiable SHA-256 audit log."}
              </p>
            </div>
          </div>
        </section>

        {/* Right Sign-in Card */}
        <section className="lg:col-span-5">
          <div className="glass-panel rounded-2xl p-6 sm:p-8">
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-highlight/35 bg-primary/15 text-highlight">
                <Lock className="h-5 w-5" aria-hidden="true" />
              </div>
              <div>
                <h2 className="font-display text-xl font-bold text-foreground">
                  {locale === "fr" ? "Accès Plateforme" : "Workspace Sign In"}
                </h2>
                <p className="text-xs text-muted">
                  {locale === "fr"
                    ? "Environnement de démonstration protégé"
                    : "Protected evaluation environment"}
                </p>
              </div>
            </div>

            <form onSubmit={(e) => void handleSubmit(e)} className="mt-6 space-y-4">
              <div>
                <label
                  htmlFor="login-username"
                  className="mb-1.5 block text-xs font-medium text-secondary"
                >
                  {locale === "fr" ? "Nom d'utilisateur" : "Username"}
                </label>
                <input
                  id="login-username"
                  data-testid="login-username"
                  type="text"
                  autoComplete="username"
                  required
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder="admin"
                  className="w-full rounded-xl border border-border bg-surface-raised px-3.5 py-2.5 text-sm text-foreground placeholder:text-muted focus:border-highlight/60 focus:outline-none"
                />
              </div>

              <div>
                <label
                  htmlFor="login-password"
                  className="mb-1.5 block text-xs font-medium text-secondary"
                >
                  {locale === "fr" ? "Mot de passe" : "Password"}
                </label>
                <div className="relative">
                  <input
                    id="login-password"
                    data-testid="login-password"
                    type={showPassword ? "text" : "password"}
                    autoComplete="current-password"
                    required
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="••••••••••••"
                    className="w-full rounded-xl border border-border bg-surface-raised py-2.5 pr-10 pl-3.5 text-sm text-foreground placeholder:text-muted focus:border-highlight/60 focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((prev) => !prev)}
                    aria-label={showPassword ? "Hide password" : "Show password"}
                    className="absolute top-1/2 right-3 -translate-y-1/2 text-muted transition hover:text-foreground"
                  >
                    {showPassword ? (
                      <EyeOff className="h-4 w-4" aria-hidden="true" />
                    ) : (
                      <Eye className="h-4 w-4" aria-hidden="true" />
                    )}
                  </button>
                </div>
              </div>

              {error ? (
                <div
                  role="alert"
                  className="rounded-xl border border-critical/45 bg-critical/10 px-3.5 py-2.5 text-xs text-critical"
                >
                  {error}
                </div>
              ) : null}

              <button
                type="submit"
                data-testid="login-submit"
                disabled={loading}
                className="btn-cta flex w-full items-center justify-center gap-2 px-5 py-3 text-sm font-semibold"
              >
                <span>
                  {loading
                    ? locale === "fr"
                      ? "Connexion…"
                      : "Signing in…"
                    : locale === "fr"
                      ? "Accéder à CYRKIL"
                      : "Enter CYRKIL Workspace"}
                </span>
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </button>
            </form>

            <div className="mt-6 flex items-center gap-2 border-t border-border pt-4 text-[11px] text-muted">
              <ShieldCheck className="h-4 w-4 shrink-0 text-highlight" aria-hidden="true" />
              <span>
                {locale === "fr"
                  ? "Humain dans la boucle · Les engagements exigent une validation humaine"
                  : "Human in the loop · Commitments require human approval"}
              </span>
            </div>
          </div>
        </section>
      </main>
    </div>
  );
}
