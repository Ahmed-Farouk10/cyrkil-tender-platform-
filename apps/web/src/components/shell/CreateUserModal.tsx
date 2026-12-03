"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import {
  CheckCircle2,
  Eye,
  EyeOff,
  KeyRound,
  RefreshCw,
  UserPlus,
  Users,
  X,
} from "lucide-react";
import {
  BffHttpError,
  createTenantUser,
  listTenantUsers,
} from "@/lib/bffClient";
import { useI18n } from "@/lib/i18n";
import type { TenantUserSummary, UserRole } from "@/lib/types";

interface CreateUserModalProps {
  open: boolean;
  onClose: () => void;
}

const USERNAME_RE = /^[a-z0-9._-]{2,40}$/;

const ROLE_LABELS: Record<UserRole, { en: string; fr: string }> = {
  TECHNICAL_BID_LEAD: {
    en: "Technical Bid Lead",
    fr: "Responsable Technique",
  },
  COMMERCIAL_LEAD: {
    en: "Commercial Lead",
    fr: "Responsable Commercial",
  },
  AUTHORIZED_SIGNATORY: {
    en: "Authorized Signatory",
    fr: "Signataire Habilité",
  },
};

function formatRoleLabel(role: string, fr: boolean): string {
  if (role in ROLE_LABELS) {
    return fr
      ? ROLE_LABELS[role as UserRole].fr
      : ROLE_LABELS[role as UserRole].en;
  }
  return role;
}

export function CreateUserModal({ open, onClose }: CreateUserModalProps) {
  const { locale } = useI18n();
  const fr = locale === "fr";

  const [users, setUsers] = useState<TenantUserSummary[]>([]);
  const [loadingList, setLoadingList] = useState(false);
  const [listError, setListError] = useState<string | null>(null);

  const [username, setUsername] = useState("");
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<UserRole>("TECHNICAL_BID_LEAD");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const fetchUsers = useCallback(async () => {
    setLoadingList(true);
    setListError(null);
    try {
      const res = await listTenantUsers();
      setUsers(res.users);
    } catch (err) {
      setListError(
        err instanceof BffHttpError
          ? err.message
          : fr
            ? "Impossible de charger la liste des utilisateurs."
            : "Unable to load tenant users."
      );
    } finally {
      setLoadingList(false);
    }
  }, [fr]);

  useEffect(() => {
    if (!open) return;
    setFormError(null);
    setSuccessMsg(null);
    void fetchUsers();
  }, [open, fetchUsers]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setFormError(null);
    setSuccessMsg(null);

    const cleanUsername = username.trim().toLowerCase();
    const cleanFullName = fullName.trim();
    const cleanEmail = email.trim();

    if (!USERNAME_RE.test(cleanUsername)) {
      setFormError(
        fr
          ? "L'identifiant doit contenir 2 à 40 caractères (a-z, 0-9, ., _, -)."
          : "Username must be 2–40 characters (lowercase a-z, 0-9, ., _, -)."
      );
      return;
    }
    if (!cleanFullName) {
      setFormError(
        fr ? "Le nom complet est requis." : "Full name is required."
      );
      return;
    }
    if (!cleanEmail.includes("@") || !cleanEmail.split("@")[1]?.includes(".")) {
      setFormError(
        fr
          ? "Veuillez saisir une adresse e-mail valide."
          : "Please enter a valid email address."
      );
      return;
    }
    if (password.length < 8) {
      setFormError(
        fr
          ? "Le mot de passe doit contenir au moins 8 caractères."
          : "Password must be at least 8 characters."
      );
      return;
    }

    setSubmitting(true);
    try {
      const created = await createTenantUser({
        username: cleanUsername,
        full_name: cleanFullName,
        email: cleanEmail,
        role,
        password,
      });
      setUsername("");
      setFullName("");
      setEmail("");
      setPassword("");
      setSuccessMsg(
        fr
          ? `Compte « ${created.username ?? cleanUsername} » créé avec succès.`
          : `Account "${created.username ?? cleanUsername}" created.`
      );
      await fetchUsers();
    } catch (err) {
      if (err instanceof BffHttpError) {
        const detail = err.detail as { code?: string; message?: string } | null;
        const code = detail && typeof detail === "object" ? detail.code : undefined;
        if (code === "USERNAME_ALREADY_EXISTS") {
          setFormError(
            fr
              ? "Cet identifiant est déjà utilisé dans ce tenant."
              : "This username already exists in this tenant."
          );
        } else if (code === "ROLE_NOT_PERMITTED") {
          setFormError(
            fr
              ? "Seul un Signataire Habilité peut créer des comptes utilisateurs."
              : "Only an Authorized Signatory can create user accounts."
          );
        } else {
          setFormError(err.message);
        }
      } else {
        setFormError(
          fr
            ? "Échec de la création du compte utilisateur."
            : "Failed to create user account."
        );
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-canvas/80 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="create-user-modal-title"
      data-testid="create-user-modal"
    >
      <div className="glass-panel flex max-h-[90vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-border bg-surface shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between gap-3 border-b border-border px-5 py-4">
          <div className="flex items-center gap-2.5">
            <span className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-primary/15 text-primary">
              <Users className="h-4 w-4" aria-hidden="true" />
            </span>
            <div>
              <h2
                id="create-user-modal-title"
                className="font-display text-sm font-semibold text-foreground sm:text-base"
              >
                {fr ? "Utilisateurs du tenant" : "Tenant Users"}
              </h2>
              <p className="text-xs text-secondary">
                {fr
                  ? "Comptes DB isolés par tenant (RLS) avec hachage scrypt."
                  : "Tenant-scoped DB accounts (RLS) with salted scrypt credentials."}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={fr ? "Fermer la fenêtre" : "Close modal"}
            className="btn-secondary inline-flex h-8 w-8 items-center justify-center"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        {/* Body */}
        <div className="grid flex-1 grid-cols-1 gap-5 overflow-y-auto p-5 lg:grid-cols-2">
          {/* Left: Existing Users List */}
          <section className="space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="font-mono text-[11px] font-semibold tracking-wider text-secondary uppercase">
                {fr
                  ? `Comptes actifs (${users.length})`
                  : `Active accounts (${users.length})`}
              </h3>
              <button
                type="button"
                onClick={() => void fetchUsers()}
                disabled={loadingList}
                className="btn-secondary inline-flex h-7 items-center gap-1 px-2 text-[11px]"
              >
                <RefreshCw
                  className={`h-3 w-3 ${loadingList ? "animate-spin" : ""}`}
                  aria-hidden="true"
                />
                {fr ? "Actualiser" : "Refresh"}
              </button>
            </div>

            {listError ? (
              <div
                role="alert"
                className="rounded-lg border border-critical/40 bg-critical/10 px-3 py-2 text-xs text-critical"
              >
                {listError}
              </div>
            ) : null}

            <div className="space-y-2">
              {users.length === 0 && !loadingList ? (
                <div className="rounded-lg border border-border bg-surface-raised p-4 text-center text-xs text-secondary">
                  {fr ? "Aucun utilisateur trouvé." : "No users found."}
                </div>
              ) : (
                users.map((u) => (
                  <div
                    key={u.id}
                    className="rounded-lg border border-border bg-surface-raised p-3"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="truncate text-xs font-semibold text-foreground">
                          {u.full_name}
                        </div>
                        <div className="truncate font-mono text-[11px] text-secondary">
                          @{u.username ?? "—"} · {u.email}
                        </div>
                      </div>
                      <span className="shrink-0 rounded-md border border-border bg-canvas px-1.5 py-0.5 font-mono text-[10px] font-semibold text-foreground">
                        {formatRoleLabel(u.role, fr)}
                      </span>
                    </div>
                    <div className="mt-2 flex items-center gap-1.5 text-[11px] text-secondary">
                      <KeyRound className="h-3 w-3 text-muted" aria-hidden="true" />
                      <span>
                        {u.has_password
                          ? fr
                            ? "Mot de passe DB configuré"
                            : "DB password set"
                          : fr
                            ? "Compte démo (env)"
                            : "Demo account (env)"}
                      </span>
                    </div>
                  </div>
                ))
              )}
            </div>
          </section>

          {/* Right: Create User Form */}
          <section className="space-y-3 rounded-xl border border-border bg-surface-raised p-4">
            <div className="flex items-center gap-2">
              <UserPlus className="h-4 w-4 text-primary" aria-hidden="true" />
              <h3 className="font-display text-sm font-semibold text-foreground">
                {fr ? "Créer un utilisateur" : "Create new user"}
              </h3>
            </div>

            {formError ? (
              <div
                role="alert"
                className="rounded-lg border border-critical/40 bg-critical/10 px-3 py-2 text-xs text-critical"
              >
                {formError}
              </div>
            ) : null}

            {successMsg ? (
              <div
                role="status"
                className="flex items-center gap-2 rounded-lg border border-success/40 bg-success/10 px-3 py-2 text-xs text-success"
              >
                <CheckCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>{successMsg}</span>
              </div>
            ) : null}

            <form onSubmit={(e) => void handleSubmit(e)} className="space-y-3" noValidate>
              <div>
                <label
                  htmlFor="new-user-username"
                  className="mb-1 block text-xs font-medium text-foreground"
                >
                  {fr ? "Identifiant" : "Username"}
                </label>
                <input
                  id="new-user-username"
                  data-testid="new-user-username"
                  type="text"
                  required
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder="salma.hadid"
                  autoComplete="off"
                  className="w-full rounded-lg border border-border bg-canvas px-3 py-2 font-mono text-xs text-foreground placeholder:text-muted focus:border-primary focus:outline-none"
                />
                <p className="mt-1 text-[11px] text-secondary">
                  {fr
                    ? "2–40 caractères : a-z, 0-9, point, tiret, underscore."
                    : "2–40 chars: lowercase a-z, 0-9, dot, hyphen, underscore."}
                </p>
              </div>

              <div>
                <label
                  htmlFor="new-user-fullname"
                  className="mb-1 block text-xs font-medium text-foreground"
                >
                  {fr ? "Nom complet" : "Full name"}
                </label>
                <input
                  id="new-user-fullname"
                  data-testid="new-user-fullname"
                  type="text"
                  required
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  placeholder={fr ? "Salma Hadid" : "Salma Hadid"}
                  className="w-full rounded-lg border border-border bg-canvas px-3 py-2 text-xs text-foreground placeholder:text-muted focus:border-primary focus:outline-none"
                />
              </div>

              <div>
                <label
                  htmlFor="new-user-email"
                  className="mb-1 block text-xs font-medium text-foreground"
                >
                  {fr ? "Adresse e-mail" : "Email address"}
                </label>
                <input
                  id="new-user-email"
                  data-testid="new-user-email"
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="salma@cyrkil-demo.eu"
                  className="w-full rounded-lg border border-border bg-canvas px-3 py-2 text-xs text-foreground placeholder:text-muted focus:border-primary focus:outline-none"
                />
              </div>

              <div>
                <label
                  htmlFor="new-user-role"
                  className="mb-1 block text-xs font-medium text-foreground"
                >
                  {fr ? "Rôle RBAC" : "RBAC Role"}
                </label>
                <select
                  id="new-user-role"
                  data-testid="new-user-role"
                  value={role}
                  onChange={(e) => setRole(e.target.value as UserRole)}
                  className="w-full rounded-lg border border-border bg-canvas px-3 py-2 text-xs text-foreground focus:border-primary focus:outline-none"
                >
                  {(Object.keys(ROLE_LABELS) as UserRole[]).map((r) => (
                    <option key={r} value={r}>
                      {formatRoleLabel(r, fr)}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label
                  htmlFor="new-user-password"
                  className="mb-1 block text-xs font-medium text-foreground"
                >
                  {fr ? "Mot de passe" : "Password"}
                </label>
                <div className="relative">
                  <input
                    id="new-user-password"
                    data-testid="new-user-password"
                    type={showPassword ? "text" : "password"}
                    required
                    minLength={8}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder={fr ? "Min. 8 caractères" : "Min. 8 characters"}
                    autoComplete="new-password"
                    className="w-full rounded-lg border border-border bg-canvas px-3 py-2 pr-9 text-xs text-foreground placeholder:text-muted focus:border-primary focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((prev) => !prev)}
                    aria-label={
                      showPassword
                        ? fr
                          ? "Masquer le mot de passe"
                          : "Hide password"
                        : fr
                          ? "Afficher le mot de passe"
                          : "Show password"
                    }
                    className="absolute inset-y-0 right-0 flex items-center px-2.5 text-secondary hover:text-foreground"
                  >
                    {showPassword ? (
                      <EyeOff className="h-3.5 w-3.5" aria-hidden="true" />
                    ) : (
                      <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                    )}
                  </button>
                </div>
              </div>

              <button
                type="submit"
                data-testid="create-user-submit"
                disabled={submitting}
                className="btn-primary inline-flex w-full items-center justify-center gap-2 py-2 text-xs font-semibold"
              >
                <UserPlus className="h-3.5 w-3.5" aria-hidden="true" />
                {submitting
                  ? fr
                    ? "Création..."
                    : "Creating..."
                  : fr
                    ? "Créer le compte"
                    : "Create account"}
              </button>
            </form>
          </section>
        </div>
      </div>
    </div>
  );
}
