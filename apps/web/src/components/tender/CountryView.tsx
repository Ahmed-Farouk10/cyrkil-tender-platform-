"use client";

import { ChevronDown, ExternalLink } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import {
  Button,
  DataTable,
  EmptyState,
  Field,
  Input,
  PageHeader,
  Panel,
  Select,
  Skeleton,
  StatusBadge,
  type Column,
} from "@/components/ui";
import { formatReadableDate } from "@/lib/format";
import { getSourceStatus, listWorkspaceTenders, searchLivePortals, type SourceStatusItem } from "@/lib/bffClient";
import { useI18n } from "@/lib/i18n";
import {
  COUNTRY_CODES,
  REASONS,
  coverageLevel,
  sourcesForCountry,
  type CoverageLevel,
  type SourceKind,
  type TenderSource,
} from "@/lib/sourceRegistry";
import type { LivePortalNotice, LivePortalSearchResponse, Locale, TenderSummaryItem } from "@/lib/types";
import { portalName, relativeTime } from "./lifecycle";

type Text = Record<Locale, string>;

const LEVEL: Record<CoverageLevel, { label: Text; tone: "success" | "caution" | "neutral"; explain: Text }> = {
  NATIONAL: {
    label: { en: "National portal connected", fr: "Portail national connecté" },
    tone: "success",
    explain: {
      en: "The country's official government portal is read directly.",
      fr: "Le portail officiel de l'État est lu directement.",
    },
  },
  PARTIAL: {
    label: { en: "Partial", fr: "Partielle" },
    tone: "caution",
    explain: {
      en: "Only EU-wide or World Bank notices are read; the national portal is not connected.",
      fr: "Seuls les avis européens ou de la Banque mondiale sont lus ; le portail national n'est pas connecté.",
    },
  },
  NONE: {
    label: { en: "Not covered yet", fr: "Pas encore couvert" },
    tone: "neutral",
    explain: {
      en: "No connected source publishes tenders for this country.",
      fr: "Aucune source connectée ne publie d'appels d'offres pour ce pays.",
    },
  },
};

const KIND: Record<SourceKind, Text> = {
  international: { en: "International organisation", fr: "Organisation internationale" },
  development_bank: { en: "Development bank", fr: "Banque de développement" },
  regional: { en: "Regional journal", fr: "Journal régional" },
  national_portal: { en: "Government portal", fr: "Portail public" },
  state_company: { en: "National company", fr: "Entreprise nationale" },
  private: { en: "Private buyers", fr: "Acheteurs privés" },
};

function useCountryNames(locale: Locale) {
  return useMemo(() => {
    const names = new Intl.DisplayNames([locale], { type: "region" });
    return (code: string) => (code === "PS" ? "Palestine" : (names.of(code) ?? code));
  }, [locale]);
}

/** Palestine is labelled with its flag (inline SVG: Windows shows flag emoji as letters). */
function CountryName({ code, name }: { code: string; name: string }) {
  if (code !== "PS") return <>{name}</>;
  return (
    <span className="inline-flex items-center gap-2">
      <svg viewBox="0 0 6 3" className="h-3 w-6 shrink-0 rounded-[1px] ring-1 ring-border" aria-hidden="true">
        <rect width="6" height="1" fill="#000" />
        <rect y="1" width="6" height="1" fill="#fff" />
        <rect y="2" width="6" height="1" fill="#149954" />
        <path d="M0 0 L2 1.5 L0 3 Z" fill="#e4312b" />
      </svg>
      {name}
    </span>
  );
}

/** All countries with their coverage level; choosing one opens its page. */
function CountryPicker({ onSelect }: { onSelect: (code: string) => void }) {
  const { locale } = useI18n();
  const fr = locale === "fr";
  const name = useCountryNames(locale);
  const [filter, setFilter] = useState("");
  const rows = useMemo(() => {
    const needle = filter.trim().toLowerCase();
    return COUNTRY_CODES.map((code) => ({ code, name: name(code), level: coverageLevel(code) }))
      .filter((r) => !needle || r.name.toLowerCase().includes(needle) || r.code.toLowerCase() === needle)
      .sort((a, b) => a.name.localeCompare(b.name, locale));
  }, [filter, locale, name]);
  const columns: Column<(typeof rows)[number]>[] = [
    { key: "name", header: fr ? "Pays" : "Country", cell: (r) => <span className="font-medium text-foreground"><CountryName code={r.code} name={r.name} /></span> },
    {
      key: "level",
      header: fr ? "Couverture" : "Coverage",
      cell: (r) => <StatusBadge code={`COVERAGE_${r.level}`} label={LEVEL[r.level].label[locale]} tone={LEVEL[r.level].tone} />,
    },
    {
      key: "sources",
      header: fr ? "Sources connectées" : "Connected sources",
      cell: (r) =>
        sourcesForCountry(r.code)
          .filter((s) => s.portal)
          .map((s) => portalName(s.id))
          .join(", ") || "—",
    },
  ];
  return (
    <Panel flush title={fr ? "Tous les pays" : "All countries"}>
      <div className="border-b border-border px-4 pb-4 sm:px-6">
        <Field label={fr ? "Filtrer les pays" : "Filter countries"} id="country-filter">
          <Input value={filter} onChange={(e) => setFilter(e.target.value)} data-testid="country-filter" />
        </Field>
      </div>
      <DataTable
        caption={fr ? "Couverture par pays" : "Coverage by country"}
        columns={columns}
        rows={rows}
        rowKey={(r) => r.code}
        rowTestId={(r) => `country-row-${r.code}`}
        onRowClick={(r) => onSelect(r.code)}
        maxHeight="32rem"
      />
    </Panel>
  );
}

function SourceRow({ source, status, locale }: { source: TenderSource; status?: SourceStatusItem; locale: Locale }) {
  const fr = locale === "fr";
  const connected = Boolean(source.portal);
  const lastOk = status?.last_success_at;
  const failedSince = status?.last_error_at && (!lastOk || status.last_error_at > lastOk);
  return (
    <li className="flex flex-wrap items-start justify-between gap-3 px-4 py-3 sm:px-6" data-testid={`source-${source.id}`}>
      <div className="min-w-0">
        <p className="text-sm font-medium text-foreground">{source.name}</p>
        <p className="text-xs text-muted">
          {KIND[source.kind][locale]}
          {source.sector ? ` · ${source.sector[locale]}` : ""}
        </p>
        {!connected && source.reason ? <p className="mt-1 text-xs text-secondary">{REASONS[source.reason][locale]}</p> : null}
      </div>
      <div className="text-right">
        {connected ? (
          <StatusBadge
            code={failedSince ? "SOURCE_UNAVAILABLE" : "SOURCE_CONNECTED"}
            label={failedSince ? (fr ? "Indisponible au dernier essai" : "Unavailable at last try") : fr ? "Connectée" : "Connected"}
            tone={failedSince ? "caution" : "success"}
          />
        ) : (
          <StatusBadge code="SOURCE_NOT_CONNECTED" label={fr ? "Non connectée" : "Not connected"} tone="neutral" />
        )}
        {connected ? (
          <p className="mt-1 text-xs tabular-nums text-muted" data-testid={`source-updated-${source.id}`}>
            {lastOk
              ? `${fr ? "Mise à jour" : "Updated"} ${relativeTime(lastOk, locale)} · ${formatReadableDate(lastOk, { locale })}`
              : fr
                ? "Aucune lecture enregistrée"
                : "No fetch recorded yet"}
          </p>
        ) : null}
      </div>
    </li>
  );
}

export function CountryView({
  country,
  onSelectCountry,
  onOpenTender,
  onSearchCountry,
}: {
  country: string | null;
  onSelectCountry: (code: string | null) => void;
  onOpenTender: (tenderId: string) => void;
  onSearchCountry: (code: string) => void;
}) {
  const { locale } = useI18n();
  const fr = locale === "fr";
  const name = useCountryNames(locale);
  const [status, setStatus] = useState<SourceStatusItem[] | null>(null);
  const [imported, setImported] = useState<TenderSummaryItem[] | null>(null);
  const [live, setLive] = useState<LivePortalSearchResponse | null>(null);
  const [liveFailed, setLiveFailed] = useState(false);

  useEffect(() => {
    getSourceStatus()
      .then((r) => setStatus(r.items))
      .catch(() => setStatus([]));
  }, []);

  useEffect(() => {
    if (!country) return;
    let mounted = true;
    setImported(null);
    setLive(null);
    setLiveFailed(false);
    listWorkspaceTenders()
      .then((r) => mounted && setImported(r.items.filter((t) => t.buyer_country === country)))
      .catch(() => mounted && setImported([]));
    searchLivePortals("all", country, 10)
      .then((r) => mounted && setLive(r))
      .catch(() => mounted && setLiveFailed(true));
    return () => {
      mounted = false;
    };
  }, [country]);

  if (!country) {
    return (
      <div className="space-y-6">
        <PageHeader
          title={fr ? "Pays" : "Countries"}
          description={
            fr
              ? "Choisissez un pays pour voir ses sources officielles, leur fraîcheur et ses appels d'offres."
              : "Choose a country to see its official sources, how current they are, and its tenders."
          }
        />
        <CountryPicker onSelect={onSelectCountry} />
      </div>
    );
  }

  const level = coverageLevel(country);
  const sources = sourcesForCountry(country);
  const connected = sources.filter((s) => s.portal);
  const local = sources.filter((s) => !s.portal && s.countries !== "*");
  const multilateral = sources.filter((s) => !s.portal && s.countries === "*");
  const statusOf = (id: string) => status?.find((s) => s.source_id === id);
  const liveItems: LivePortalNotice[] = live?.items ?? [];

  const liveColumns: Column<LivePortalNotice>[] = [
    {
      key: "title",
      header: fr ? "Avis officiel" : "Official notice",
      cell: (n) => (
        <div className="min-w-0">
          <a
            href={n.official_url}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-start gap-1 font-medium text-foreground hover:text-accent-text"
          >
            <span>{n.title}</span>
            <ExternalLink className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          </a>
          <p className="text-xs text-muted">
            {n.buyer_name} · {portalName(n.portal)}
          </p>
        </div>
      ),
    },
    {
      key: "deadline",
      header: fr ? "Date limite" : "Deadline",
      cell: (n) => (n.deadline ? formatReadableDate(n.deadline, { locale, dateOnly: true }) : fr ? "Non publiée" : "Not published"),
    },
  ];

  return (
    <div className="space-y-6" data-testid="country-view">
      <PageHeader
        title={<CountryName code={country} name={name(country)} />}
        description={LEVEL[level].explain[locale]}
        meta={<StatusBadge code={`COVERAGE_${level}`} label={LEVEL[level].label[locale]} tone={LEVEL[level].tone} data-testid="country-coverage" />}
        actions={
          <>
            <Select
              className="sm:w-56!"
              aria-label={fr ? "Changer de pays" : "Change country"}
              value={country}
              onChange={(e) => onSelectCountry(e.target.value)}
              data-testid="country-select"
            >
              {COUNTRY_CODES.map((code) => ({ code, label: name(code) }))
                .sort((a, b) => a.label.localeCompare(b.label, locale))
                .map((c) => (
                  <option key={c.code} value={c.code}>
                    {c.label}
                  </option>
                ))}
            </Select>
            <Button variant="ghost" onClick={() => onSelectCountry(null)}>
              {fr ? "Tous les pays" : "All countries"}
            </Button>
          </>
        }
      />

      <Panel flush title={fr ? "Sources" : "Sources"} data-testid="country-sources">
        {status === null ? (
          <div className="px-4 pb-4 sm:px-6">
            <Skeleton lines={3} />
          </div>
        ) : (
          <>
            <ul className="divide-y divide-border border-t border-border">
              {[...connected, ...local].map((s) => (
                <SourceRow key={s.id} source={s} status={statusOf(s.id)} locale={locale} />
              ))}
            </ul>
            {/* The same multilateral gaps apply to every country, so they stay folded. */}
            <details className="group border-t border-border" data-testid="country-multilateral-missing">
              <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 px-4 py-3 text-sm text-secondary sm:px-6">
                {fr
                  ? `${multilateral.length} sources internationales non connectées`
                  : `${multilateral.length} international sources not connected`}
                <ChevronDown className="h-4 w-4 shrink-0 text-muted group-open:rotate-180" aria-hidden="true" />
              </summary>
              <ul className="divide-y divide-border border-t border-border">
                {multilateral.map((s) => (
                  <SourceRow key={s.id} source={s} status={statusOf(s.id)} locale={locale} />
                ))}
              </ul>
            </details>
          </>
        )}
      </Panel>

      <Panel
        flush
        title={fr ? "Appels d'offres ouverts aux sources officielles" : "Open tenders at the official sources"}
        actions={
          connected.length > 0 ? (
            <Button variant="secondary" onClick={() => onSearchCountry(country)}>
              {fr ? "Rechercher et importer" : "Search and import"}
            </Button>
          ) : undefined
        }
      >
        {connected.length === 0 ? (
          <EmptyState
            title={fr ? "Aucune source connectée" : "No connected source"}
            description={fr ? "Les sources ci-dessus ne sont pas encore connectées." : "None of the sources above is connected yet."}
          />
        ) : liveFailed ? (
          <EmptyState tone="error" title={fr ? "Sources injoignables" : "Sources unreachable"} description={fr ? "Réessayez dans un instant." : "Try again in a moment."} />
        ) : live === null ? (
          <div className="px-4 pb-4 sm:px-6">
            <Skeleton lines={4} />
          </div>
        ) : (
          <DataTable
            caption={fr ? "Avis officiels" : "Official notices"}
            columns={liveColumns}
            rows={liveItems}
            rowKey={(n) => n.id}
            empty={<EmptyState title={fr ? "Aucun avis ouvert trouvé" : "No open notice found"} />}
          />
        )}
      </Panel>

      <Panel flush title={fr ? "Dans votre liste" : "In your list"}>
        {imported === null ? (
          <div className="px-4 pb-4 sm:px-6">
            <Skeleton lines={2} />
          </div>
        ) : (
          <DataTable
            caption={fr ? "Appels d'offres importés" : "Imported tenders"}
            columns={[
              { key: "title", header: fr ? "Appel d'offres" : "Tender", cell: (t) => <span className="font-medium text-foreground">{t.title}</span> },
              { key: "buyer", header: fr ? "Acheteur" : "Buyer", cell: (t) => t.buyer_name },
            ]}
            rows={imported}
            rowKey={(t) => t.id}
            onRowClick={(t) => onOpenTender(t.id)}
            empty={<EmptyState title={fr ? "Aucun appel d'offres importé pour ce pays" : "No tender imported for this country"} />}
          />
        )}
      </Panel>
    </div>
  );
}
