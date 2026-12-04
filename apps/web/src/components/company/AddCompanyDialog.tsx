"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { Button, Dialog, Field, Input, Select } from "@/components/ui";
import { companyErrorText } from "@/components/company/companyErrors";
import { createOrganisation } from "@/lib/bffClient";
import { useI18n } from "@/lib/i18n";
import type { OrganisationKind } from "@/lib/types";

/** Only our company and competitors are typed in here. Suppliers, partners and buyers link to their own lists. */
const TYPED_KINDS: OrganisationKind[] = ["OWN", "COMPETITOR"];

export interface AddCompanyDialogProps {
  open: boolean;
  initialKind: OrganisationKind;
  onClose: () => void;
  onCreated: (organisationId: string) => void;
}

export function AddCompanyDialog({ open, initialKind, onClose, onCreated }: AddCompanyDialogProps) {
  const { t } = useI18n();
  const idempotency = useRef<string | null>(null);
  const [kind, setKind] = useState<OrganisationKind>(initialKind);
  const [name, setName] = useState("");
  const [country, setCountry] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setKind(initialKind);
    setName("");
    setCountry("");
    setError(null);
    idempotency.current = null;
  }, [open, initialKind]);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!name.trim()) {
      setError(t("company.error.NAME_REQUIRED"));
      return;
    }
    // One key per attempt: a retry of the same entry replays the same answer instead of adding a second company.
    idempotency.current ??= crypto.randomUUID();
    setBusy(true);
    setError(null);
    try {
      const dossier = await createOrganisation(
        {
          kind,
          display_name: name.trim(),
          country: country.trim().toUpperCase() || null,
          lei: null,
          supplier_id: null,
          partner_id: null,
          buyer_id: null,
        },
        idempotency.current
      );
      onCreated(dossier.id);
    } catch (err) {
      setError(companyErrorText(err, t));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onClose={onClose} title={t("company.add.title")} data-testid="add-company-dialog">
      <form id="add-company-form" onSubmit={(event) => void submit(event)} className="space-y-4">
        <Field label={t("company.add.kind")}>
          <Select
            value={kind}
            onChange={(event) => {
              idempotency.current = null;
              setKind(event.target.value as OrganisationKind);
            }}
            data-testid="add-company-kind"
          >
            {TYPED_KINDS.map((option) => (
              <option key={option} value={option}>
                {t(`company.kind.${option}`)}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={t("company.add.name")} error={error ?? undefined}>
          <Input
            value={name}
            maxLength={200}
            required
            onChange={(event) => {
              idempotency.current = null;
              setName(event.target.value);
            }}
            data-testid="add-company-name"
          />
        </Field>
        <Field label={t("company.add.country")}>
          <Input
            value={country}
            maxLength={2}
            onChange={(event) => {
              idempotency.current = null;
              setCountry(event.target.value);
            }}
            data-testid="add-company-country"
          />
        </Field>
        <p className="text-xs text-muted">{t("company.add.linkHint")}</p>
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>
            {t("company.cancel")}
          </Button>
          <Button type="submit" variant="primary" loading={busy} disabled={busy} data-testid="add-company-submit">
            {t("company.add.submit")}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
