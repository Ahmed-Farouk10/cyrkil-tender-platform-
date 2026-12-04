"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { Eye, EyeOff, Moon, Sun } from "lucide-react";
import { CyrkilLogo } from "@/components/shell/CyrkilLogo";
import { Button, cx, Field, Input, Panel } from "@/components/ui";
import { useI18n } from "@/lib/i18n";
import { safeNextPath } from "@/lib/safeNext";
import { useTheme } from "@/lib/theme";
import type { Locale } from "@/lib/types";

const SERVER_ERROR_FR: Record<string, string> = {
  "Invalid username or password.":
    "Nom d'utilisateur ou mot de passe invalide.",
  "Too many failed attempts. Try again in a few minutes.":
    "Trop de tentatives échouées. Réessayez dans quelques minutes.",
  "Invalid request body.":
    "Requête de connexion invalide.",
  "The database is starting. Try again in a few seconds.":
    "La base de données démarre. Réessayez dans quelques secondes.",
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
  const { locale, setLocale, t } = useI18n();
  const { theme, toggleTheme } = useTheme();
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [rawError, setRawError] = useState<string | null>(null);
  const error = localizeAuthError(rawError, locale);
  // "waking" until the database answers; the sign-in is never blocked on it, it only waits for it if needed.
  const [dbState, setDbState] = useState<"waking" | "ready" | "slow">("waking");
  const wake = useRef<Promise<boolean> | null>(null);

  useEffect(() => {
    const slow = window.setTimeout(() => setDbState((s) => (s === "waking" ? "slow" : s)), 6_000);
    wake.current = fetch("/api/auth/wake", { cache: "no-store" })
      .then((res) => res.ok)
      .catch(() => false);
    void wake.current.then((ready) => {
      window.clearTimeout(slow);
      setDbState(ready ? "ready" : "slow");
    });
    return () => window.clearTimeout(slow);
  }, []);

  const handleSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    // Read the form, not React state: text typed or autofilled before hydration must not be lost.
    const form = new FormData(e.currentTarget);
    const username = String(form.get("username") ?? "");
    const password = String(form.get("password") ?? "");
    setLoading(true);
    setRawError(null);
    try {
      const signIn = () =>
        fetch("/api/auth/login", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ username, password }),
        });
      let res = await signIn();
      if (res.status === 503) {
        // The database was still waking: wait for the wake call, then try once more instead of showing an error.
        await (wake.current ?? Promise.resolve(false));
        res = await signIn();
      }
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
      <header className="border-b border-border bg-surface">
        <div className="mx-auto flex h-14 max-w-[1280px] items-center justify-between px-4 sm:px-6">
          <div className="flex items-center gap-2">
            <CyrkilLogo size="sm" />
            <span className="text-sm font-bold tracking-tight">CYRKIL</span>
          </div>

          <div className="flex items-center gap-2">
            <div
              role="group"
              aria-label={t("header.language")}
              className="inline-flex rounded-md border border-border-strong p-0.5"
            >
              {(["en", "fr"] satisfies Locale[]).map((code) => (
                <button
                  key={code}
                  type="button"
                  lang={code}
                  data-testid={locale === code ? undefined : "lang-toggle"}
                  aria-pressed={locale === code}
                  onClick={() => setLocale(code)}
                  className={cx(
                    "min-h-10 min-w-11 cursor-pointer rounded-sm px-2 text-xs font-semibold transition-colors sm:min-h-8 sm:min-w-9",
                    locale === code
                      ? "bg-surface-raised text-foreground"
                      : "text-muted hover:text-foreground"
                  )}
                >
                  {code.toUpperCase()}
                </button>
              ))}
            </div>
            <Button
              variant="ghost"
              size="sm"
              iconOnly
              data-testid="theme-toggle"
              aria-label={t("header.themeToggle")}
              title={t("header.themeToggle")}
              onClick={toggleTheme}
            >
              {theme === "dark" ? (
                <Sun className="h-4 w-4" aria-hidden="true" />
              ) : (
                <Moon className="h-4 w-4" aria-hidden="true" />
              )}
            </Button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-md space-y-6 px-4 py-8 sm:py-16">
        <div className="space-y-2">
          <h1 className="text-2xl font-semibold tracking-[-0.02em] text-foreground">
            CYRKIL
          </h1>
          <p className="text-sm text-secondary">
            {locale === "fr"
              ? "Espace de gestion des appels d'offres publics avec citations sourcées et contrôle d'export."
              : "Public-sector tender workspace with document citations and export controls."}
          </p>
        </div>

        <Panel title={locale === "fr" ? "Connexion" : "Sign in"}>
          <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
            <Field
              label={locale === "fr" ? "Nom d'utilisateur" : "Username"}
              id="login-username"
            >
              <Input
                data-testid="login-username"
                type="text"
                autoComplete="username"
                required
                name="username"
              />
            </Field>

            <Field
              label={locale === "fr" ? "Mot de passe" : "Password"}
              id="login-password"
            >
              <div className="relative">
                <Input
                  data-testid="login-password"
                  type={showPassword ? "text" : "password"}
                  autoComplete="current-password"
                  required
                  name="password"
                  className="pr-11"
                />
                <Button
                  variant="ghost"
                  size="sm"
                  iconOnly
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
                  className="absolute top-1/2 right-1 -translate-y-1/2"
                >
                  {showPassword ? (
                    <EyeOff className="h-4 w-4" aria-hidden="true" />
                  ) : (
                    <Eye className="h-4 w-4" aria-hidden="true" />
                  )}
                </Button>
              </div>
            </Field>

            {error ? (
              <div
                role="alert"
                aria-live="polite"
                className="rounded-md border border-critical/30 bg-critical/10 px-3 py-2 text-sm font-medium text-critical"
              >
                {error}
              </div>
            ) : null}

            <Button
              type="submit"
              variant="primary"
              loading={loading}
              data-testid="login-submit"
              className="w-full"
            >
              {loading && dbState !== "ready"
                ? locale === "fr"
                  ? "Connexion… la base de données démarre"
                  : "Signing in… starting the database"
                : locale === "fr"
                  ? "Se connecter"
                  : "Sign in"}
            </Button>
            <p role="status" aria-live="polite" data-testid="db-status" className="text-center text-xs text-secondary">
              {dbState === "ready"
                ? locale === "fr"
                  ? "Prêt."
                  : "Ready."
                : dbState === "slow"
                  ? locale === "fr"
                    ? "La base de données met plus de temps à démarrer. Vous pouvez quand même vous connecter."
                    : "The database is taking longer to start. You can still sign in."
                  : locale === "fr"
                    ? "Démarrage de la base de données… (quelques secondes après une période d'inactivité)"
                    : "Starting the database… (a few seconds after a quiet period)"}
            </p>
          </form>

          <p className="mt-4 text-center text-xs text-secondary">
            {locale === "fr"
              ? "Accès sur invitation — contactez l'équipe CYRKIL pour obtenir des identifiants de démonstration."
              : "Access is by invitation — contact the CYRKIL team for demo credentials."}
          </p>
        </Panel>

        <p className="text-center text-xs text-muted">{t("header.humanLoop")}</p>
      </main>
    </div>
  );
}
