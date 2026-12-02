"use client";

import { useCallback, useEffect, useState } from "react";
import {
  CheckCircle2,
  Link2,
  RefreshCw,
  ShieldCheck,
  ShieldX,
} from "lucide-react";
import {
  BffHttpError,
  getTenderAuditLog,
  verifyTenderAuditLog,
} from "@/lib/bffClient";
import { useI18n } from "@/lib/i18n";
import type { AuditLogItem, AuditVerifyResponse } from "@/lib/types";

interface EvidenceVaultPanelProps {
  tenderId: string;
  refreshKey: number;
}

export function EvidenceVaultPanel({
  tenderId,
  refreshKey,
}: EvidenceVaultPanelProps) {
  const { locale, t } = useI18n();
  const [events, setEvents] = useState<AuditLogItem[]>([]);
  const [verifyResult, setVerifyResult] = useState<AuditVerifyResponse | null>(
    null
  );
  const [loading, setLoading] = useState(true);
  const [verifying, setVerifying] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadAuditLog = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await getTenderAuditLog(tenderId);
      setEvents(res.events);
    } catch (err) {
      setError(err instanceof BffHttpError ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [tenderId]);

  useEffect(() => {
    void loadAuditLog();
  }, [loadAuditLog, refreshKey]);

  async function handleVerifyChain() {
    setVerifying(true);
    setError(null);
    try {
      const res = await verifyTenderAuditLog(tenderId);
      setVerifyResult(res);
    } catch (err) {
      setError(err instanceof BffHttpError ? err.message : String(err));
    } finally {
      setVerifying(false);
    }
  }

  return (
    <section
      className="glass-panel rounded-xl p-6"
      data-testid="evidence-vault-panel"
    >
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-border pb-4">
        <div className="flex items-center gap-2.5">
          <Link2 className="h-4 w-4 text-primary" />
          <div>
            <h2 className="text-base font-semibold tracking-tight text-foreground sm:text-lg">
              {locale === "fr"
                ? `Coffre de preuves — ${t("audit.title")}`
                : `Evidence Vault — ${t("audit.title")}`}
            </h2>
            <p className="font-mono text-xs text-muted">
              {locale === "fr"
                ? `Piste d'audit immuable chaînée par hachage SHA-256 (${events.length} événements)`
                : `SHA-256 hash-chained immutable audit trail (${events.length} events)`}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={() => void loadAuditLog()}
            disabled={loading}
            className="btn-secondary inline-flex items-center gap-1.5 px-3 py-1.5 text-xs"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
            {t("common.refresh")}
          </button>

          <button
            type="button"
            disabled={verifying}
            data-testid="verify-chain-btn"
            onClick={() => void handleVerifyChain()}
            className="btn-cta inline-flex items-center gap-1.5 px-4 py-1.5 text-xs"
          >
            <ShieldCheck className="h-4 w-4" />
            {locale === "fr"
              ? "Vérifier la chaîne cryptographique"
              : "Verify Cryptographic Chain"}
          </button>
        </div>
      </div>

      {verifyResult && (
        <div
          data-testid={
            verifyResult.valid ? "chain-verified-badge" : "chain-broken-badge"
          }
          className={`mt-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border p-4 text-xs ${
            verifyResult.valid
              ? "border-success/30 bg-success/10 text-success"
              : "border-critical/30 bg-critical/10 text-critical"
          }`}
        >
          <div className="flex items-center gap-2 font-semibold">
            {verifyResult.valid ? (
              <CheckCircle2 className="h-4 w-4 text-emerald-400" />
            ) : (
              <ShieldX className="h-4 w-4 text-rose-400" />
            )}
            <span>
              {verifyResult.valid ? t("audit.chainValid") : t("audit.chainInvalid")} (
              valid={verifyResult.valid ? "True" : "False"})
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-3 font-mono text-[11px]">
            <span>event_count: {verifyResult.event_count}</span>
            <span className="break-all">latest_hash: {verifyResult.latest_hash}</span>
          </div>
        </div>
      )}

      {error && (
        <div className="mt-4 rounded-xl border border-rose-500/40 bg-rose-500/10 p-3 text-xs text-rose-300">
          {t("common.error")}: {error}
        </div>
      )}

      {loading && events.length === 0 ? (
        <div className="py-8 text-center text-sm text-[var(--text-muted)]">
          {t("common.loading")}
        </div>
      ) : (
        <div className="mt-5 space-y-2.5">
          {events.map((ev) => (
            <article
              key={ev.id}
              className="rounded-xl border border-[var(--border-default)] bg-[var(--bg-surface)] p-3.5 text-xs"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="rounded bg-[var(--accent-primary)]/15 px-2 py-0.5 font-mono text-[11px] font-semibold text-[var(--accent-highlight)]">
                    {ev.action}
                  </span>
                  <span className="font-mono text-[11px] text-[var(--text-secondary)]">
                    {ev.entity_type} · {ev.entity_id}
                  </span>
                </div>
                <span className="font-mono text-[11px] text-[var(--text-muted)]">
                  {ev.created_at}
                </span>
              </div>
              <div className="mt-2 grid gap-1 font-mono text-[10px] text-[var(--text-muted)]">
                <div className="truncate">prev_hash: {ev.prev_hash}</div>
                <div className="truncate text-[var(--text-secondary)]">
                  record_hash: {ev.record_hash}
                </div>
              </div>
            </article>
          ))}
        </div>
      )}
    </section>
  );
}
