"use client";

import type { ImportMarketsResponse } from "@/lib/comtrade";
import type {
  ProductSearchResponse,
  AddendumIngestRequest,
  AddendumIngestResponse,
  AuditLogListResponse,
  AuditVerifyResponse,
  BidExportResponse,
  BidReadinessResponse,
  BidSectionListResponse,
  CreateEnquiryRequest,
  CreateEnquiryResponse,
  DemoActor,
  LandedCostCalculateRequest,
  LandedCostCalculateResponse,
  LivePortalSearchResponse,
  AiExtractClausesRequest,
  AiExtractClausesResponse,
  AiHsMatchRequest,
  AiHsMatchResponse,
  AiTranslateRequest,
  AiTranslateResponse,
  AiWorkerHealthResponse,
  AskGroundedResponse,
  ImportLiveTenderResponse,
  LiveMarketAwardsResponse,
  AddSupplierRequest,
  AddSupplierResponse,
  CreateTenantUserRequest,
  PartnerScoreRequest,
  TenantUserListResponse,
  TenantUserSummary,
  TenderListResponse,
  PartnerScoreResponse,
  SupplierComparisonResponse,
  TenderAlertsResponse,
  MarketAwardsResponse,
  MarketDemandResponse,
  TenderDetail,
  TenderDiffEnvelope,
  TenderSearchResponse,
  TransitionSectionRequest,
  TransitionSectionResponse,
  TenderArchiveResponse,
  TenderRemindersResponse,
  ImportedAnalyticsResponse,
  ConsortiumCoverageResponse,
  QualificationDocument,
  QualificationFile,
  SupplierType,
  FactStatus,
  SavedSearch,
  SavedSearchListResponse,
  SavedSearchQuery,
  DocumentUploadResult,
  TenderItem,
  TenderItemsResponse,
} from "@/lib/types";

export class BffHttpError extends Error {
  public readonly status: number;
  public readonly detail: unknown;
  public readonly rawBody: unknown;

  constructor(status: number, detail: unknown, rawBody: unknown) {
    const msg =
      typeof detail === "string"
        ? detail
        : typeof detail === "object" &&
            detail !== null &&
            "message" in detail &&
            typeof (detail as { message?: unknown }).message === "string"
          ? (detail as { message: string }).message
          : typeof detail === "object" &&
              detail !== null &&
              "code" in detail &&
              typeof (detail as { code?: unknown }).code === "string"
            ? (detail as { code: string }).code
            : `BFF request failed with status ${status}`;
    super(msg);
    this.name = "BffHttpError";
    this.status = status;
    this.detail = detail;
    this.rawBody = rawBody;
  }
}

async function requestBff<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...init,
    cache: "no-store",
    headers: {
      Accept: "application/json",
      // A form body sets its own multipart content type.
      ...(init?.body && !(init.body instanceof FormData) ? { "Content-Type": "application/json" } : {}),
      ...(init?.headers ?? {}),
    },
  });

  const text = await res.text();
  let parsed: unknown = null;
  if (text) {
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = { detail: text };
    }
  }

  if (!res.ok) {
    const detail =
      typeof parsed === "object" && parsed !== null && "detail" in parsed
        ? (parsed as { detail: unknown }).detail
        : parsed;
    throw new BffHttpError(res.status, detail, parsed);
  }

  return parsed as T;
}

const tenderPath = (tenderId: string) => `/api/bff/tenders/${encodeURIComponent(tenderId)}`;

export async function getTenderItems(tenderId: string): Promise<TenderItemsResponse> {
  return requestBff<TenderItemsResponse>(`${tenderPath(tenderId)}/items`);
}

export async function uploadTenderDocument(tenderId: string, file: File): Promise<DocumentUploadResult> {
  const body = new FormData();
  body.set("file", file);
  return requestBff<DocumentUploadResult>(`${tenderPath(tenderId)}/documents`, { method: "POST", body });
}

export async function proposeItemHsCode(tenderId: string, itemId: string): Promise<TenderItem> {
  return requestBff<TenderItem>(`${tenderPath(tenderId)}/items/${encodeURIComponent(itemId)}/match`, {
    method: "POST",
  });
}

export async function confirmTenderItem(tenderId: string, itemId: string, hsCode: string | null): Promise<TenderItem> {
  return requestBff<TenderItem>(`${tenderPath(tenderId)}/items/${encodeURIComponent(itemId)}/confirm`, {
    method: "POST",
    body: JSON.stringify({ hs_code: hsCode }),
  });
}

export async function getActiveActor(): Promise<DemoActor> {
  return requestBff<DemoActor>("/api/bff/actor");
}

export interface SearchFilters {
  sector?: string;
  buyer?: string;
}

function setFilters(params: URLSearchParams, filters: SearchFilters & { country?: string }): void {
  for (const [name, value] of Object.entries(filters)) {
    if (value && value !== "ALL") params.set(name, value);
  }
}

export async function searchProduct(q: string): Promise<ProductSearchResponse> {
  return requestBff<ProductSearchResponse>(`/api/bff/tenders/product?${new URLSearchParams({ q }).toString()}`);
}

export async function getImportMarkets(hs: string): Promise<ImportMarketsResponse> {
  return requestBff<ImportMarketsResponse>(`/api/bff/market/imports?${new URLSearchParams({ hs }).toString()}`);
}

export async function searchTenders(
  query: string,
  limit = 20,
  filters: SearchFilters & { country?: string } = {}
): Promise<TenderSearchResponse> {
  const params = new URLSearchParams({ q: query, limit: String(limit) });
  setFilters(params, filters);
  return requestBff<TenderSearchResponse>(`/api/bff/tenders/search?${params.toString()}`);
}

export async function getTender(tenderId: string): Promise<TenderDetail> {
  return requestBff<TenderDetail>(`/api/bff/tenders/${encodeURIComponent(tenderId)}`);
}

export async function getBidReadiness(
  tenderId: string,
  userTimezone?: string
): Promise<BidReadinessResponse> {
  const params = new URLSearchParams();
  if (userTimezone) {
    params.set("user_timezone", userTimezone);
  }
  const qs = params.toString();
  return requestBff<BidReadinessResponse>(
    `/api/bff/tenders/${encodeURIComponent(tenderId)}/bid-readiness${qs ? `?${qs}` : ""}`
  );
}

export async function createEnquiry(
  tenderId: string,
  payload: CreateEnquiryRequest
): Promise<CreateEnquiryResponse> {
  return requestBff<CreateEnquiryResponse>(
    `/api/bff/tenders/${encodeURIComponent(tenderId)}/enquiries`,
    {
      method: "POST",
      body: JSON.stringify(payload),
    }
  );
}

export async function compareSuppliers(
  tenderId: string
): Promise<SupplierComparisonResponse> {
  return requestBff<SupplierComparisonResponse>(
    `/api/bff/tenders/${encodeURIComponent(tenderId)}/suppliers/compare`
  );
}

export async function getPartnerScores(
  tenderId: string
): Promise<PartnerScoreResponse> {
  return requestBff<PartnerScoreResponse>(
    `/api/bff/tenders/${encodeURIComponent(tenderId)}/partners/score`
  );
}

export async function scorePartners(
  tenderId: string,
  payload?: PartnerScoreRequest
): Promise<PartnerScoreResponse> {
  return requestBff<PartnerScoreResponse>(
    `/api/bff/tenders/${encodeURIComponent(tenderId)}/partners/score`,
    {
      method: "POST",
      body: JSON.stringify(payload ?? {}),
    }
  );
}

export async function addTenderPartner(
  tenderId: string,
  payload: {
    legal_name: string;
    country: string;
    covers: string[];
    certifications: string[];
    sanctions_screening_status: "NEEDS_REVIEW" | "FLAGGED" | "BLOCKED";
    tax_clearance_expires_at: string;
  },
  idempotencyKey: string
): Promise<{ partner_id: string }> {
  return requestBff<{ partner_id: string }>(
    `/api/bff/tenders/${encodeURIComponent(tenderId)}/partners`,
    {
      method: "POST",
      headers: { "Idempotency-Key": idempotencyKey },
      body: JSON.stringify(payload),
    }
  );
}

export async function calculateLandedCost(
  tenderId: string,
  payload: LandedCostCalculateRequest
): Promise<LandedCostCalculateResponse> {
  return requestBff<LandedCostCalculateResponse>(
    `/api/bff/tenders/${encodeURIComponent(tenderId)}/landed-cost/calculate`,
    {
      method: "POST",
      body: JSON.stringify(payload),
    }
  );
}

export async function listBidSections(
  tenderId: string
): Promise<BidSectionListResponse> {
  return requestBff<BidSectionListResponse>(
    `/api/bff/tenders/${encodeURIComponent(tenderId)}/bid-sections`
  );
}

export async function transitionBidSection(
  tenderId: string,
  sectionId: string,
  payload: TransitionSectionRequest
): Promise<TransitionSectionResponse> {
  return requestBff<TransitionSectionResponse>(
    `/api/bff/tenders/${encodeURIComponent(tenderId)}/bid-sections/${encodeURIComponent(sectionId)}/transition`,
    {
      method: "POST",
      body: JSON.stringify(payload),
    }
  );
}

export async function exportBidPackage(
  tenderId: string,
  draftPreview = false
): Promise<BidExportResponse> {
  return requestBff<BidExportResponse>(
    `/api/bff/tenders/${encodeURIComponent(tenderId)}/bids/export`,
    {
      method: "POST",
      body: JSON.stringify({ draft_preview: draftPreview }),
    }
  );
}

export async function ingestAddendum(
  tenderId: string,
  payload: AddendumIngestRequest
): Promise<AddendumIngestResponse> {
  return requestBff<AddendumIngestResponse>(
    `/api/bff/tenders/${encodeURIComponent(tenderId)}/addenda/ingest`,
    {
      method: "POST",
      body: JSON.stringify(payload),
    }
  );
}

export async function getTenderDiff(
  tenderId: string,
  fromVersion = 1,
  toVersion = 2,
  userTimezone = "UTC"
): Promise<TenderDiffEnvelope> {
  const params = new URLSearchParams({
    from_version: String(fromVersion),
    to_version: String(toVersion),
    user_timezone: userTimezone,
  });
  return requestBff<TenderDiffEnvelope>(
    `/api/bff/tenders/${encodeURIComponent(tenderId)}/diff?${params.toString()}`
  );
}

export async function getTenderAuditLog(
  tenderId: string
): Promise<AuditLogListResponse> {
  return requestBff<AuditLogListResponse>(
    `/api/bff/tenders/${encodeURIComponent(tenderId)}/audit-log`
  );
}

export async function verifyTenderAuditLog(
  tenderId: string
): Promise<AuditVerifyResponse> {
  return requestBff<AuditVerifyResponse>(
    `/api/bff/tenders/${encodeURIComponent(tenderId)}/audit-log/verify`
  );
}

export async function listTenderAlerts(
  tenderId: string
): Promise<TenderAlertsResponse> {
  return requestBff<TenderAlertsResponse>(
    `/api/bff/tenders/${encodeURIComponent(tenderId)}/alerts`
  );
}

export async function getImportedAnalytics(): Promise<ImportedAnalyticsResponse> {
  return requestBff<ImportedAnalyticsResponse>("/api/bff/analytics/imported");
}

export async function getMarketDemand(): Promise<MarketDemandResponse> {
  return requestBff<MarketDemandResponse>("/api/bff/analytics/demand");
}

export async function getMarketAwards(): Promise<MarketAwardsResponse> {
  return requestBff<MarketAwardsResponse>("/api/bff/analytics/awards");
}

export async function searchLivePortals(
  q: string,
  country = "ALL",
  limit = 8,
  filters: SearchFilters = {}
): Promise<LivePortalSearchResponse> {
  const params = new URLSearchParams({
    q,
    country,
    limit: String(limit),
  });
  setFilters(params, filters);
  return requestBff<LivePortalSearchResponse>(
    `/api/bff/tenders/live-search?${params.toString()}`
  );
}

export interface SourceStatusItem {
  source_id: string;
  last_success_at: string | null;
  last_error_at: string | null;
  last_error: string | null;
  last_item_count: number | null;
}

export async function getSourceStatus(): Promise<{ items: SourceStatusItem[] }> {
  return requestBff<{ items: SourceStatusItem[] }>("/api/bff/sources/status");
}

export async function getAiWorkerHealth(): Promise<AiWorkerHealthResponse> {
  return requestBff<AiWorkerHealthResponse>("/api/bff/system/ai-worker");
}

export async function aiExtractClauses(
  payload: AiExtractClausesRequest
): Promise<AiExtractClausesResponse> {
  return requestBff<AiExtractClausesResponse>("/api/bff/ai/extract-clauses", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export async function aiMatchHsCode(
  payload: AiHsMatchRequest
): Promise<AiHsMatchResponse> {
  return requestBff<AiHsMatchResponse>("/api/bff/ai/hs-match", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export async function aiTranslateText(
  payload: AiTranslateRequest
): Promise<AiTranslateResponse> {
  return requestBff<AiTranslateResponse>("/api/bff/ai/translate", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export async function listWorkspaceTenders(archived = false): Promise<TenderListResponse> {
  return requestBff<TenderListResponse>(`/api/bff/tenders${archived ? "?archived=true" : ""}`);
}

export async function archiveTender(tenderId: string, reason?: string): Promise<TenderArchiveResponse> {
  return requestBff<TenderArchiveResponse>(`/api/bff/tenders/${encodeURIComponent(tenderId)}/archive`, {
    method: "POST",
    body: JSON.stringify({ reason }),
  });
}

export async function getTenderReminders(tenderId: string): Promise<TenderRemindersResponse> {
  return requestBff<TenderRemindersResponse>(`${tenderPath(tenderId)}/reminders`);
}

export async function saveTenderReminders(
  tenderId: string,
  leadDays: number[],
  idempotencyKey: string
): Promise<TenderRemindersResponse> {
  return requestBff<TenderRemindersResponse>(`${tenderPath(tenderId)}/reminders`, {
    method: "PUT",
    headers: { "Idempotency-Key": idempotencyKey },
    body: JSON.stringify({ lead_days: leadDays }),
  });
}

export async function restoreTender(tenderId: string): Promise<TenderArchiveResponse> {
  return requestBff<TenderArchiveResponse>(`/api/bff/tenders/${encodeURIComponent(tenderId)}/restore`, {
    method: "POST",
  });
}

export async function importLiveTender(
  notice: import("@/lib/types").LivePortalNotice
): Promise<ImportLiveTenderResponse> {
  return requestBff<ImportLiveTenderResponse>("/api/bff/tenders/import-live", {
    method: "POST",
    body: JSON.stringify(notice),
  });
}

export async function askCyrkilLive(
  question: string,
  lang: "EN" | "FR" | "AR" = "EN"
): Promise<AskGroundedResponse> {
  return requestBff<AskGroundedResponse>("/api/bff/ai/ask", {
    method: "POST",
    body: JSON.stringify({ question, lang }),
  });
}

export async function getLiveMarketAwards(
  q = "all"
): Promise<LiveMarketAwardsResponse> {
  const params = new URLSearchParams({ q });
  return requestBff<LiveMarketAwardsResponse>(
    `/api/bff/analytics/live-awards?${params.toString()}`
  );
}

export async function addTenderSupplier(
  tenderId: string,
  payload: AddSupplierRequest
): Promise<AddSupplierResponse> {
  return requestBff<AddSupplierResponse>(
    `/api/bff/tenders/${encodeURIComponent(tenderId)}/suppliers`,
    {
      method: "POST",
      body: JSON.stringify(payload),
    }
  );
}

export async function getQualificationFile(supplierId: string): Promise<QualificationFile> {
  return requestBff<QualificationFile>(`/api/bff/suppliers/${encodeURIComponent(supplierId)}/qualification`);
}

export interface QualificationFactsRequest {
  supplier_type: SupplierType | null;
  capacity_status: FactStatus;
  quantity_status: FactStatus;
  lead_time_status: FactStatus;
}

export async function saveQualificationFacts(
  supplierId: string,
  facts: QualificationFactsRequest,
  idempotencyKey: string
): Promise<QualificationFile> {
  return requestBff<QualificationFile>(`/api/bff/suppliers/${encodeURIComponent(supplierId)}/qualification`, {
    method: "PUT",
    headers: { "Idempotency-Key": idempotencyKey },
    body: JSON.stringify(facts),
  });
}

export interface QualificationDocumentRequest {
  doc_type: string;
  issuer: string;
  issued_on: string;
  expires_on: string;
  factory_scope: string;
  product_scope: string;
  verified: boolean;
}

export async function addQualificationDocument(
  supplierId: string,
  document: QualificationDocumentRequest,
  idempotencyKey: string
): Promise<QualificationDocument> {
  return requestBff<QualificationDocument>(`/api/bff/suppliers/${encodeURIComponent(supplierId)}/documents`, {
    method: "POST",
    headers: { "Idempotency-Key": idempotencyKey },
    body: JSON.stringify(document),
  });
}

export async function getConsortiumCoverage(
  tenderId: string,
  supplierIds: string[]
): Promise<ConsortiumCoverageResponse> {
  const params = new URLSearchParams();
  for (const id of supplierIds) params.append("supplier_id", id);
  return requestBff<ConsortiumCoverageResponse>(
    `/api/bff/tenders/${encodeURIComponent(tenderId)}/consortium-coverage?${params.toString()}`
  );
}

export async function listSavedSearches(): Promise<SavedSearchListResponse> {
  return requestBff<SavedSearchListResponse>("/api/bff/saved-searches");
}

export async function createSavedSearch(
  name: string,
  query: SavedSearchQuery,
  idempotencyKey: string
): Promise<SavedSearch> {
  return requestBff<SavedSearch>("/api/bff/saved-searches", {
    method: "POST",
    headers: { "Idempotency-Key": idempotencyKey },
    body: JSON.stringify({ name, query }),
  });
}

export async function deleteSavedSearch(savedSearchId: string, idempotencyKey: string): Promise<void> {
  await requestBff<unknown>(`/api/bff/saved-searches/${encodeURIComponent(savedSearchId)}`, {
    method: "DELETE",
    headers: { "Idempotency-Key": idempotencyKey },
  });
}

export async function listTenantUsers(): Promise<TenantUserListResponse> {
  return requestBff<TenantUserListResponse>("/api/bff/users");
}

export async function createTenantUser(
  payload: CreateTenantUserRequest
): Promise<TenantUserSummary> {
  return requestBff<TenantUserSummary>("/api/bff/users", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}
