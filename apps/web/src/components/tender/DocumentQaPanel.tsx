"use client";

import { useEffect, useState } from "react";
import { AiDisclosureBadge } from "@/components/shell/AiDisclosureBadge";
import { Button, Drawer, EmptyState, Panel, Select, StatusBadge, Textarea } from "@/components/ui";
import {
  askTenderDocuments,
  BffHttpError,
  compareDocumentVersions,
  confirmTenderAnswer,
  listDocumentVersions,
} from "@/lib/bffClient";
import { aiWordingLabel, citationLabel, highlightSegments } from "@/lib/documentQa";
import { useI18n } from "@/lib/i18n";
import type {
  AskDocumentsResponse,
  AskSource,
  CompareDocumentVersionsResponse,
  DocumentVersionItem,
} from "@/lib/types";

/** The sentence the system gives when no passage supports an answer. Stated, not generated. */
const ABSTAIN_EN = "I don't know: this is not in the tender documents I have.";
const ABSTAIN_FR = "Je ne sais pas : ce n'est pas dans les documents de l'appel d'offres dont je dispose.";
/** Shown when the daily AI budget is spent: the documents are still searchable, the answer waits for tomorrow. */
const PAUSED_EN = "AI is paused until 00:00 UTC (daily limit). Your documents are still searchable.";
const PAUSED_FR = "L'IA est suspendue jusqu'à 00 h UTC (limite quotidienne). Vos documents restent consultables.";

type Mode = "ask" | "addendum";

function errorText(err: unknown, fr: boolean): string {
  if (err instanceof BffHttpError && err.status === 409) {
    return fr ? "Cette réponse est déjà confirmée." : "This answer is already confirmed.";
  }
  return fr ? "Une erreur est survenue. Réessayez." : "Something went wrong. Try again.";
}

/** Ask a question of the tender's documents, or list what an addendum changed. Answers come verified from core-api. */
export function DocumentQaPanel({ tenderId }: { tenderId: string }) {
  const { locale } = useI18n();
  const fr = locale === "fr";
  const [mode, setMode] = useState<Mode>("ask");

  // Ask mode
  const [question, setQuestion] = useState("");
  const [asking, setAsking] = useState(false);
  const [answer, setAnswer] = useState<AskDocumentsResponse | null>(null);
  const [answerError, setAnswerError] = useState<string | null>(null);
  const [confirmed, setConfirmed] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [cited, setCited] = useState<{ source: AskSource; quote: string } | null>(null);

  // Addendum mode
  const [versions, setVersions] = useState<DocumentVersionItem[] | null>(null);
  const [picked, setPicked] = useState("");
  const [diff, setDiff] = useState<CompareDocumentVersionsResponse | null>(null);
  const [diffBusy, setDiffBusy] = useState(false);
  const [diffError, setDiffError] = useState<string | null>(null);

  useEffect(() => {
    if (mode !== "addendum" || versions !== null) return;
    listDocumentVersions(tenderId)
      .then((list) => setVersions(list.versions))
      .catch(() => setDiffError(fr ? "Impossible de charger les versions." : "Could not load the versions."));
  }, [mode, tenderId, versions, fr]);

  async function ask() {
    setAsking(true);
    setAnswerError(null);
    setConfirmed(false);
    try {
      setAnswer(await askTenderDocuments(tenderId, question.trim(), crypto.randomUUID()));
    } catch (err) {
      setAnswer(null);
      setAnswerError(errorText(err, fr));
    } finally {
      setAsking(false);
    }
  }

  async function confirm() {
    if (!answer) return;
    setConfirming(true);
    setAnswerError(null);
    try {
      await confirmTenderAnswer(tenderId, answer.answer_id, crypto.randomUUID());
      setConfirmed(true);
    } catch (err) {
      setAnswerError(errorText(err, fr));
    } finally {
      setConfirming(false);
    }
  }

  async function chooseAddendum(versionId: string) {
    setPicked(versionId);
    setDiff(null);
    setDiffError(null);
    const to = versions?.find((v) => v.id === versionId);
    const from = to && versions?.find((v) => v.document_name === to.document_name && v.version_number === to.version_number - 1);
    if (!to || !from) {
      setDiffError(fr ? "Pas de version précédente à comparer." : "There is no earlier version to compare with.");
      return;
    }
    setDiffBusy(true);
    try {
      setDiff(await compareDocumentVersions(tenderId, from.id, to.id));
    } catch {
      setDiffError(fr ? "Comparaison impossible. Réessayez." : "Could not compare. Try again.");
    } finally {
      setDiffBusy(false);
    }
  }

  const sourceById = new Map((answer?.sources ?? []).map((s) => [s.chunk_id, s]));
  const addendumChoices = (versions ?? []).filter((v) => v.version_number > 1);
  const changes = diff?.lines.filter((line) => line.op !== "SAME") ?? [];

  return (
    <Panel
      data-testid="document-qa-panel"
      title={fr ? "Poser une question aux documents" : "Ask the documents"}
      description={
        fr
          ? "Chaque réponse cite un passage du document. Vérifiez la citation avant de vous y fier."
          : "Every answer cites a passage of the document. Check the quote before you rely on it."
      }
      actions={
        <div className="flex gap-2">
          <Button
            size="sm"
            variant={mode === "ask" ? "primary" : "secondary"}
            data-testid="qa-mode-ask"
            onClick={() => setMode("ask")}
          >
            Question
          </Button>
          <Button
            size="sm"
            variant={mode === "addendum" ? "primary" : "secondary"}
            data-testid="qa-mode-addendum"
            onClick={() => setMode("addendum")}
          >
            {fr ? "Changements d'addendum" : "Addendum changes"}
          </Button>
        </div>
      }
    >
      {mode === "ask" ? (
        <div className="space-y-4">
          <div className="space-y-2">
            <Textarea
              aria-label={fr ? "Votre question" : "Your question"}
              data-testid="qa-question"
              rows={2}
              maxLength={500}
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              placeholder={fr ? "Ex. Quel est le délai de livraison ?" : "e.g. What is the delivery deadline?"}
            />
            <Button
              variant="primary"
              data-testid="qa-submit"
              loading={asking}
              disabled={question.trim().length < 2}
              onClick={() => void ask()}
            >
              {fr ? "Demander" : "Ask"}
            </Button>
          </div>

          {answerError ? (
            <EmptyState tone="error" title={answerError} />
          ) : null}

          {answer?.status === "ABSTAINED" ? (
            <div data-testid="qa-abstained">
              <EmptyState
                title={fr ? ABSTAIN_FR : ABSTAIN_EN}
                description={fr ? `Recherché : ${answer.searched}` : `Searched: ${answer.searched}`}
              />
            </div>
          ) : null}

          {answer?.status === "PAUSED" ? (
            <div data-testid="qa-paused">
              <EmptyState
                title={fr ? PAUSED_FR : PAUSED_EN}
                description={fr ? `Recherché : ${answer.searched}` : `Searched: ${answer.searched}`}
              />
            </div>
          ) : null}

          {answer && answer.status !== "ABSTAINED" && answer.status !== "PAUSED" ? (
            <div data-testid="qa-answer" className="space-y-4">
              <div className="flex flex-wrap items-center gap-2 text-sm">
                <AiDisclosureBadge verificationStatus={answer.status} compact />
                {confirmed ? (
                  <StatusBadge code="CONFIRMED" label={fr ? "Confirmée" : "Confirmed"} data-testid="qa-confirmed" />
                ) : (
                  <StatusBadge code="NEEDS_REVIEW" data-testid="qa-needs-review" />
                )}
                <span className="text-muted" data-testid="qa-counts">
                  {fr
                    ? `${answer.verified_count} vérifiée(s) · ${answer.dropped_count} écartée(s)`
                    : `${answer.verified_count} verified · ${answer.dropped_count} dropped`}
                </span>
              </div>

              {answer.embedding_status === "FTS_ONLY" ? (
                <p className="text-sm text-muted" data-testid="qa-fts-only">
                  {fr
                    ? "La recherche sémantique était indisponible : les passages ont été trouvés par mots-clés."
                    : "Semantic search was unavailable: passages were matched by words only."}
                </p>
              ) : null}

              {answer.claims.map((claim, i) => (
                <div key={i} className="space-y-2" data-testid="qa-claim">
                  <p>{claim.text}</p>
                  <p className="text-xs text-muted">{aiWordingLabel(fr)}</p>
                  {claim.citations.map((citation) => {
                    const source = sourceById.get(citation.chunk_id);
                    if (!source) return null;
                    return (
                      <div key={citation.chunk_id} className="flex flex-wrap items-start gap-2">
                        <Button
                          variant="secondary"
                          size="sm"
                          data-testid="qa-citation"
                          onClick={() => setCited({ source, quote: citation.quote })}
                        >
                          {`[${citationLabel(source.page, source.clause_ref)}]`}
                        </Button>
                        <blockquote className="text-sm italic text-muted">{`"${citation.quote}"`}</blockquote>
                      </div>
                    );
                  })}
                </div>
              ))}

              {answer.unanswered.length > 0 ? (
                <div>
                  <p className="text-sm font-medium">{fr ? "Non trouvé dans les documents" : "Not found in the documents"}</p>
                  <ul className="list-disc pl-5 text-sm" data-testid="qa-unanswered">
                    {answer.unanswered.map((item) => (
                      <li key={item}>{item}</li>
                    ))}
                  </ul>
                </div>
              ) : null}

              {!confirmed ? (
                <Button variant="primary" data-testid="qa-confirm" loading={confirming} onClick={() => void confirm()}>
                  {fr ? "Confirmer la réponse" : "Confirm answer"}
                </Button>
              ) : null}
            </div>
          ) : null}
        </div>
      ) : (
        <div className="space-y-4" data-testid="qa-addendum">
          {versions === null && !diffError ? (
            <p className="text-sm text-muted">{fr ? "Chargement…" : "Loading…"}</p>
          ) : versions !== null && addendumChoices.length === 0 ? (
            <EmptyState
              title={fr ? "Aucun addendum" : "No addendum yet"}
              description={fr ? "Un addendum apparaît ici lorsqu'une nouvelle version d'un document est téléversée." : "An addendum appears here once a new version of a document is uploaded."}
            />
          ) : (
            <Select
              data-testid="qa-addendum-pick"
              value={picked}
              onChange={(e) => void chooseAddendum(e.target.value)}
            >
              <option value="">{fr ? "Choisir une version…" : "Choose a version…"}</option>
              {addendumChoices.map((v) => (
                <option key={v.id} value={v.id}>{`${v.document_name} v${v.version_number}`}</option>
              ))}
            </Select>
          )}

          {diffError ? <EmptyState tone="error" title={diffError} /> : null}

          {diffBusy ? <p className="text-sm text-muted">{fr ? "Comparaison…" : "Comparing…"}</p> : null}

          {diff ? (
            <div data-testid="qa-diff" className="space-y-2">
              <h3 className="text-sm font-medium">
                {fr
                  ? `Ce qui a changé dans l'addendum ${diff.to_version.version_number}`
                  : `What changed in addendum ${diff.to_version.version_number}`}
              </h3>
              <p className="text-xs text-muted">{`v${diff.from_version.version_number} → v${diff.to_version.version_number}`}</p>
              {changes.length === 0 ? (
                <p className="text-sm text-muted">{fr ? "Aucun texte modifié." : "No text changed."}</p>
              ) : (
                <ul className="space-y-1 text-sm" data-testid="qa-diff-lines">
                  {changes.map((line, i) => (
                    <li key={i} className={line.op === "ADDED" ? "text-success" : "text-critical line-through"}>
                      {`${line.op === "ADDED" ? "+" : "−"} ${line.text}`}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          ) : null}
        </div>
      )}

      <Drawer
        open={cited !== null}
        onClose={() => setCited(null)}
        title={cited ? `${cited.source.document_name} · ${citationLabel(cited.source.page, cited.source.clause_ref)}` : ""}
        data-testid="qa-source-drawer"
      >
        {cited ? (
          <p className="whitespace-pre-wrap text-sm leading-relaxed">
            {highlightSegments(cited.source.text, cited.quote).map((segment, i) =>
              segment.marked ? (
                <mark key={i} data-testid="qa-quote-mark" className="bg-caution/20">
                  {segment.text}
                </mark>
              ) : (
                <span key={i}>{segment.text}</span>
              )
            )}
          </p>
        ) : null}
      </Drawer>
    </Panel>
  );
}
