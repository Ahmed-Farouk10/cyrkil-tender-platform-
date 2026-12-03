"use client";

import { useState } from "react";
import { useTenderSuppliers } from "@/components/sourcing/useTenderSuppliers";
import { Button, Field, Input, Panel, Select } from "@/components/ui";
import {
  addQualificationDocument,
  getQualificationFile,
  saveQualificationFacts,
  type QualificationDocumentRequest,
  type QualificationFactsRequest,
} from "@/lib/bffClient";
import { formatReadableDate } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import type { FactStatus, QualificationFile, SupplierType } from "@/lib/types";

const EMPTY_DOCUMENT: QualificationDocumentRequest = {
  doc_type: "",
  issuer: "",
  issued_on: "",
  expires_on: "",
  factory_scope: "",
  product_scope: "",
  verified: false,
};

const SUPPLIER_TYPES: SupplierType[] = ["FACTORY", "TRADER", "AGENT"];

function statusLabel(status: FactStatus, fr: boolean): string {
  if (status === "VERIFIED") return fr ? "Vérifié" : "Verified";
  return fr ? "À confirmer" : "To confirm";
}

function factsOf(file: QualificationFile): QualificationFactsRequest {
  return {
    supplier_type: file.supplier_type,
    capacity_status: file.capacity_status,
    quantity_status: file.quantity_status,
    lead_time_status: file.lead_time_status,
  };
}

/** Qualification file of one supplier: its type, the status of each fact, and its documents. */
export function SupplierQualificationPanel({ tenderId }: { tenderId: string }) {
  const { locale } = useI18n();
  const fr = locale === "fr";
  const suppliers = useTenderSuppliers(tenderId);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [file, setFile] = useState<QualificationFile | null>(null);
  const [facts, setFacts] = useState<QualificationFactsRequest | null>(null);
  const [draft, setDraft] = useState<QualificationDocumentRequest>(EMPTY_DOCUMENT);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const open = async (supplierId: string) => {
    setSelectedId(supplierId);
    setError(null);
    try {
      const loaded = await getQualificationFile(supplierId);
      setFile(loaded);
      setFacts(factsOf(loaded));
    } catch {
      setError(fr ? "Dossier introuvable." : "Could not load the file.");
    }
  };

  const saveFacts = async () => {
    if (!selectedId || !facts) return;
    setBusy(true);
    setError(null);
    try {
      const saved = await saveQualificationFacts(selectedId, facts, crypto.randomUUID());
      setFile(saved);
      setFacts(factsOf(saved));
    } catch {
      setError(fr ? "Enregistrement impossible. Réessayez." : "Could not save. Try again.");
    } finally {
      setBusy(false);
    }
  };

  const addDocument = async () => {
    if (!selectedId) return;
    setBusy(true);
    setError(null);
    try {
      await addQualificationDocument(selectedId, draft, crypto.randomUUID());
      setDraft(EMPTY_DOCUMENT);
      await open(selectedId);
    } catch {
      setError(fr ? "Document refusé : vérifiez les dates et les champs." : "Document rejected: check the dates and fields.");
    } finally {
      setBusy(false);
    }
  };

  const documentReady =
    draft.doc_type && draft.issuer && draft.issued_on && draft.expires_on && draft.factory_scope && draft.product_scope;

  return (
    <Panel
      data-testid="supplier-qualification-panel"
      title={fr ? "Dossier fournisseur" : "Supplier qualification file"}
      description={
        fr
          ? "Un document ne vaut que pour l'usine et le produit qu'il nomme. Alertes d'expiration à 90, 60 et 30 jours."
          : "A document is valid only for the factory and product it names. Expiry alerts at 90, 60 and 30 days."
      }
    >
      <div className="space-y-4">
        <div className="flex flex-wrap gap-2" role="group" aria-label={fr ? "Fournisseurs" : "Suppliers"}>
          {suppliers.map((s) => (
            <Button
              key={s.id}
              variant={selectedId === s.id ? "primary" : "secondary"}
              size="sm"
              aria-pressed={selectedId === s.id}
              onClick={() => void open(s.id)}
            >
              {s.name}
            </Button>
          ))}
          {suppliers.length === 0 ? (
            <p className="text-sm text-muted">{fr ? "Aucun fournisseur pour cet appel d'offres." : "No suppliers for this tender."}</p>
          ) : null}
        </div>

        {file && facts ? (
          <div className="space-y-4" data-testid="qualification-file">
            <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
              <div>
                <dt className="text-xs text-muted">{fr ? "Documents" : "Documents"}</dt>
                <dd data-testid="qualification-documents-status">{statusLabel(file.documents_status, fr)}</dd>
              </div>
              <div>
                <dt className="text-xs text-muted">{fr ? "Capacité" : "Capacity"}</dt>
                <dd>{statusLabel(file.capacity_status, fr)}</dd>
              </div>
              <div>
                <dt className="text-xs text-muted">{fr ? "Quantité" : "Quantity"}</dt>
                <dd>{statusLabel(file.quantity_status, fr)}</dd>
              </div>
              <div>
                <dt className="text-xs text-muted">{fr ? "Délai" : "Lead time"}</dt>
                <dd>{statusLabel(file.lead_time_status, fr)}</dd>
              </div>
            </dl>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
              <Field label={fr ? "Rôle" : "Role"}>
                <Select
                  aria-label={fr ? "Rôle" : "Role"}
                  value={facts.supplier_type ?? ""}
                  onChange={(e) =>
                    setFacts({ ...facts, supplier_type: (e.target.value || null) as SupplierType | null })
                  }
                >
                  <option value="">{fr ? "Non choisi" : "Not chosen"}</option>
                  {SUPPLIER_TYPES.map((t) => (
                    <option key={t} value={t}>
                      {t}
                    </option>
                  ))}
                </Select>
              </Field>
              {(["capacity_status", "quantity_status", "lead_time_status"] as const).map((key) => (
                <Field key={key} label={statusKeyLabel(key, fr)}>
                  <Select
                    aria-label={statusKeyLabel(key, fr)}
                    value={facts[key]}
                    onChange={(e) => setFacts({ ...facts, [key]: e.target.value as FactStatus })}
                  >
                    <option value="TO_CONFIRM">{statusLabel("TO_CONFIRM", fr)}</option>
                    <option value="VERIFIED">{statusLabel("VERIFIED", fr)}</option>
                  </Select>
                </Field>
              ))}
            </div>
            <Button variant="secondary" loading={busy} onClick={() => void saveFacts()}>
              {fr ? "Enregistrer le dossier" : "Save the file"}
            </Button>

            <ul className="divide-y divide-border" data-testid="qualification-documents">
              {file.documents.map((d) => (
                <li key={d.id} className="py-2 text-sm">
                  <span className="font-medium">{d.doc_type}</span>
                  <span className="text-muted">
                    {` · ${d.issuer} · ${d.factory_scope} / ${d.product_scope} · ${fr ? "expire le" : "expires"} ${formatReadableDate(d.expires_on, { locale, dateOnly: true })}`}
                  </span>
                  {d.expired ? <span className="ml-2 font-medium text-critical">{fr ? "Expiré" : "Expired"}</span> : null}
                  {!d.verified && !d.expired ? (
                    <span className="ml-2 text-muted">{fr ? "non vérifié" : "not verified"}</span>
                  ) : null}
                </li>
              ))}
            </ul>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <DocumentFields value={draft} onChange={setDraft} fr={fr} />
            </div>
            <Button
              variant="secondary"
              data-testid="qualification-add-document"
              disabled={!documentReady}
              loading={busy}
              onClick={() => void addDocument()}
            >
              {fr ? "Ajouter le document" : "Add document"}
            </Button>
          </div>
        ) : null}

        {error ? (
          <p role="alert" className="text-sm font-medium text-critical">
            {error}
          </p>
        ) : null}
      </div>
    </Panel>
  );
}

function statusKeyLabel(key: "capacity_status" | "quantity_status" | "lead_time_status", fr: boolean): string {
  const labels = {
    capacity_status: fr ? "Capacité" : "Capacity",
    quantity_status: fr ? "Quantité" : "Quantity",
    lead_time_status: fr ? "Délai" : "Lead time",
  };
  return labels[key];
}

function DocumentFields({
  value,
  onChange,
  fr,
}: {
  value: QualificationDocumentRequest;
  onChange: (next: QualificationDocumentRequest) => void;
  fr: boolean;
}) {
  const text = (key: "doc_type" | "issuer" | "factory_scope" | "product_scope", label: string) => (
    <Field label={label} key={key}>
      <Input value={value[key]} maxLength={200} onChange={(e) => onChange({ ...value, [key]: e.target.value })} />
    </Field>
  );
  const date = (key: "issued_on" | "expires_on", label: string) => (
    <Field label={label} key={key}>
      <Input type="date" value={value[key]} onChange={(e) => onChange({ ...value, [key]: e.target.value })} />
    </Field>
  );
  return (
    <>
      {text("doc_type", fr ? "Type de document" : "Document type")}
      {text("issuer", fr ? "Émetteur" : "Issuer")}
      {text("factory_scope", fr ? "Usine couverte" : "Factory covered")}
      {text("product_scope", fr ? "Produit couvert (ex. HS 8413.70)" : "Product covered (e.g. HS 8413.70)")}
      {date("issued_on", fr ? "Date d'émission" : "Issued on")}
      {date("expires_on", fr ? "Date d'expiration" : "Expires on")}
      <Button variant="ghost" aria-pressed={value.verified} onClick={() => onChange({ ...value, verified: !value.verified })}>
        {value.verified ? (fr ? "Vérifié par moi" : "Verified by me") : fr ? "Marquer comme vérifié" : "Mark as verified"}
      </Button>
    </>
  );
}
