import {
  decimalString,
  isoDate,
  observe,
  portalFetch,
  type LivePortalNotice,
  type NoticeKind,
  type ObservedNotice,
  type PortalPage,
} from "../livePortals";

/** Colombia SECOP II processes, official open data on datos.gov.co (Socrata SODA API; no key). */
const DATASET = "https://www.datos.gov.co/resource/p6dx-8zbt.json";

export interface SecopRow {
  id_del_proceso?: string;
  nombre_del_procedimiento?: string;
  descripci_n_del_procedimiento?: string;
  entidad?: string;
  fecha_de_publicacion_del?: string;
  estado_del_procedimiento?: string;
  estado_resumen?: string;
  estado_de_apertura_del_proceso?: string;
  adjudicado?: string;
  nombre_del_proveedor?: string;
  valor_total_adjudicacion?: string;
  fecha_adjudicacion?: string;
  urlproceso?: { url?: string };
}

const rowUrl = (row: SecopRow) =>
  row.urlproceso?.url || "https://community.secop.gov.co/Public/Tendering/ContractNoticeManagement/Index";

export function secopToNotice(row: SecopRow): LivePortalNotice | null {
  const ref = row.id_del_proceso?.trim();
  if (!ref || !row.nombre_del_procedimiento) return null;
  return {
    id: `secop-${ref}`,
    portal: "SECOP_CO",
    external_ref: ref,
    title: row.nombre_del_procedimiento.trim(),
    description: (row.descripci_n_del_procedimiento ?? row.nombre_del_procedimiento).trim(),
    buyer_name: row.entidad?.trim() || "Entidad estatal (Colombia)",
    country: "CO",
    // The dataset carries UNSPSC-style category codes, not CPV.
    cpv_codes: [],
    published_on: isoDate(row.fecha_de_publicacion_del),
    // This dataset publishes no bid deadline; it stays unknown rather than guessed.
    deadline: null,
    official_url: rowUrl(row),
  };
}

async function query(params: Record<string, string>): Promise<SecopRow[]> {
  const res = await portalFetch(`${DATASET}?${new URLSearchParams(params)}`, {
    headers: { Accept: "application/json" },
  });
  if (!res.ok) throw new Error(`SECOP HTTP ${res.status}`);
  return (await res.json()) as SecopRow[];
}

export async function searchSecop(q: string, limit: number): Promise<PortalPage> {
  const rows = await query({
    ...(q !== "all" && { $q: q }),
    $where: "estado_de_apertura_del_proceso='Abierto'",
    $order: "fecha_de_publicacion_del DESC",
    $limit: String(limit),
  });
  const items = rows.map(secopToNotice).filter((n): n is LivePortalNotice => n !== null);
  return { total: items.length, items };
}

export async function fetchSecopNotice(ref: string): Promise<PortalPage> {
  const items = (await query({ id_del_proceso: ref, $limit: "1" }))
    .map(secopToNotice)
    .filter((n): n is LivePortalNotice => n !== null);
  return { total: items.length, items };
}

export function secopObservedKind(row: SecopRow): NoticeKind {
  const state = `${row.estado_del_procedimiento ?? ""} ${row.estado_resumen ?? ""}`.toLowerCase();
  if (/cancelad|desiert|revocad/.test(state)) return "CANCELLED";
  if (row.adjudicado === "Si") return "AWARDED";
  if (row.estado_de_apertura_del_proceso === "Cerrado") return "ARCHIVED";
  return "INITIAL";
}

export async function lookupSecopUpdates(ref: string): Promise<ObservedNotice | null> {
  const [row] = await query({ id_del_proceso: ref, $limit: "1" });
  if (!row) return null;
  const kind = secopObservedKind(row);
  return observe(
    row,
    kind,
    ref,
    rowUrl(row),
    null,
    kind === "AWARDED"
      ? {
          winner_name: row.nombre_del_proveedor?.trim() || null,
          amount: decimalString(row.valor_total_adjudicacion),
          currency: "COP",
          award_date: isoDate(row.fecha_adjudicacion),
          notice_ref: ref,
        }
      : undefined
  );
}
