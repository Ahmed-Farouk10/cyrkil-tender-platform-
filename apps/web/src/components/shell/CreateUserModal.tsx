"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { CheckCircle2, Eye, EyeOff, RefreshCw } from "lucide-react";
import {
  Button,
  Dialog,
  EmptyState,
  Field,
  Input,
  Select,
  Skeleton,
} from "@/components/ui";
import { BffHttpError, createTenantUser, listTenantUsers } from "@/lib/bffClient";
import { useI18n } from "@/lib/i18n";
import { codeLabel } from "@/lib/labels";
import type { TenantUserSummary, UserRole } from "@/lib/types";

interface CreateUserModalProps {
  open: boolean;
  onClose: () => void;
}

const USERNAME_RE = /^[a-z0-9._-]{2,40}$/;
const ROLES: UserRole[] = [
  "TECHNICAL_BID_LEAD",
  "COMMERCIAL_LEAD",
  "AUTHORIZED_SIGNATORY",
];

export function CreateUserModal({ open, onClose }: CreateUserModalProps) {
  const { locale, t } = useI18n();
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
            : "Unable to load users."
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
      setFormError(fr ? "Le nom complet est requis." : "Full name is required.");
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
              ? "Cet identifiant est déjà utilisé."
              : "This username already exists."
          );
        } else if (code === "ROLE_NOT_PERMITTED") {
          setFormError(
            fr
              ? "Seul un signataire habilité peut créer des comptes utilisateurs."
              : "Only an authorized signatory can create user accounts."
          );
        } else {
          setFormError(err.message);
        }
      } else {
        setFormError(
          fr ? "Échec de la création du compte." : "Failed to create user account."
        );
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      size="lg"
      title={t("header.users")}
      description={
        fr
          ? "Consultez les comptes actifs ou créez un nouvel accès."
          : "Review active accounts or create a new user login."
      }
      data-testid="create-user-modal"
    >
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <section className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-foreground">
              {fr ? `Comptes actifs (${users.length})` : `Active accounts (${users.length})`}
            </h3>
            <Button size="sm" loading={loadingList} onClick={() => void fetchUsers()}>
              <RefreshCw className="h-4 w-4 motion-safe:animate-none" aria-hidden="true" />
              {t("common.refresh")}
            </Button>
          </div>

          {listError ? (
            <EmptyState
              tone="error"
              title={fr ? "Impossible de charger les comptes" : "Could not load accounts"}
              description={listError}
              action={
                <Button onClick={() => void fetchUsers()}>
                  {fr ? "Réessayer" : "Retry"}
                </Button>
              }
            />
          ) : loadingList && users.length === 0 ? (
            <Skeleton lines={3} />
          ) : users.length === 0 ? (
            <EmptyState title={fr ? "Aucun utilisateur trouvé." : "No users found."} />
          ) : (
            <ul className="divide-y divide-border rounded-md border border-border">
              {users.map((u) => (
                <li key={u.id} className="space-y-1 p-3 text-sm">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="truncate font-medium text-foreground">{u.full_name}</p>
                      <p className="truncate text-xs text-secondary">
                        <span className="font-mono">@{u.username ?? "—"}</span> · {u.email}
                      </p>
                    </div>
                    <span className="shrink-0 text-xs font-medium text-secondary">
                      {codeLabel(u.role, locale)}
                    </span>
                  </div>
                  <p className="text-xs text-muted">
                    {u.has_password
                      ? fr
                        ? "Mot de passe configuré"
                        : "Password set"
                      : fr
                        ? "Compte démo"
                        : "Demo account"}
                  </p>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="space-y-4">
          <h3 className="text-sm font-semibold text-foreground">
            {fr ? "Créer un utilisateur" : "Create new user"}
          </h3>

          {formError ? (
            <div
              role="alert"
              className="rounded-md border border-critical/30 bg-critical/10 px-3 py-2 text-sm text-critical"
            >
              {formError}
            </div>
          ) : null}

          {successMsg ? (
            <div
              role="status"
              className="flex items-center gap-2 rounded-md border border-success/30 bg-success/10 px-3 py-2 text-sm text-success"
            >
              <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{successMsg}</span>
            </div>
          ) : null}

          <form onSubmit={(e) => void handleSubmit(e)} className="space-y-3" noValidate>
            <Field
              label={fr ? "Identifiant" : "Username"}
              id="new-user-username"
              hint={
                fr
                  ? "2–40 caractères : a-z, 0-9, point, tiret, underscore."
                  : "2–40 chars: lowercase a-z, 0-9, dot, hyphen, underscore."
              }
            >
              <Input
                data-testid="new-user-username"
                type="text"
                required
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="salma.hadid"
                autoComplete="off"
              />
            </Field>

            <Field label={fr ? "Nom complet" : "Full name"} id="new-user-fullname">
              <Input
                data-testid="new-user-fullname"
                type="text"
                required
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                placeholder="Salma Hadid"
              />
            </Field>

            <Field label={fr ? "Adresse e-mail" : "Email address"} id="new-user-email">
              <Input
                data-testid="new-user-email"
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="salma@cyrkil-demo.eu"
              />
            </Field>

            <Field label={fr ? "Rôle" : "Role"} id="new-user-role">
              <Select
                data-testid="new-user-role"
                value={role}
                onChange={(e) => setRole(e.target.value as UserRole)}
              >
                {ROLES.map((r) => (
                  <option key={r} value={r}>
                    {codeLabel(r, locale)}
                  </option>
                ))}
              </Select>
            </Field>

            <Field label={fr ? "Mot de passe" : "Password"} id="new-user-password">
              <div className="relative">
                <Input
                  data-testid="new-user-password"
                  type={showPassword ? "text" : "password"}
                  required
                  minLength={8}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder={fr ? "Min. 8 caractères" : "Min. 8 characters"}
                  autoComplete="new-password"
                  className="pr-11"
                />
                <Button
                  variant="ghost"
                  size="sm"
                  iconOnly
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

            <Button
              type="submit"
              variant="primary"
              loading={submitting}
              data-testid="create-user-submit"
              className="w-full"
            >
              {fr ? "Créer le compte" : "Create account"}
            </Button>
          </form>
        </section>
      </div>
    </Dialog>
  );
}
