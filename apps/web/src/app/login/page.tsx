"use client";

import { useState, type FormEvent } from "react";
import { ArrowRight, Eye, EyeOff, Lock, ShieldCheck } from "lucide-react";
import { CyrkilLogo } from "@/components/shell/CyrkilLogo";
import { useI18n } from "@/lib/i18n";
import { safeNextPath } from "@/lib/safeNext";
import { useTheme } from "@/lib/theme";

const SERVER_ERROR_FR: Record<string, string> = {
  "Invalid username or password.":
    "Nom d'utilisateur ou mot de passe invalide.",
  "Too many failed attempts. Try again in a few minutes.":
    "Trop de tentatives échouées. Réessayez dans quelques minutes.",
  "Invalid request body.":
    "Requête de connexion invalide.",
  "Authentication is not configured on this deployment.":
    "L'authentification n'est pas configurée sur ce déploiement.",
};

function localizeAuthError(
  rawError: string | null,
  locale: "en" | "fr"
): string | null {
  if (!rawError) return null;
  if (rawError === "__NETWORK_ERROR__") {
    return locale === "fr"
      ? "Impossible de contacter le serveur d'authentification."
      : "Unable to reach the authentication service.";
  }
  if (rawError === "__GENERIC_ERROR__") {
    return locale === "fr"
      ? "Identifiants invalides. Vérifiez votre nom d'utilisateur et mot de passe."
      : "Invalid credentials. Check your username and password.";
  }
  if (locale === "fr") {
    return (
      SERVER_ERROR_FR[rawError] ??
      "Échec de l'authentification. Vérifiez vos identifiants ou réessayez."
    );
  }
  return rawError;
}

export default function LoginPage() {
  const { locale, toggleLocale } = useI18n();
  const { theme, toggleTheme } = useTheme();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [rawError, setRawError] = useState<string | null>(null);
  const error = localizeAuthError(rawError, locale);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setRawError(null);
    try {
      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username, password }),
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        setRawError(data.error?.trim() || "__GENERIC_ERROR__");
        return;
      }

      const params = new URLSearchParams(window.location.search);
      window.location.assign(safeNextPath(params.get("next")));
    } catch {
      setRawError("__NETWORK_ERROR__");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-canvas text-foreground">
      {/* Top Bar */}
      <header className="border-b border-border bg-surface">
        <div className="mx-auto flex max-w-[1240px] items-center justify-between px-4 py-3.5 sm:px-6">
          <div className="flex items-center gap-3">
            <CyrkilLogo size="md" />
            <div>
              <div className="font-display text-sm font-bold tracking-tight text-foreground sm:text-base">
                CYRKIL Tenders
              </div>
              <div className="text-xs text-secondary">
                {locale === "fr"
                  ? "Espace Marchés Publics"
                  : "Public-Sector Procurement Workspace"}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              data-testid="lang-toggle"
              aria-label={
                locale === "fr"
                  ? "Basculer la langue en anglais"
                  : "Switch language to French"
              }
              onClick={toggleLocale}
              className="btn-secondary inline-flex h-8 items-center px-2.5 font-mono text-xs font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:ring-offset-surface"
            >
              {locale === "en" ? "EN / FR" : "FR / EN"}
            </button>
            <button
              type="button"
              data-testid="theme-toggle"
              aria-label={
                locale === "fr"
                  ? "Basculer le thème clair/sombre"
                  : "Toggle light/dark theme"
              }
              onClick={toggleTheme}
              className="btn-secondary inline-flex h-8 w-8 items-center justify-center text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:ring-offset-surface"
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
          <p className="font-mono text-xs font-semibold tracking-wider text-secondary uppercase">
            {locale === "fr"
              ? "CONNECTER → RAISONNER → AUDITER"
              : "CONNECT → REASON → AUDIT"}
          </p>

          <h1 className="font-display text-3xl leading-tight font-bold tracking-tight text-foreground sm:text-5xl">
            {locale === "fr" ? (
              <>
                Gestion des Appels d&apos;Offres Publics,{" "}
                <span className="text-primary">Sous Contrôle Déterministe.</span>
              </>
            ) : (
              <>
                Public-Sector Tender Management,{" "}
                <span className="text-primary">With Deterministic Export Controls.</span>
              </>
            )}
          </h1>

          <p className="max-w-xl text-sm leading-relaxed text-secondary sm:text-base">
            {locale === "fr"
              ? "Importez les avis officiels, ancrez chaque exigence dans le document source, évaluez la conformité fournisseur et le coût rendu, et bloquez l'export lorsqu'un additif annule une version approuvée."
              : "Ingest official tender notices, ground extracted requirements in source documents, evaluate supplier compliance and landed cost, and block exports when an addendum supersedes an approved version."}
          </p>

          <div className="divide-y divide-border rounded-xl border border-border bg-surface">
            <div className="flex items-start gap-4 p-4">
              <span className="pt-0.5 font-mono text-xs font-semibold text-primary">01</span>
              <div>
                <div className="font-display text-sm font-semibold text-foreground">
                  {locale === "fr" ? "Import des Avis Officiels" : "Official Notice Ingestion"}
                </div>
                <p className="mt-0.5 text-xs leading-relaxed text-secondary">
                  {locale === "fr"
                    ? "EU TED v3, BOAMP France, Banque Mondiale, SAM.gov et documents importés par l'utilisateur."
                    : "EU TED v3, BOAMP France, World Bank, SAM.gov, and user-uploaded tender documents."}
                </p>
              </div>
            </div>

            <div className="flex items-start gap-4 p-4">
              <span className="pt-0.5 font-mono text-xs font-semibold text-primary">02</span>
              <div>
                <div className="font-display text-sm font-semibold text-foreground">
                  {locale === "fr" ? "Clauses Sourcées & Coûts Déterministes" : "Cited Clauses & Deterministic Costing"}
                </div>
                <p className="mt-0.5 text-xs leading-relaxed text-secondary">
                  {locale === "fr"
                    ? "Exigences citées au document source, conformité fournisseur et calcul exact en Decimal."
                    : "Document-cited requirements, supplier readiness checks, and exact Decimal Incoterms math."}
                </p>
              </div>
            </div>

            <div className="flex items-start gap-4 p-4">
              <span className="pt-0.5 font-mono text-xs font-semibold text-primary">03</span>
              <div>
                <div className="font-display text-sm font-semibold text-foreground">
                  {locale === "fr" ? "Blocage Additif & Coffre de Preuves" : "Addendum Lock & Evidence Vault"}
                </div>
                <p className="mt-0.5 text-xs leading-relaxed text-secondary">
                  {locale === "fr"
                    ? "Blocage 409 sur approbation obsolète et piste d'audit chaînée en SHA-256."
                    : "409 export block on stale approvals and SHA-256 hash-chained audit trail."}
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
                  {locale === "fr" ? "Connexion à l'Espace" : "Workspace Sign In"}
                </h2>
                <p className="text-xs text-secondary">
                  {locale === "fr"
                    ? "Environnement d'évaluation protégé"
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
                  className="h-10 w-full rounded-lg border border-border bg-surface-raised px-3.5 text-sm text-foreground placeholder:text-secondary focus:border-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:ring-offset-surface"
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
                    className="h-10 w-full rounded-lg border border-border bg-surface-raised pr-10 pl-3.5 text-sm text-foreground placeholder:text-secondary focus:border-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:ring-offset-surface"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((prev) => !prev)}
                    aria-label={
                      locale === "fr"
                        ? showPassword
                          ? "Masquer le mot de passe"
                          : "Afficher le mot de passe"
                        : showPassword
                          ? "Hide password"
                          : "Show password"
                    }
                    className="absolute top-1/2 right-2.5 -translate-y-1/2 rounded p-1 text-secondary transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:ring-offset-surface"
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
                  aria-live="polite"
                  className="rounded-lg border border-critical/40 bg-critical/10 px-3.5 py-2.5 text-xs font-medium text-critical"
                >
                  {error}
                </div>
              ) : null}

              <button
                type="submit"
                data-testid="login-submit"
                disabled={loading}
                className="btn-cta flex h-10 w-full items-center justify-center gap-2 px-5 text-sm font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:ring-offset-surface"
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

            <p className="mt-4 text-center text-xs text-secondary">
              {locale === "fr"
                ? "Accès sur invitation — contactez l'équipe CYRKIL pour obtenir des identifiants de démonstration."
                : "Access is by invitation — contact the CYRKIL team for demo credentials."}
            </p>

            <div className="mt-6 flex items-center gap-2 border-t border-border pt-4 text-xs text-secondary">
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
