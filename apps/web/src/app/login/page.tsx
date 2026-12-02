"use client";

import { useState, type FormEvent } from "react";
import { ArrowRight, Eye, EyeOff, Lock, ShieldCheck } from "lucide-react";
import { CyrkilLogo } from "@/components/shell/CyrkilLogo";
import { useI18n } from "@/lib/i18n";
import { safeNextPath } from "@/lib/safeNext";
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
      window.location.assign(safeNextPath(params.get("next")));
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

          <div className="flex items-center gap-1.5">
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
              onClick={toggleTheme}
              className="btn-secondary inline-flex h-8 w-8 items-center justify-center text-sm"
            >
              {theme === "dark" ? "◐" : "◑"}
            </button>
          </div>
        </div>
      </header>

      {/* Main Split Content */}
      <main className="mx-auto grid max-w-[1200px] grid-cols-1 items-center gap-10 px-4 py-12 sm:px-6 lg:grid-cols-12 lg:py-20">
        {/* Left Narrative */}
        <section className="space-y-6 lg:col-span-7">
          <div className="flex flex-wrap items-center gap-2">
            <span className="rounded-md border border-border bg-surface-raised px-2.5 py-1 font-mono text-[10px] font-semibold tracking-wider text-secondary uppercase">
              EU-HOSTED · GDPR · EU AI ACT
            </span>
            <span className="rounded-md border border-premium/35 bg-premium/10 px-2.5 py-1 font-mono text-[10px] font-semibold tracking-wider text-premium uppercase">
              SIMULATED TRIAL SEED
            </span>
          </div>

          <h1 className="font-display text-3xl leading-tight font-bold tracking-tight text-foreground sm:text-5xl">
            {locale === "fr" ? (
              <>
                Intelligence des Appels d&apos;Offres,{" "}
                <span className="text-primary">Gouvernée de Bout en Bout.</span>
              </>
            ) : (
              <>
                Global Tender Intelligence,{" "}
                <span className="text-primary">Governed End-to-End.</span>
              </>
            )}
          </h1>

          <p className="max-w-xl text-sm leading-relaxed text-secondary sm:text-base">
            {locale === "fr"
              ? "Identifiez les opportunités, recherchez dans les clauses et historiques d'attribution, évaluez vos fournisseurs et validez chaque soumission sous contrôle humain et audit cryptographique."
              : "Discover public procurement opportunities, search extracted clauses and historical awards, evaluate factory compliance and landed cost, and export bids only after human sign-off."}
          </p>

          <div className="divide-y divide-border rounded-xl border border-border bg-surface">
            <div className="flex items-start gap-4 p-4">
              <span className="font-mono text-xs font-semibold text-primary pt-0.5">01</span>
              <div>
                <div className="font-display text-sm font-semibold text-foreground">
                  {locale === "fr" ? "Portails Unifiés" : "Unified Portals"}
                </div>
                <p className="mt-0.5 text-xs text-muted">
                  {locale === "fr"
                    ? "EU TED, BOAMP, Banque Mondiale & SAM.gov normalisés dans un dossier unique."
                    : "EU TED, BOAMP, World Bank & SAM.gov normalized in one workspace."}
                </p>
              </div>
            </div>

            <div className="flex items-start gap-4 p-4">
              <span className="font-mono text-xs font-semibold text-primary pt-0.5">02</span>
              <div>
                <div className="font-display text-sm font-semibold text-foreground">
                  {locale === "fr" ? "Preuves & Coûts" : "Grounded Research"}
                </div>
                <p className="mt-0.5 text-xs text-muted">
                  {locale === "fr"
                    ? "Clauses sourcées, conformité usine et calcul Incoterms 2020 exact."
                    : "Cited clauses, supplier readiness & deterministic Incoterms 2020 math."}
                </p>
              </div>
            </div>

            <div className="flex items-start gap-4 p-4">
              <span className="font-mono text-xs font-semibold text-primary pt-0.5">03</span>
              <div>
                <div className="font-display text-sm font-semibold text-foreground">
                  {locale === "fr" ? "Chaîne SHA-256" : "Immutable Vault"}
                </div>
                <p className="mt-0.5 text-xs text-muted">
                  {locale === "fr"
                    ? "Blocage 409 si additif non ré-approuvé et piste d'audit SHA-256."
                    : "409 export lock on stale approvals & verifiable SHA-256 audit log."}
                </p>
              </div>
            </div>
          </div>
        </section>

        {/* Right Sign-in Card */}
        <section className="lg:col-span-5">
          <div className="glass-panel rounded-xl p-6 sm:p-8">
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-lg border border-border bg-surface-raised text-primary">
                <Lock className="h-4 w-4" aria-hidden="true" />
              </div>
              <div>
                <h2 className="font-display text-lg font-bold text-foreground">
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
                  className="h-10 w-full rounded-lg border border-border bg-surface-raised px-3.5 text-sm text-foreground placeholder:text-muted focus:border-primary focus:outline-none"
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
                    className="h-10 w-full rounded-lg border border-border bg-surface-raised pr-10 pl-3.5 text-sm text-foreground placeholder:text-muted focus:border-primary focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((prev) => !prev)}
                    aria-label={showPassword ? "Hide password" : "Show password"}
                    className="absolute top-1/2 right-3 -translate-y-1/2 text-muted transition-colors hover:text-foreground"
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
                  className="rounded-lg border border-critical/35 bg-critical/10 px-3.5 py-2.5 text-xs text-critical"
                >
                  {error}
                </div>
              ) : null}

              <button
                type="submit"
                data-testid="login-submit"
                disabled={loading}
                className="btn-cta flex h-10 w-full items-center justify-center gap-2 px-5 text-sm font-semibold"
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

            <p className="mt-3 text-center text-[11px] text-muted">
              {locale === "fr"
                ? "Accès sur invitation — contactez l'équipe CYRKIL pour obtenir des identifiants de démonstration."
                : "Access is by invitation — contact the CYRKIL team for demo credentials."}
            </p>

            <div className="mt-6 flex items-center gap-2 border-t border-border pt-4 text-[11px] text-muted">
              <ShieldCheck className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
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
