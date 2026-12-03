"use client";

import { useState } from "react";
import { Button, Dialog, Field, Textarea } from "@/components/ui";
import { archiveTender } from "@/lib/bffClient";
import { useI18n } from "@/lib/i18n";

/** Confirms "Remove from list" (archive). Mounted while `tender` is set, so the reason starts empty. */
export function RemoveTenderDialog({
  tender,
  onClose,
  onRemoved,
}: {
  tender: { id: string; title: string };
  onClose: () => void;
  onRemoved: () => void;
}) {
  const { locale, t } = useI18n();
  const fr = locale === "fr";
  const [reason, setReason] = useState("");
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);

  const confirm = async () => {
    setSaving(true);
    setFailed(false);
    try {
      await archiveTender(tender.id, reason.trim() || undefined);
      onRemoved();
    } catch {
      setFailed(true);
      setSaving(false);
    }
  };

  return (
    <Dialog
      open
      onClose={onClose}
      title={fr ? "Retirer de la liste ?" : "Remove from list?"}
      description={
        fr
          ? "Le retire de votre liste. L'historique et les validations sont conservés ; vous pouvez le restaurer."
          : "Removes it from your list. History and approvals are kept; you can restore it."
      }
      footer={
        <>
          <Button onClick={onClose}>{t("common.cancel")}</Button>
          <Button variant="primary" data-testid="tender-remove-confirm" loading={saving} onClick={() => void confirm()}>
            {fr ? "Retirer de la liste" : "Remove from list"}
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <p className="text-sm font-medium text-foreground [overflow-wrap:anywhere]">{tender.title}</p>
        <Field label={fr ? "Motif (facultatif)" : "Reason (optional)"}>
          <Textarea rows={3} maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} />
        </Field>
        {failed ? (
          <p role="alert" className="text-sm text-critical">
            {fr ? "Le retrait a échoué. Réessayez." : "Could not remove it. Try again."}
          </p>
        ) : null}
      </div>
    </Dialog>
  );
}
