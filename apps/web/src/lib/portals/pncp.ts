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

/** Brazil PNCP (Portal Nacional de Contratações Públicas) official public search API (no key required). */
const API = "https://pncp.gov.br/api/search/";

export interface PncpItem {
  numero_controle_pncp?: string | null;
  title?: string | null;
  description?: string | null;
  informacao_complementar?: string | null;
  orgao_cnpj?: string | null;
  orgao_nome?: string | null;
  ano?: string | number | null;
  numero_sequencial?: string | number | null;
  item_url?: string | null;
  data_publicacao_pncp?: string | null;
  createdAt?: string | null;
  data_atualizacao_pncp?: string | null;
  data_fim_recebimento_propostas?: string | null;
  data_fim_vigencia?: string | null;
  situacao_id?: string | number | null;
  situacao_nome?: string | null;
  cancelado?: boolean | null;
  tem_resultado?: boolean | null;
  valor_total_homologado?: number | string | null;
  fornecedor_nome?: string | null;
}

const noticeUrl = (item: PncpItem): string => {
  if (item.orgao_cnpj && item.ano && item.numero_sequencial) {
    return `https://pncp.gov.br/app/editais/${item.orgao_cnpj}/${item.ano}/${item.numero_sequencial}`;
  }
  const m = item.item_url?.match(/^\/compras\/(\d{14})\/(\d{4})\/(\d+)$/);
  if (m) return `https://pncp.gov.br/app/editais/${m[1]}/${m[2]}/${m[3]}`;
  return "https://pncp.gov.br/app/editais";
};

export function pncpToNotice(item: PncpItem): LivePortalNotice | null {
  const ref = item.numero_controle_pncp?.trim();
  if (!ref) return null;
  const title = (item.description?.trim() || item.title?.trim() || ref).slice(0, 240);
  const description =
    [item.title?.trim(), item.description?.trim(), item.informacao_complementar?.trim()]
      .filter(Boolean)
      .join(" — ") || ref;
  return {
    id: `pncp-${ref}`,
    portal: "PNCP_BR",
    external_ref: ref,
    title,
    description,
    buyer_name: item.orgao_nome?.trim() || "Brazilian contracting authority",
    country: "BR",
    cpv_codes: [],
    published_on: isoDate(item.data_publicacao_pncp || item.createdAt || undefined),
    deadline: item.data_fim_recebimento_propostas?.trim() || item.data_fim_vigencia?.trim() || null,
    official_url: noticeUrl(item),
  };
}

export async function searchPncp(q: string, limit: number): Promise<PortalPage> {
  const params = new URLSearchParams({
    tipos_documento: "edital",
    ordenacao: "-data",
    pagina: "1",
    tam_pagina: String(limit),
    status: "recebendo_proposta",
  });
  if (q !== "all") params.set("q", q);
  const res = await portalFetch(`${API}?${params}`, { headers: { Accept: "application/json" } });
  if (!res.ok) throw new Error(`PNCP HTTP ${res.status}`);
  const data = (await res.json()) as { items?: PncpItem[]; total?: number };
  const items = (data.items ?? []).map(pncpToNotice).filter((n): n is LivePortalNotice => n !== null);
  return { total: data.total ?? items.length, items };
}

async function fetchPncpItem(ref: string): Promise<PncpItem | null> {
  const params = new URLSearchParams({
    q: ref,
    tipos_documento: "edital",
    pagina: "1",
    tam_pagina: "5",
  });
  const res = await portalFetch(`${API}?${params}`, { headers: { Accept: "application/json" } });
  if (!res.ok) throw new Error(`PNCP HTTP ${res.status}`);
  const data = (await res.json()) as { items?: PncpItem[] };
  return (data.items ?? []).find((i) => i.numero_controle_pncp?.trim() === ref) ?? null;
}

export async function fetchPncpNotice(ref: string): Promise<PortalPage> {
  const item = await fetchPncpItem(ref);
  const notice = item ? pncpToNotice(item) : null;
  return { total: notice ? 1 : 0, items: notice ? [notice] : [] };
}

export function pncpObservedKind(item: PncpItem): NoticeKind {
  const situacaoId = String(item.situacao_id ?? "");
  const situacao = item.situacao_nome ?? "";
  if (item.cancelado === true || situacaoId === "2" || situacaoId === "3" || /revogad|anulad|cancelad/i.test(situacao)) {
    return "CANCELLED";
  }
  if (item.tem_resultado === true || Number(item.valor_total_homologado ?? 0) > 0) {
    return "AWARDED";
  }
  if (situacaoId === "4" || /suspens/i.test(situacao)) {
    return "CORRIGENDUM";
  }
  return "INITIAL";
}

export async function lookupPncpUpdates(ref: string): Promise<ObservedNotice | null> {
  const item = await fetchPncpItem(ref);
  if (!item) return null;
  const kind = pncpObservedKind(item);
  const deadline = item.data_fim_recebimento_propostas?.trim() || item.data_fim_vigencia?.trim() || null;
  return observe(
    item,
    kind,
    ref,
    noticeUrl(item),
    deadline,
    kind === "AWARDED"
      ? {
          winner_name: item.fornecedor_nome?.trim() || null,
          amount: decimalString(item.valor_total_homologado),
          currency: "BRL",
          award_date: isoDate(item.data_atualizacao_pncp || undefined),
          notice_ref: ref,
        }
      : undefined
  );
}
