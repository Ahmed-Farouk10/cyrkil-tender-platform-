"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { ExternalTextLink } from "@/components/tender/NoticeFacts";
import { Button, Dialog, EmptyState, Field, Input, Panel, Select, Skeleton, StatusBadge, Textarea } from "@/components/ui";
import {
  assignSectionReviewer,
  BffHttpError,
  compareDocumentVersions,
  listBidSections,
  listDocumentVersions,
  listTenantUsers,
  makeDocumentVersionCurrent,
} from "@/lib/bffClient";
import { uploadVersionFile } from "@/lib/storageUpload";
import { UploadProgress } from "@/components/tender/UploadProgress";
import { useUploadLimitMb } from "@/components/tender/useUploadLimit";
import { formatReadableDate } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import { codeLabel } from "@/lib/labels";
import type {
  BidSectionItem,
  CompareDocumentVersionsResponse,
  DocumentVersionItem,
  TenantUserSummary,
} from "@/lib/types";

/** Short digest for the table; the full value is in the cell's title. */
const shortHash = (sha: string) => sha.slice(0, 12);
const UPLOAD_ACCEPT = ".pdf,.docx,.txt,.png,.jpg,.jpeg";

function errorText(err: unknown, fr: boolean): string {
  if (err instanceof BffHttpError && err.status === 403) {
    return fr ? "Action non autorisée pour votre compte." : "Your account cannot do this.";
  }
  return fr ? "Enregistrement impossible. Réessayez." : "Could not save. Try again.";
}

/** Upload limits the user can act on, in words; any other error keeps the API's message. */
function uploadLimitText(err: unknown, fr: boolean): string | null {
  const code = err instanceof BffHttpError ? (err.detail as { code?: string } | null)?.code : undefined;
  if (code === "DOCUMENT_TOO_MANY_PAGES") {
    return fr ? "Plus de 20 pages sans texte : découpez le document." : "More than 20 pages have no text: split the document.";
  }
  if (code === "OCR_UNAVAILABLE") {
    return fr ? "La lecture automatique n'est pas disponible. Réessayez plus tard." : "Automatic reading is not available. Try again later.";
  }
  if (code === "OCR_TIMEOUT") {
    return fr ? "La lecture a dépassé 60 secondes. Essayez un fichier plus court." : "Reading took longer than 60 seconds. Try a shorter file.";
  }
  if (code === "DOCUMENT_TOO_LARGE") {
    return fr ? "Le fichier est trop volumineux pour ce serveur." : "The file is too large for this server.";
  }
  return null;
}

/** The message the API gave, when it gave one in words; otherwise the fallback. */
function apiMessage(err: unknown, fallback: string): string {
  if (err instanceof BffHttpError) {
    if (typeof err.detail === "string") return err.detail;
    const message = (err.detail as { message?: unknown } | null)?.message;
    if (typeof message === "string") return message;
  }
  return fallback;
}

/** Version history per document, with a deterministic diff, make-current and section reviewers. */
export function DocumentHistoryPanel({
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
  const [versions, setVersions] = useState<DocumentVersionItem[] | null>(null);
  const [sections, setSections] = useState<BidSectionItem[]>([]);
  const [users, setUsers] = useState<TenantUserSummary[]>([]);
  const [loadFailed, setLoadFailed] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [pair, setPair] = useState<{ from: string; to: string }>({ from: "", to: "" });
  const [diff, setDiff] = useState<CompareDocumentVersionsResponse | null>(null);
  const [confirmCurrent, setConfirmCurrent] = useState<DocumentVersionItem | null>(null);
  const [reapproval, setReapproval] = useState<string[] | null>(null);
  const [reviewerDraft, setReviewerDraft] = useState<Record<string, string>>({});
  // The document an upload adds a version to, named by its latest version.
  const [uploadFor, setUploadFor] = useState<DocumentVersionItem | null>(null);
  const [upload, setUpload] = useState<{ file: File | null; note: string }>({ file: null, note: "" });
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [uploadProgress, setUploadProgress] = useState<number | null>(null);
  const limitMb = useUploadLimitMb(tenderId);

  const load = useCallback(async () => {
    try {
      const [versionList, sectionList, userList] = await Promise.all([
        listDocumentVersions(tenderId),
        listBidSections(tenderId),
        listTenantUsers().catch(() => ({ total: 0, users: [] as TenantUserSummary[] })),
      ]);
      setVersions(versionList.versions);
      setSections(sectionList.sections);
      setUsers(userList.users);
      setLoadFailed(false);
    } catch {
      setLoadFailed(true);
    }
  }, [tenderId]);

  useEffect(() => {
    void load();
  }, [load, refreshKey]);

  // Documents grouped by name, newest version first.
  const byDocument = useMemo(() => {
    const groups = new Map<string, DocumentVersionItem[]>();
    for (const version of versions ?? []) {
      groups.set(version.document_name, [...(groups.get(version.document_name) ?? []), version]);
    }
    for (const list of groups.values()) list.sort((a, b) => b.version_number - a.version_number);
    return [...groups.entries()];
  }, [versions]);

  const compare = async () => {
    if (!pair.from || !pair.to || pair.from === pair.to) {
      setError(fr ? "Choisissez deux versions différentes." : "Choose two different versions.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      setDiff(await compareDocumentVersions(tenderId, pair.from, pair.to));
    } catch (err: unknown) {
      setDiff(null);
      setError(
        err instanceof BffHttpError && err.status === 422
          ? fr ? "Ces versions ne peuvent pas être comparées." : "These versions cannot be compared."
          : fr ? "Comparaison impossible." : "Could not compare."
      );
    } finally {
      setBusy(false);
    }
  };

  const submitUpload = async () => {
    if (!uploadFor) return;
    const note = upload.note.trim();
    if (!upload.file) {
      setUploadError(fr ? "Choisissez un fichier PDF, DOCX, TXT, PNG ou JPG." : "Choose a PDF, DOCX, TXT, PNG or JPG file.");
      return;
    }
    if (!note) {
      setUploadError(fr ? "Décrivez la modification." : "Describe the change.");
      return;
    }
    setBusy(true);
    setUploadError(null);
    try {
      await uploadVersionFile(tenderId, uploadFor.id, upload.file, note, setUploadProgress).finally(() =>
        setUploadProgress(null)
      );
      setUploadFor(null);
      setUpload({ file: null, note: "" });
      await load();
      onDataChanged();
    } catch (err: unknown) {
      setUploadError(uploadLimitText(err, fr) ?? apiMessage(err, errorText(err, fr)));
    } finally {
      setBusy(false);
    }
  };

  const makeCurrent = async () => {
    if (!confirmCurrent) return;
    setBusy(true);
    setError(null);
    try {
      const result = await makeDocumentVersionCurrent(tenderId, confirmCurrent.id, crypto.randomUUID());
      setReapproval(result.reapproval_required_sections);
      setConfirmCurrent(null);
      await load();
      onDataChanged();
    } catch (err: unknown) {
      setError(errorText(err, fr));
    } finally {
      setBusy(false);
    }
  };

  const assign = async (sectionKey: string) => {
    const reviewerId = reviewerDraft[sectionKey];
    if (!reviewerId) return;
    setBusy(true);
    setError(null);
    try {
      await assignSectionReviewer(tenderId, sectionKey, reviewerId, crypto.randomUUID());
      await load();
      onDataChanged();
    } catch (err: unknown) {
      setError(errorText(err, fr));
    } finally {
      setBusy(false);
    }
  };

  const reapprovalSections = sections.filter((section) => section.status === "NEEDS_REAPPROVAL");

  return (
    <Panel
      data-testid="document-history-panel"
      title={fr ? "Historique des documents" : "Document history"}
      description={
        fr
          ? "Chaque version est conservée. Une version courante ne remplace jamais l'ancienne."
          : "Every version is kept. Making one current never deletes the previous one."
      }
    >
      {loadFailed && versions === null ? (
        <EmptyState tone="error" title={fr ? "Impossible de charger l'historique" : "Could not load the history"} action={<Button onClick={() => void load()}>{fr ? "Réessayer" : "Retry"}</Button>} />
      ) : versions === null ? (
        <Skeleton lines={4} />
      ) : versions.length === 0 ? (
        <EmptyState
          title={fr ? "Aucune version de document" : "No document versions yet"}
          description={fr ? "Les versions apparaissent ici une fois un document d'appel d'offres lu ou téléversé." : "Versions appear here once a tender document is read or uploaded."}
        />
      ) : (
        <div className="space-y-6">
          {reapproval && reapproval.length > 0 ? (
            <p role="status" data-testid="reapproval-notice" className="text-sm text-caution">
              {fr
                ? `Sections renvoyées pour validation : ${reapproval.map((key) => codeLabel(key, locale)).join(", ")}.`
                : `Sections sent back for approval: ${reapproval.map((key) => codeLabel(key, locale)).join(", ")}.`}
            </p>
          ) : null}

          {byDocument.map(([name, list]) => (
            <section key={name} className="space-y-2" aria-label={name} data-testid="document-group">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-semibold [overflow-wrap:anywhere]">{name}</h3>
                <Button
                  variant="secondary"
                  size="sm"
                  data-testid={`upload-version-${list[0].id}`}
                  onClick={() => {
                    setUploadFor(list[0]);
                    setUploadError(null);
                  }}
                >
                  {fr ? "Téléverser une nouvelle version" : "Upload new version"}
                </Button>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <caption className="sr-only">{fr ? `Versions de ${name}` : `Versions of ${name}`}</caption>
                  <thead className="text-left text-xs text-muted">
                    <tr>
                      <th scope="col" className="py-2 pr-3 font-medium">{fr ? "Version" : "Version"}</th>
                      <th scope="col" className="py-2 pr-3 font-medium">{fr ? "Date" : "Date"}</th>
                      <th scope="col" className="py-2 pr-3 font-medium">{fr ? "Source" : "Source"}</th>
                      <th scope="col" className="py-2 pr-3 font-medium">{fr ? "Modification" : "Change note"}</th>
                      <th scope="col" className="py-2 pr-3 font-medium">SHA-256</th>
                      <th scope="col" className="py-2 font-medium"><span className="sr-only">{fr ? "Actions" : "Actions"}</span></th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {list.map((version) => (
                      <tr key={version.id} data-testid="document-version-row">
                        <td className="py-2 pr-3 tabular-nums">
                          <span className="block">{`v${version.version_number}`}</span>
                          {version.is_current ? <StatusBadge code="CURRENT" tone="info" label={fr ? "Courante" : "Current"} /> : null}
                        </td>
                        <td className="py-2 pr-3 text-xs tabular-nums">{formatReadableDate(version.recorded_at, { locale })}</td>
                        <td className="py-2 pr-3 text-xs [overflow-wrap:anywhere]">
                          {version.source === "UPLOAD" ? codeLabel("UPLOAD", locale) : version.source}
                          {version.text_source === "OCR" ? (
                            <StatusBadge
                              code="OCR"
                              tone="caution"
                              label={fr ? "Lu par OCR, à vérifier sur l'original" : "Read by OCR, check against the original"}
                            />
                          ) : null}
                          {version.file_document_id ? (
                            <span className="block">
                              <ExternalTextLink href={`/api/bff/tenders/${encodeURIComponent(tenderId)}/documents/${encodeURIComponent(version.file_document_id)}/file`}>
                                {fr ? "Fichier original" : "Original file"}
                              </ExternalTextLink>
                            </span>
                          ) : null}
                        </td>
                        <td className="py-2 pr-3 text-xs [overflow-wrap:anywhere]">{version.change_note}</td>
                        <td className="py-2 pr-3 font-mono text-xs" title={version.sha256}>{shortHash(version.sha256)}</td>
                        <td className="py-2 text-right">
                          {version.is_current ? null : (
                            <Button variant="ghost" size="sm" data-testid={`make-current-${version.id}`} onClick={() => setConfirmCurrent(version)}>
                              {fr ? "Rendre courante" : "Make current"}
                            </Button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          ))}

          <section aria-labelledby="compare-docs-heading" className="space-y-3">
            <h3 id="compare-docs-heading" className="text-sm font-semibold">{fr ? "Comparer deux versions" : "Compare two versions"}</h3>
            <div className="flex flex-wrap items-end gap-2">
              <Field label={fr ? "Version de départ" : "From"} className="min-w-0 grow basis-56">
                <Select data-testid="compare-from" value={pair.from} onChange={(e) => setPair({ ...pair, from: e.target.value })}>
                  <option value="">{fr ? "Choisir…" : "Choose…"}</option>
                  {versions.map((v) => (
                    <option key={v.id} value={v.id}>{`${v.document_name} v${v.version_number}`}</option>
                  ))}
                </Select>
              </Field>
              <Field label={fr ? "Version d'arrivée" : "To"} className="min-w-0 grow basis-56">
                <Select data-testid="compare-to" value={pair.to} onChange={(e) => setPair({ ...pair, to: e.target.value })}>
                  <option value="">{fr ? "Choisir…" : "Choose…"}</option>
                  {versions.map((v) => (
                    <option key={v.id} value={v.id}>{`${v.document_name} v${v.version_number}`}</option>
                  ))}
                </Select>
              </Field>
              <Button variant="secondary" data-testid="compare-run-docs" loading={busy} onClick={() => void compare()}>
                {fr ? "Comparer" : "Compare"}
              </Button>
            </div>
            {diff ? (
              <div data-testid="document-diff" className="space-y-2">
                <p className="text-xs text-muted">
                  {diff.content_changed
                    ? `+${diff.added} · -${diff.removed}`
                    : fr
                      ? "Contenu identique (même sha256)."
                      : "Same content (same sha256)."}
                </p>
                <pre className="max-h-96 overflow-auto rounded-md border border-border bg-surface-raised p-3 text-xs">
                  {diff.lines.map((line, index) => (
                    <div
                      key={index}
                      className={line.op === "ADDED" ? "text-success" : line.op === "REMOVED" ? "text-critical line-through" : "text-secondary"}
                    >
                      {line.op === "ADDED" ? "+ " : line.op === "REMOVED" ? "- " : "  "}
                      {line.text}
                    </div>
                  ))}
                </pre>
              </div>
            ) : null}
          </section>

          {reapprovalSections.length > 0 ? (
            <section aria-labelledby="reviewer-heading" className="space-y-3">
              <h3 id="reviewer-heading" className="text-sm font-semibold">{fr ? "Relecteur des sections" : "Section reviewer"}</h3>
              <ul className="divide-y divide-border rounded-md border border-border">
                {reapprovalSections.map((section) => (
                  <li key={section.id} className="flex flex-wrap items-end gap-2 px-3 py-2" data-testid="reapproval-section">
                    <div className="min-w-0 basis-56 grow">
                      <p className="text-sm">{codeLabel(section.section_key, locale)}</p>
                      <p className="text-xs text-muted">
                        {section.assigned_reviewer_name
                          ? `${fr ? "Relecteur actuel" : "Current reviewer"} : ${section.assigned_reviewer_name}`
                          : fr ? "Aucun relecteur" : "No reviewer"}
                      </p>
                    </div>
                    <Field label={fr ? "Relecteur" : "Reviewer"} className="min-w-0 basis-56 grow">
                      <Select
                        data-testid={`reviewer-select-${section.section_key}`}
                        value={reviewerDraft[section.section_key] ?? ""}
                        onChange={(e) => setReviewerDraft({ ...reviewerDraft, [section.section_key]: e.target.value })}
                      >
                        <option value="">{fr ? "Choisir…" : "Choose…"}</option>
                        {users.map((user) => (
                          <option key={user.id} value={user.id}>{user.full_name}</option>
                        ))}
                      </Select>
                    </Field>
                    <Button variant="secondary" size="sm" data-testid={`assign-reviewer-${section.section_key}`} disabled={!reviewerDraft[section.section_key]} loading={busy} onClick={() => void assign(section.section_key)}>
                      {fr ? "Assigner" : "Assign reviewer"}
                    </Button>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}

          {error ? <p role="alert" className="text-sm font-medium text-critical">{error}</p> : null}
        </div>
      )}

      <Dialog
        open={confirmCurrent !== null}
        onClose={() => setConfirmCurrent(null)}
        title={fr ? "Rendre cette version courante ?" : "Make this version current?"}
        description={
          confirmCurrent
            ? fr
              ? `${confirmCurrent.document_name} v${confirmCurrent.version_number}. Les sections approuvées liées à un fichier modifié seront renvoyées pour validation.`
              : `${confirmCurrent.document_name} v${confirmCurrent.version_number}. Approved sections that depend on a changed file go back for approval.`
            : undefined
        }
        data-testid="make-current-dialog"
        footer={
          <Button variant="primary" data-testid="make-current-confirm" loading={busy} onClick={() => void makeCurrent()}>
            {fr ? "Confirmer" : "Confirm"}
          </Button>
        }
      >
        <p className="text-sm text-secondary">
          {fr ? "La version précédente est conservée et reste consultable." : "The previous version is kept and stays viewable."}
        </p>
      </Dialog>

      <Dialog
        open={uploadFor !== null}
        onClose={() => setUploadFor(null)}
        title={fr ? "Téléverser une nouvelle version" : "Upload new version"}
        description={
          uploadFor
            ? fr
              ? `${uploadFor.document_name}. Le sha256 est calculé par le serveur ; la version n'est pas courante tant que vous ne la rendez pas courante.`
              : `${uploadFor.document_name}. The server computes the sha256; the version is not current until you make it current.`
            : undefined
        }
        data-testid="upload-version-dialog"
        footer={
          <Button variant="primary" data-testid="upload-version-submit" loading={busy} onClick={() => void submitUpload()}>
            {fr ? "Téléverser une nouvelle version" : "Upload new version"}
          </Button>
        }
      >
        <div className="space-y-4">
          <Field label={fr ? `Fichier (PDF, PDF numérisé, DOCX, TXT, PNG ou JPG, ${limitMb} Mo au plus)` : `File (PDF, scanned PDF, DOCX, TXT, PNG or JPG, up to ${limitMb} MB)`}>
            <Input
              data-testid="upload-version-file"
              type="file"
              accept={UPLOAD_ACCEPT}
              onChange={(e) => setUpload({ ...upload, file: e.target.files?.[0] ?? null })}
            />
          </Field>
          {busy && uploadProgress !== null ? (
            <UploadProgress fraction={uploadProgress} label={fr ? "Envoi du fichier" : "Sending the file"} />
          ) : null}
          <Field label={fr ? "Modification" : "Change note"} hint={fr ? "Ce qui change, en 500 caractères au plus." : "What changed, up to 500 characters."}>
            <Textarea
              data-testid="upload-version-note"
              rows={3}
              maxLength={500}
              value={upload.note}
              onChange={(e) => setUpload({ ...upload, note: e.target.value })}
            />
          </Field>
          {uploadError ? <p role="alert" className="text-sm font-medium text-critical">{uploadError}</p> : null}
        </div>
      </Dialog>
    </Panel>
  );
}
