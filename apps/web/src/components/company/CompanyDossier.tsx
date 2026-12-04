"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { companyErrorText } from "@/components/company/companyErrors";
import { Button, EmptyState, Field, Input, ProvenanceBadge, Panel, Select, Skeleton, StatusBadge } from "@/components/ui";
import {
  addOrganisationFact,
  confirmOrganisationFact,
  getActiveActor,
  getOrganisationDossier,
  listEvidenceDocuments,
} from "@/lib/bffClient";
import { canConfirmFact, groupFactsByKind } from "@/lib/companies";
import { appHref } from "@/lib/navigation";
import { SanctionsScreening } from "@/components/sourcing/SanctionsScreening";
import { useI18n } from "@/lib/i18n";
import type {
  DerivedFact,
  EvidenceDocumentItem,
  FactKind,
  OrganisationDossier,
  OrganisationFact,
} from "@/lib/types";

/** Kinds a person can enter by hand. Documents come from uploads, so DOCUMENT is not offered here. */
const ENTERED_KINDS: FactKind[] = [
  "LEGAL_NAME",
  "LEI",
  "REGISTRY_NUMBER",
  "COUNTRY",
  "ADDRESS",
  "ENTITY_STATUS",
  "CERTIFICATE",
  "PAST_AWARD",
  "CAPACITY",
  "OTHER",
];

/** The labels for a CYRKIL-derived fact's details. Keys without a label here are not shown. */
const DETAIL_LABELS: Record<string, string> = {
  buyer: "company.detail.buyer",
  winner: "company.detail.winner",
  matched_name: "company.detail.matched",
  amount: "company.detail.amount",
  bidders: "company.detail.bidders",
  title: "company.detail.title",
  award_ref: "company.detail.awardRef",
  scope: "company.detail.scope",
  expires_on: "company.detail.expires",
  issuer: "company.detail.issuer",
  factory: "company.detail.factory",
  product: "company.detail.product",
  source: "company.detail.source",
};

/** Where a derived fact's tender lives in the workspace, when it has one. */
function tenderHref(fact: DerivedFact): string | null {
  const tenderId = fact.details.tender_id;
  return tenderId ? appHref("workspace", tenderId) : null;
}

export interface CompanyDossierProps {
  organisationId: string;
  /** Called after a change, so the list can refresh its names and the win rates can reload. */
  onChanged: () => void;
}

export function CompanyDossier({ organisationId, onChanged }: CompanyDossierProps) {
  const { t, locale } = useI18n();
  const [dossier, setDossier] = useState<OrganisationDossier | null>(null);
  const [failed, setFailed] = useState(false);
  const [reload, setReload] = useState(0);
  const [actorName, setActorName] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    setFailed(false);
    getOrganisationDossier(organisationId)
      .then((next) => {
        if (alive) setDossier(next);
      })
      .catch(() => {
        if (alive) setFailed(true);
      });
    return () => {
      alive = false;
    };
  }, [organisationId, reload]);

  useEffect(() => {
    let alive = true;
    getActiveActor()
      .then((actor) => {
        if (alive) setActorName(actor.name);
      })
      .catch(() => {
        if (alive) setActorName(null);
      });
    return () => {
      alive = false;
    };
  }, []);

  const apply = (next: OrganisationDossier) => {
    setDossier(next);
    setError(null);
    onChanged();
  };

  const confirm = async (fact: OrganisationFact) => {
    setError(null);
    try {
      apply(await confirmOrganisationFact(organisationId, fact.id, crypto.randomUUID()));
    } catch (err) {
      setError(companyErrorText(err, t));
    }
  };

  if (failed) {
    return (
      <EmptyState
        tone="error"
        title={t("company.loadFailed")}
        action={
          <Button variant="secondary" onClick={() => setReload((n) => n + 1)}>
            {t("company.retry")}
          </Button>
        }
      />
    );
  }
  if (!dossier) return <Skeleton lines={6} />;

  const groups = groupFactsByKind(dossier.facts);
  const documents = dossier.facts.filter((fact) => fact.document !== null);
  const heading = dossier.name ?? t(`company.kind.${dossier.kind}`);

  return (
    <div className="space-y-6" data-testid="company-dossier">
      <Panel
        title={heading}
        description={t(`company.kind.${dossier.kind}`)}
        data-testid="company-header"
      >
        <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-3">
          <div>
            <dt className="text-xs text-muted">{t("company.country")}</dt>
            <dd className="font-medium">{dossier.country ?? t("provenance.notRecorded")}</dd>
          </div>
          <div>
            <dt className="text-xs text-muted">{t("company.lei")}</dt>
            <dd className="break-all font-mono text-xs">{dossier.lei ?? t("provenance.notRecorded")}</dd>
          </div>
          <div>
            <dt className="text-xs text-muted">{t("company.linkedLabel")}</dt>
            <dd className="font-medium">{dossier.linked ? t("company.linkedYes") : t("company.linkedNo")}</dd>
          </div>
        </dl>
      </Panel>

      <Panel title={t("sanctions.title")}>
        <SanctionsScreening
          key={organisationId}
          subject="organisation"
          id={organisationId}
          name={heading}
          onChanged={() => { setReload((value) => value + 1); onChanged(); }}
        />
      </Panel>

      {error ? (
        <p role="alert" className="text-sm font-medium text-critical">
          {error}
        </p>
      ) : null}

      <Panel
        title={t("company.facts.title")}
        actions={
          <Button size="sm" variant="secondary" onClick={() => setAdding((open) => !open)} aria-expanded={adding}>
            {t("company.addFact.open")}
          </Button>
        }
        data-testid="company-facts"
      >
        {adding ? (
          <AddFactForm
            organisationId={organisationId}
            onSaved={(next) => {
              setAdding(false);
              apply(next);
            }}
            onCancel={() => setAdding(false)}
          />
        ) : null}
        {groups.length === 0 ? (
          <EmptyState title={t("company.facts.empty")} />
        ) : (
          <div className="space-y-6">
            {groups.map((group) => (
              <section key={group.kind} aria-labelledby={`fact-kind-${group.kind}`}>
                <h3 id={`fact-kind-${group.kind}`} className="mb-2 text-sm font-semibold text-foreground">
                  {t(`company.fact.${group.kind}`)}
                </h3>
                <ul className="divide-y divide-border">
                  {group.facts.map((fact) => (
                    <FactRow
                      key={fact.id}
                      fact={fact}
                      canConfirm={canConfirmFact(fact, actorName)}
                      onConfirm={() => void confirm(fact)}
                    />
                  ))}
                </ul>
              </section>
            ))}
          </div>
        )}
      </Panel>

      <Panel
        title={t("company.derived.title")}
        description={t("company.derived.hint")}
        data-testid="company-derived"
      >
        {dossier.derived.length === 0 ? (
          <EmptyState title={t("company.derived.empty")} />
        ) : (
          <ul className="divide-y divide-border">
            {dossier.derived.map((fact, index) => (
              <DerivedRow key={`${fact.kind}-${fact.source_ref ?? index}`} fact={fact} locale={locale} />
            ))}
          </ul>
        )}
      </Panel>

      <Panel title={t("company.documents.title")} data-testid="company-documents">
        {documents.length === 0 ? (
          <EmptyState title={t("company.documents.empty")} />
        ) : (
          <ul className="divide-y divide-border">
            {documents.map((fact) =>
              fact.document ? (
                <li key={fact.id} className="space-y-1 py-3">
                  <p className="break-words text-sm font-medium">
                    {fact.document.document_name} · {t("company.documents.version")} {fact.document.version_number}
                  </p>
                  <p className="break-words text-xs text-muted">
                    {fact.document.tender_title ?? t("provenance.notRecorded")} · {t("company.documents.sha")}{" "}
                    <span className="font-mono">{fact.document.sha256.slice(0, 12)}…</span>
                  </p>
                  <ProvenanceBadge source={t("company.source.UPLOAD")} checkedOn={fact.checked_on} status={fact.status} />
                </li>
              ) : null
            )}
          </ul>
        )}
      </Panel>
    </div>
  );
}

function FactRow({ fact, canConfirm, onConfirm }: { fact: OrganisationFact; canConfirm: boolean; onConfirm: () => void }) {
  const { t } = useI18n();
  const recorded =
    fact.source === "GLEIF"
      ? null
      : `${t("company.facts.enteredBy")} ${fact.recorded_by_name ?? t("provenance.notRecorded")}`;
  const confirmed = fact.confirmed_by_name
    ? `${t("company.facts.confirmedBy")} ${fact.confirmed_by_name}`
    : null;
  return (
    <li className="space-y-2 py-3" data-testid={`company-fact-${fact.id}`}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <p className="min-w-0 break-words text-sm font-medium text-foreground">{fact.value}</p>
        {canConfirm ? (
          <Button size="sm" variant="secondary" onClick={onConfirm} data-testid={`confirm-fact-${fact.id}`}>
            {t("company.confirm")}
          </Button>
        ) : null}
      </div>
      <ProvenanceBadge
        source={t(`company.source.${fact.source}`)}
        checkedOn={fact.checked_on}
        status={fact.status}
        href={fact.source_url}
      />
      {recorded || confirmed ? (
        <p className="text-xs text-muted">{[recorded, confirmed].filter(Boolean).join(" · ")}</p>
      ) : null}
    </li>
  );
}

function DerivedRow({ fact, locale }: { fact: DerivedFact; locale: "en" | "fr" }) {
  const { t } = useI18n();
  const value =
    fact.kind === "BID_OUTCOME"
      ? t(`company.outcome.${fact.value ?? ""}`)
      : fact.kind === "SANCTIONS_STATUS" && fact.value
        ? t(`sanctions.status.${fact.value}`)
        : fact.value;
  const details = Object.entries(fact.details).filter(
    ([key, value]) => value !== null && value !== undefined && DETAIL_LABELS[key] !== undefined && key !== "expiry_state"
  );
  const expiry = fact.details.expiry_state;
  const href = tenderHref(fact);
  return (
    <li className="space-y-2 py-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-xs font-medium text-muted">{t(`company.derived.${fact.kind}`)}</p>
          <p className="break-words text-sm font-medium text-foreground">{value ?? t("provenance.notRecorded")}</p>
        </div>
        {fact.match ? <StatusBadge code={fact.match} label={t(`company.match.${fact.match}`)} tone={fact.match === "EXACT" ? "neutral" : "caution"} /> : null}
      </div>
      {details.length > 0 || expiry ? (
        <dl className="grid gap-x-4 gap-y-1 text-xs text-secondary sm:grid-cols-2">
          {details.map(([key, detail]) => (
            <div key={key} className="flex min-w-0 gap-1">
              <dt className="text-muted">{t(DETAIL_LABELS[key])}:</dt>
              <dd className="min-w-0 break-words">{detail === "OFFICIAL_SANCTIONS_LISTS" ? t("sanctions.officialLists") : detail}</dd>
            </div>
          ))}
          {expiry ? (
            <div className="flex min-w-0 gap-1">
              <dt className="text-muted">{t("company.detail.expiry")}:</dt>
              <dd>{t(`company.expiry.${expiry}`)}</dd>
            </div>
          ) : null}
        </dl>
      ) : null}
      <ProvenanceBadge
        source={t("company.source.CYRKIL")}
        checkedOn={fact.checked_on}
        status={fact.status}
        href={href}
      />
    </li>
  );
}

function AddFactForm({
  organisationId,
  onSaved,
  onCancel,
}: {
  organisationId: string;
  onSaved: (dossier: OrganisationDossier) => void;
  onCancel: () => void;
}) {
  const { t } = useI18n();
  // One key per attempt: a retry after a failed save replays the same answer instead of adding the fact twice.
  const idempotency = useRef<string | null>(null);
  const [kind, setKind] = useState<FactKind>("LEGAL_NAME");
  const [value, setValue] = useState("");
  const [origin, setOrigin] = useState<"ENTERED" | "UPLOAD">("ENTERED");
  const [documents, setDocuments] = useState<EvidenceDocumentItem[] | null>(null);
  const [documentId, setDocumentId] = useState("");
  const [url, setUrl] = useState("");
  const [checkedOn, setCheckedOn] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (origin !== "UPLOAD" || documents !== null) return;
    let alive = true;
    listEvidenceDocuments()
      .then((res) => {
        if (alive) setDocuments(res.items);
      })
      .catch(() => {
        if (alive) setDocuments([]);
      });
    return () => {
      alive = false;
    };
  }, [origin, documents]);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (url && !url.startsWith("https://")) {
      setError(t("company.addFact.urlInvalid"));
      return;
    }
    if (origin === "UPLOAD" && !documentId) {
      setError(t("company.addFact.noDocuments"));
      return;
    }
    const key = (idempotency.current ??= crypto.randomUUID());
    setBusy(true);
    setError(null);
    try {
      const next = await addOrganisationFact(
        organisationId,
        {
          kind,
          value: value.trim(),
          source: origin,
          document_version_id: origin === "UPLOAD" ? documentId : null,
          source_url: url.trim() || null,
          checked_on: checkedOn || null,
        },
        key
      );
      onSaved(next);
    } catch (err) {
      setError(companyErrorText(err, t));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={(event) => void submit(event)} className="mb-6 space-y-4 rounded-md border border-border p-4" data-testid="add-fact-form">
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={t("company.addFact.kind")}>
          <Select value={kind} onChange={(event) => setKind(event.target.value as FactKind)} data-testid="add-fact-kind">
            {ENTERED_KINDS.map((option) => (
              <option key={option} value={option}>
                {t(`company.fact.${option}`)}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={t("company.addFact.value")}>
          <Input value={value} maxLength={1000} required onChange={(event) => setValue(event.target.value)} data-testid="add-fact-value" />
        </Field>
        <Field label={t("company.addFact.origin")}>
          <Select value={origin} onChange={(event) => setOrigin(event.target.value as "ENTERED" | "UPLOAD")} data-testid="add-fact-origin">
            <option value="ENTERED">{t("company.addFact.originEntered")}</option>
            <option value="UPLOAD">{t("company.addFact.originDocument")}</option>
          </Select>
        </Field>
        {origin === "UPLOAD" ? (
          <Field label={t("company.addFact.document")}>
            <Select value={documentId} onChange={(event) => setDocumentId(event.target.value)} data-testid="add-fact-document">
              <option value="">—</option>
              {(documents ?? []).map((doc) => (
                <option key={doc.id} value={doc.id}>
                  {doc.document_name} · v{doc.version_number}
                  {doc.tender_title ? ` · ${doc.tender_title}` : ""}
                </option>
              ))}
            </Select>
          </Field>
        ) : null}
        <Field label={t("company.addFact.url")}>
          <Input type="url" value={url} maxLength={500} onChange={(event) => setUrl(event.target.value)} />
        </Field>
        <Field label={t("company.addFact.checkedOn")}>
          <Input type="date" value={checkedOn} onChange={(event) => setCheckedOn(event.target.value)} />
        </Field>
      </div>
      {origin === "UPLOAD" && documents !== null && documents.length === 0 ? (
        <p className="text-xs text-muted">{t("company.addFact.noDocuments")}</p>
      ) : null}
      <p className="text-xs text-muted">{t("company.addFact.needsReview")}</p>
      {error ? (
        <p role="alert" className="text-sm font-medium text-critical">
          {error}
        </p>
      ) : null}
      <div className="flex justify-end gap-2">
        <Button variant="ghost" onClick={onCancel}>
          {t("company.cancel")}
        </Button>
        <Button type="submit" variant="primary" loading={busy} disabled={busy} data-testid="add-fact-submit">
          {t("company.addFact.submit")}
        </Button>
      </div>
    </form>
  );
}
