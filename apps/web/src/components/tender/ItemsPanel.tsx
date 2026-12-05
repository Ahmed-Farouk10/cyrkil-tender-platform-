"use client";

import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from "react";
import { Check, Quote, Upload } from "lucide-react";
import { Button, DataTable, Drawer, EmptyState, Field, Input, Panel, Skeleton, StatusBadge, type Column } from "@/components/ui";
import {
  BffHttpError,
  confirmTenderItem,
  getTenderItems,
  proposeItemHsCode,
} from "@/lib/bffClient";
import { uploadTenderFile } from "@/lib/storageUpload";
import { ProvenanceLabel } from "@/components/tender/ProvenanceLabel";
import { UploadProgress } from "@/components/tender/UploadProgress";
import { useUploadLimitMb } from "@/components/tender/useUploadLimit";
import { formatQty } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import type { CitedValue, DeliveryPlace, HsSource, Locale, TenderItem, TenderItemsResponse } from "@/lib/types";

/** An AI proposal or a person's unconfirmed entry is not checked until a person confirms it. */
function hsProvenanceStatus(source: HsSource): "VERIFIED" | "NEEDS_REVIEW" {
  return source === "CONFIRMED" || source === "OFFICIAL_NOTICE" ? "VERIFIED" : "NEEDS_REVIEW";
}

export function formatDeliveryPlaces(places: DeliveryPlace[] | null | undefined, locale: Locale): string | null {
  const regions = new Intl.DisplayNames([locale], { type: "region" });
  const lines = (places ?? []).map((p) => {
    const town = [p.postal_code, p.city].filter(Boolean).join(" ");
    const country = p.country && /^[A-Z]{2}$/.test(p.country) ? (regions.of(p.country) ?? p.country) : p.country;
    return [town, country, p.nuts ? `NUTS ${p.nuts}` : null].filter(Boolean).join(", ");
  });
  return lines.filter(Boolean).join(" · ") || null;
}

/** An HS proposal or the item itself still waits for a person. */
function actionErrorMessage(code: string | undefined, fr: boolean): string {
  switch (code) {
    case "ITEM_CHANGED":
      return fr
        ? "L'article a changé. Vérifiez-le à nouveau avant de confirmer."
        : "The item changed. Review it again before confirming.";
    case "AI_UNAVAILABLE":
      return fr
        ? "Le lecteur automatique n'a pas répondu. Le document est conservé : renvoyez-le pour réessayer."
        : "The automatic reader did not answer. The document is kept: upload it again to retry.";
    case "UNSUPPORTED_DOCUMENT":
      return fr
        ? "Seuls les fichiers PDF, DOCX, TXT, PNG et JPG sont lus."
        : "Only PDF, DOCX, TXT, PNG and JPG files can be read.";
    case "DOCUMENT_TOO_MANY_PAGES":
      return fr
        ? "Plus de 20 pages sans texte : découpez le document."
        : "More than 20 pages have no text: split the document.";
    case "OCR_TIMEOUT":
      return fr
        ? "La lecture a dépassé 60 secondes. Essayez un fichier plus court."
        : "Reading took longer than 60 seconds. Try a shorter file.";
    case "DOCUMENT_TOO_LARGE":
      return fr
        ? "Le fichier est trop volumineux pour ce serveur."
        : "The file is too large for this server.";
    case "OCR_UNAVAILABLE":
      return fr
        ? "La lecture automatique n'est pas disponible. Réessayez plus tard."
        : "Automatic reading is not available. Try again later.";
    case "EMPTY_DOCUMENT":
      return fr ? "Aucun texte n'a été trouvé dans le fichier." : "No text was found in the file.";
    case "UNREADABLE_DOCUMENT":
      return fr ? "Ce fichier ne peut pas être lu." : "This file could not be read.";
    case "DOCUMENT_STORE_UNAVAILABLE":
      return fr
        ? "Le document n'a pas pu être enregistré. Réessayez."
        : "The document could not be saved. Try again.";
    default:
      return fr ? "L'action a échoué. Réessayez." : "That did not work. Try again.";
  }
}

const awaitsConfirmation = (item: TenderItem) =>
  item.source === "PLACEHOLDER"
    ? Boolean(item.hs_code) && item.match_status !== "VERIFIED"
    : item.verification_status !== "VERIFIED" || (Boolean(item.hs_code) && item.match_status !== "VERIFIED");

export function ItemsPanel({
  tenderId,
  refreshKey,
  onDataChanged,
}: {
  tenderId: string;
  refreshKey: number;
  onDataChanged: () => void;
}) {
  const { locale } = useI18n();
  const fr = locale === "fr";
  const [data, setData] = useState<TenderItemsResponse | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [formKey, setFormKey] = useState(0);
  const [progress, setProgress] = useState<number | null>(null);
  const limitMb = useUploadLimitMb(tenderId);

  const load = useCallback(async () => {
    try {
      setData(await getTenderItems(tenderId));
      setLoadFailed(false);
    } catch {
      setLoadFailed(true);
    }
  }, [tenderId]);

  useEffect(() => {
    void load();
  }, [load, refreshKey]);

  const run = async (key: string, action: () => Promise<void>) => {
    setBusy(key);
    setError(null);
    try {
      await action();
    } catch (err: unknown) {
      const code = err instanceof BffHttpError ? (err.detail as { code?: string } | null)?.code : undefined;
      setError(actionErrorMessage(code, fr));
      await load();
    } finally {
      setBusy(null);
    }
  };

  const confirm = (item: TenderItem) =>
    run(`confirm-${item.id}`, async () => {
      await confirmTenderItem(tenderId, item.id, item.hs_code);
      await load();
      onDataChanged();
    });

  const propose = (item: TenderItem) =>
    run(`match-${item.id}`, async () => {
      await proposeItemHsCode(tenderId, item.id);
      await load();
    });

  const upload = (event: FormEvent) => {
    event.preventDefault();
    if (!file) return;
    setNotice(null);
    void run("upload", async () => {
      const result = await uploadTenderFile(tenderId, file, setProgress).finally(() => setProgress(null));
      const count = result.items_created;
      setNotice(
        count === 0
          ? fr
            ? "Document conservé, mais aucun article n'y a été lu."
            : "Document saved, but no items were read from it."
          : result.already_extracted
            ? fr
              ? `Ce document a déjà été lu (${count} article(s)).`
              : `This document was already read (${count} item(s)).`
            : fr
              ? `${count} article(s) lu(s). Chacun attend votre vérification.`
              : `${count} item(s) read. Each one needs your review.`
      );
      setFile(null);
      setFormKey((k) => k + 1);
      await load();
      onDataChanged();
    });
  };

  const notPublished = fr ? "Non publié par la source" : "Not published by the source";

  const quantity = (item: TenderItem): ReactNode => {
    if (item.source === "PLACEHOLDER") return <span className="text-muted">{notPublished}</span>;
    if (item.quantity) return formatQty(item.quantity, locale, item.unit ?? undefined);
    const proposed = item.fields.quantity?.value;
    if (proposed) {
      return (
        <span className="text-muted">
          {proposed} {fr ? "(sans citation)" : "(no quote)"}
        </span>
      );
    }
    return <span className="text-muted">{item.source === "DOCUMENT" ? (fr ? "Non lue" : "Not read") : notPublished}</span>;
  };

  const values = (list: string[]) =>
    list.length === 0 ? (
      <span className="text-muted">—</span>
    ) : (
      <span className="block">
        {list.map((value, i) => (
          <span key={`${i}-${value}`} className="block [overflow-wrap:anywhere]">
            {value}
          </span>
        ))}
      </span>
    );

  /** Confirmed requirements, then certificates still only proposed. */
  const documents = (item: TenderItem) =>
    values([
      ...item.required_certs,
      ...item.certificates
        .filter((c) => !item.required_certs.includes(c.value))
        .map((c) => `${c.value} ${fr ? "(proposé)" : "(proposed)"}`),
    ]);

  const columns: Column<TenderItem>[] = [
    {
      key: "item",
      header: fr ? "Article" : "Item",
      className: "sm:w-1/4",
      cell: (item) => (
        <span className="block min-w-0">
          <span className="block font-mono text-xs text-muted">{item.item_code}</span>
          <span className="line-clamp-3 [overflow-wrap:anywhere]">{item.description}</span>
          <span className="mt-1 block text-xs text-muted">
            <StatusBadge code={item.source} tone="neutral" />
          </span>
        </span>
      ),
    },
    { key: "qty", header: fr ? "Quantité" : "Quantity", cell: quantity },
    { key: "specs", header: fr ? "Spécifications" : "Specifications", cell: (i) => values(i.specifications.map((s) => s.value)) },
    { key: "docs", header: fr ? "Documents requis" : "Required documents", className: "min-w-[12rem]", cell: documents },
    {
      key: "hs",
      header: fr ? "Code SH" : "HS code",
      cell: (item) =>
        item.hs_code ? (
          <span className="inline-flex flex-col items-start gap-1">
            <span className="font-mono">{item.hs_code}</span>
            <StatusBadge code={item.match_status} data-testid="item-hs-status" />
            <ProvenanceLabel
              kind="hs"
              source={item.hs_source}
              status={hsProvenanceStatus(item.hs_source)}
              checkedOn={item.hs_source === "CONFIRMED" ? item.confirmed_at : null}
              data-testid="item-hs-provenance"
            />
          </span>
        ) : (
          <span className="text-muted">{fr ? "Aucune proposition" : "None proposed"}</span>
        ),
    },
    {
      key: "status",
      header: fr ? "Statut" : "Status",
      cell: (item) => <StatusBadge code={item.verification_status} data-testid="item-status" />,
    },
    {
      key: "actions",
      header: "Actions",
      cell: (item) => (
        <span className="inline-flex flex-wrap justify-end gap-2">
          <Button variant="ghost" size="sm" data-testid="item-evidence" onClick={() => setOpenId(item.id)} aria-label={`${fr ? "Sources" : "Evidence"} ${item.item_code}`}>
            <Quote className="h-4 w-4" aria-hidden="true" />
            {fr ? "Sources" : "Evidence"}
          </Button>
          {awaitsConfirmation(item) ? (
            <Button
              size="sm"
              data-testid="item-confirm"
              loading={busy === `confirm-${item.id}`}
              disabled={busy !== null}
              onClick={() => void confirm(item)}
              aria-label={`${fr ? "Confirmer" : "Confirm"} ${item.item_code}`}
            >
              <Check className="h-4 w-4" aria-hidden="true" />
              {fr ? "Confirmer" : "Confirm"}
            </Button>
          ) : null}
        </span>
      ),
    },
  ];

  const open = data?.items.find((i) => i.id === openId) ?? null;

  return (
    <Panel
      flush
      data-testid="items-panel"
      title={fr ? "Articles" : "Items"}
      description={
        fr
          ? "Une valeur ne devient une exigence qu'après confirmation par une personne."
          : "A value becomes a requirement only after a person confirms it."
      }
      actions={<StatusBadge code="AI" tone="info" label="AI SYSTEM — NOT A HUMAN" />}
    >
      {error ? (
        <p role="alert" data-testid="items-error" className="border-b border-border px-4 py-3 text-sm font-medium text-critical sm:px-6">
          {error}
        </p>
      ) : null}
      {!data ? (
        loadFailed ? (
          <EmptyState
            tone="error"
            title={fr ? "Impossible de charger les articles" : "Could not load the items"}
            action={<Button size="sm" onClick={() => void load()}>{fr ? "Réessayer" : "Retry"}</Button>}
          />
        ) : (
          <div className="p-4 sm:p-6">
            <Skeleton lines={3} className="h-8 w-full" />
          </div>
        )
      ) : (
        // DataTable stacks under sm and scrolls sideways above it, so the min width stops the column squeezing.
        <DataTable
          caption={fr ? "Articles du dossier" : "Tender items"}
          columns={columns}
          rows={data.items}
          rowKey={(item) => item.id}
          rowTestId={(item) => `item-row-${item.source}`}
          empty={<EmptyState title={fr ? "Aucun article" : "No items"} />}
        />
      )}

      <form onSubmit={upload} className="flex flex-col gap-3 border-t border-border px-4 py-4 sm:flex-row sm:items-end sm:px-6">
        <Field
          className="grow"
          label={fr ? "Ajouter un document du dossier" : "Add a tender document"}
          hint={
            fr
              ? `PDF, PDF numérisé, DOCX, TXT, PNG ou JPG, ${limitMb} Mo au plus.`
              : `PDF, scanned PDF, DOCX, TXT, PNG or JPG, up to ${limitMb} MB.`
          }
        >
          <Input
            key={formKey}
            type="file"
            accept=".pdf,.docx,.txt,.png,.jpg,.jpeg"
            data-testid="item-document-input"
            className="py-2"
            onChange={(e) => setFile(e.target.files?.[0] ?? null)}
          />
        </Field>
        <Button type="submit" data-testid="item-document-upload" loading={busy === "upload"} disabled={!file || busy !== null}>
          <Upload className="h-4 w-4" aria-hidden="true" />
          {fr ? "Téléverser et lire" : "Upload and read"}
        </Button>
        {busy === "upload" && progress !== null ? (
          <div className="sm:basis-full">
            <UploadProgress
              fraction={progress}
              label={fr ? "Envoi du fichier" : "Sending the file"}
            />
          </div>
        ) : null}
      </form>
      {notice ? (
        <p role="status" data-testid="items-notice" className="border-t border-border px-4 py-3 text-sm text-secondary sm:px-6">
          {notice}
        </p>
      ) : null}
      {data && data.documents.length > 0 ? (
        <ul className="border-t border-border px-4 py-3 text-xs text-muted sm:px-6">
          {data.documents.map((doc) => (
            <li key={doc.id} className="[overflow-wrap:anywhere]">
              <a
                href={`/api/bff/tenders/${encodeURIComponent(tenderId)}/documents/${encodeURIComponent(doc.id)}/file`}
                className="underline"
              >
                {doc.filename}
              </a>{" "}
              · SHA-256 <span className="font-mono">{doc.sha256.slice(0, 16)}…</span>
              {doc.text_source === "OCR" ? (
                <>
                  {" "}
                  <StatusBadge
                    code="OCR"
                    tone="caution"
                    label={fr ? "Lu par OCR, à vérifier sur l'original" : "Read by OCR, check against the original"}
                  />
                </>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}

      <Drawer
        open={open !== null}
        onClose={() => setOpenId(null)}
        title={open?.item_code ?? ""}
        description={fr ? "Sources et conformité de l'article" : "Evidence and compliance for this item"}
        data-testid="item-drawer"
      >
        {open ? (
          <ItemEvidence
            item={open}
            fr={fr}
            busy={busy}
            error={error}
            onPropose={() => void propose(open)}
            onConfirm={() => void confirm(open)}
          />
        ) : null}
      </Drawer>
    </Panel>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="py-4 first:pt-0">
      <h3 className="text-sm font-semibold text-foreground">{title}</h3>
      <div className="mt-2 space-y-3 text-sm text-secondary [overflow-wrap:anywhere]">{children}</div>
    </section>
  );
}

function Cited({ label, field, fr }: { label: string; field: CitedValue; fr: boolean }) {
  return (
    <div data-testid="item-citation">
      <p className="flex flex-wrap items-center gap-2">
        <span className="text-xs text-muted">{label}</span>
        <span className="font-medium text-foreground">{field.value}</span>
        <StatusBadge
          code={field.verification_status}
          label={field.verification_status === "VERIFIED" ? (fr ? "Citation trouvée" : "Quote found") : undefined}
        />
      </p>
      {field.citation ? (
        <figure className="mt-1 border-l-2 border-border-strong pl-3">
          <blockquote className="text-sm">“{field.citation.verbatim_quote}”</blockquote>
          <figcaption className="text-xs text-muted">
            {field.citation.clause_ref} · {fr ? "page" : "page"} {field.citation.page} · {fr ? "version" : "version"}{" "}
            <span className="font-mono">{field.citation.document_version_id.slice(0, 8)}</span>
          </figcaption>
        </figure>
      ) : (
        <p className="mt-1 text-xs text-muted">{fr ? "Aucune citation textuelle." : "No verbatim quote."}</p>
      )}
    </div>
  );
}

function ItemEvidence({
  item,
  fr,
  busy,
  error,
  onPropose,
  onConfirm,
}: {
  item: TenderItem;
  fr: boolean;
  busy: string | null;
  error: string | null;
  onPropose: () => void;
  onConfirm: () => void;
}) {
  const fields: Array<[string, CitedValue]> = [
    ...(item.fields.description ? [["Description", item.fields.description] as [string, CitedValue]] : []),
    ...(item.fields.quantity ? [[fr ? "Quantité" : "Quantity", item.fields.quantity] as [string, CitedValue]] : []),
    ...(item.fields.unit ? [[fr ? "Unité" : "Unit", item.fields.unit] as [string, CitedValue]] : []),
    ...item.specifications.map((f): [string, CitedValue] => [fr ? "Spécification" : "Specification", f]),
    ...item.certificates.map((f): [string, CitedValue] => [fr ? "Certificat" : "Certificate", f]),
  ];
  const { hs } = item;
  const bullets = (list: string[], empty: string) =>
    list.length === 0 ? (
      <p className="text-muted">{empty}</p>
    ) : (
      <ul className="list-disc pl-5">
        {list.map((line, i) => (
          <li key={`${i}-${line}`}>{line}</li>
        ))}
      </ul>
    );
  const gaps = item.compliance.flatMap((c) => c.certificate_gaps.map((gap) => `${c.legal_name}: ${gap}`));

  return (
    <div className="divide-y divide-border">
      <Section title={fr ? "Article" : "Item"}>
        <p className="text-foreground">{item.description}</p>
        {item.confirmed_at ? (
          <p className="text-xs text-muted">
            {fr ? "Confirmé par " : "Confirmed by "}
            {item.confirmed_by_name ?? "—"}
          </p>
        ) : null}
      </Section>

      <Section title={fr ? "Sources citées" : "Citations"}>
        {fields.length === 0 ? (
          <p className="text-muted">
            {item.source === "OFFICIAL_NOTICE"
              ? fr
                ? "Valeurs publiées dans les données officielles de l'avis."
                : "Values published in the official notice data."
              : fr
                ? "Aucun document n'a été cité pour cet article."
                : "No document has been cited for this item."}
          </p>
        ) : (
          fields.map(([label, field], i) => <Cited key={i} label={label} field={field} fr={fr} />)
        )}
      </Section>

      <Section title={fr ? "Proposition de code SH" : "HS code proposal"}>
        {hs ? (
          <>
            <p className="flex flex-wrap items-center gap-2">
              <span className="font-mono text-foreground">{hs.hs_code ?? (fr ? "Aucun code proposé" : "No code proposed")}</span>
              {hs.hs_code ? <StatusBadge code={item.match_status} /> : null}
              {hs.hs_code ? (
                <ProvenanceLabel kind="hs" source={item.hs_source} status={hsProvenanceStatus(item.hs_source)} />
              ) : null}
              <span className="text-xs text-muted">
                {fr ? "Confiance " : "Confidence "}
                {hs.confidence}
              </span>
            </p>
            <blockquote className="border-l-2 border-border-strong pl-3">“{hs.verbatim_quote}”</blockquote>
            <p className="text-xs text-muted">{hs.rationale}</p>
            <h4 className="text-xs font-semibold text-foreground">{fr ? "Pourquoi ce code" : "Why it matched"}</h4>
            {bullets(hs.matched_because, fr ? "Aucune expression citée." : "No phrase was cited.")}
          </>
        ) : item.hs_code ? (
          <p className="flex flex-wrap items-center gap-2">
            <span className="font-mono text-foreground">{item.hs_code}</span>
            <StatusBadge code={item.match_status} />
            <ProvenanceLabel kind="hs" source={item.hs_source} status={hsProvenanceStatus(item.hs_source)} />
          </p>
        ) : (
          <p className="text-muted">{fr ? "Pas encore de proposition." : "No proposal yet."}</p>
        )}
        <Button size="sm" data-testid="item-match" loading={busy === `match-${item.id}`} disabled={busy !== null} onClick={onPropose}>
          {fr ? "Proposer un code SH" : "Propose HS code"}
        </Button>
      </Section>

      <Section title={fr ? "Ce qui manque" : "What is missing"}>
        <div data-testid="item-missing" className="space-y-3">
          {hs && hs.missing_for_compliance.length > 0 ? (
            <div>
              <h4 className="text-xs font-semibold text-foreground">
                {fr ? "Non démontré par un produit proposé" : "Not yet shown by a candidate product"}
              </h4>
              {bullets(hs.missing_for_compliance, "")}
            </div>
          ) : null}
          {item.compliance.length === 0 ? (
            <p className="text-muted">{fr ? "Aucun fournisseur à comparer." : "No supplier to compare yet."}</p>
          ) : (
            <ul className="space-y-3">
              {item.compliance.map((c) => (
                <li key={c.supplier_id} data-testid="item-compliance">
                  <p className="flex flex-wrap items-center gap-2">
                    <span className="font-medium text-foreground">{c.legal_name}</span>
                    <StatusBadge code={c.status} />
                  </p>
                  {c.certificate_gaps.length > 0 ? bullets(c.certificate_gaps, "") : null}
                  {c.unevidenced_specifications.length > 0 ? (
                    <p className="text-xs text-muted">
                      {fr ? "À vérifier à la main : " : "Check by hand: "}
                      {c.unevidenced_specifications.join(" · ")}
                    </p>
                  ) : null}
                </li>
              ))}
            </ul>
          )}
          {item.compliance.length > 0 && gaps.length === 0 && item.required_certs.length === 0 ? (
            <p className="text-xs text-muted">{fr ? "Aucun certificat confirmé comme requis." : "No certificate is confirmed as required."}</p>
          ) : null}
        </div>
      </Section>

      {error ? (
        <p role="alert" className="py-3 text-sm font-medium text-critical">
          {error}
        </p>
      ) : null}
      {awaitsConfirmation(item) ? (
        <div className="py-4">
          <p className="mb-2 text-xs text-muted">
            {fr
              ? "Confirmer applique les certificats cités comme exigences. Ceux sans citation sont ignorés."
              : "Confirming makes the cited certificates requirements. Those without a quote are left out."}
          </p>
          <Button variant="primary" data-testid="item-drawer-confirm" loading={busy === `confirm-${item.id}`} disabled={busy !== null} onClick={onConfirm}>
            {fr ? "Confirmer l'article" : "Confirm item"}
          </Button>
        </div>
      ) : null}
    </div>
  );
}
