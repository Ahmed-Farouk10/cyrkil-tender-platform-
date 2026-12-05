"use client";

import type { EarlySignal } from "@/lib/earlySignals";
import type { ImportMarketsResponse } from "@/lib/comtrade";
import type { ExecutiveBrief } from "@/lib/reportBrief";
import type {
  ExecBriefApproveResponse,
  ExecBriefContext,
  ExecBriefQuadrant,
  ExecBriefResponse,
  SectorFieldDecision,
  SectorFieldItem,
  SectorFieldSource,
} from "@/lib/types";
import type {
  AddOrganisationFactRequest,
  BidOutcomeCode,
  BidOutcomeItem,
  BidOutcomesResponse,
  CreateOrganisationRequest,
  EvidenceDocumentListResponse,
  GleifImportRequest,
  GleifSearchResponse,
  OrganisationDossier,
  OrganisationListResponse,
  AddendumItem,
  BidCardResponse,
  BidDecisionItem,
  BidDecisionValue,
  BidDraftResponse,
  BidPackageResponse,
  DeletedItem,
  GuaranteeItem,
  GuaranteeRequest,
  PackageFileItem,
  PackageFileRequest,
  PackageRulesItem,
  CompareDocumentVersionsResponse,
  CompareQuotesResponse,
  CreatePrivateTenderRequest,
  DocumentVersionItem,
  DocumentVersionListResponse,
  EnquiryDraftItem,
  EnquiryReplyItem,
  Incoterm,
  AssignReviewerResponse,
  MakeCurrentResponse,
  OriginEligibilityItem,
  PrivateTenderItem,
  QuoteBasis,
  QuoteItem,
  QuoteListItem,
  RequirementItem,
  RequirementStatus,
  RequirementsResponse,
  RfqItem,
  SupplyOptionItem,
  UpdateSupplyRouteRequest,
  SupplyOptionsResponse,
  MarketShareResponse,
  SignalDecision,
  SignalReviewItem,
  SignalReviewsResponse,
} from "@/lib/types";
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
  LivePortalPageResponse,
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
  RoutingChannel,
  RoutingRule,
  RoutingRuleListResponse,
  SavedSearch,
  SavedSearchListResponse,
  SavedSearchQuery,
  DocumentUploadResult,
  TenderItem,
  TenderItemsResponse,
  AskDocumentsResponse,
  ConfirmAnswerResponse,
  BidInputsResponse,
  ConfirmBidInputResponse,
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

/** Fired with the number of requests still waiting more than SLOW_MS, so the shell can say the database is waking. */
export const SLOW_REQUESTS_EVENT = "cyrkil:slow-requests";
const SLOW_MS = 2_500;
let slowRequests = 0;

function announceSlow(delta: number): void {
  slowRequests = Math.max(0, slowRequests + delta);
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(SLOW_REQUESTS_EVENT, { detail: slowRequests }));
  }
}

const isWakingError = (res: Response) => res.status === 502 || res.status === 503;

async function requestBff<T>(url: string, init?: RequestInit): Promise<T> {
  const send = () =>
    fetch(url, {
      ...init,
      cache: "no-store",
      headers: {
        Accept: "application/json",
        // A form body sets its own multipart content type.
        ...(init?.body && !(init.body instanceof FormData) ? { "Content-Type": "application/json" } : {}),
        ...(init?.headers ?? {}),
      },
    });
  let slow = false;
  const timer = setTimeout(() => {
    slow = true;
    announceSlow(1);
  }, SLOW_MS);
  let res: Response;
  try {
    res = await send();
    // Reads only: a write may already have been applied upstream, so it is never sent twice from here.
    const isRead = !init?.method || init.method.toUpperCase() === "GET";
    if (isRead && isWakingError(res)) {
      await new Promise((resolve) => setTimeout(resolve, 1_500));
      res = await send();
    }
  } finally {
    clearTimeout(timer);
    if (slow) announceSlow(-1);
  }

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

/** How large a file may be, and whether large files go to storage (storage_max_bytes is null when they cannot). */
export interface UploadCapability {
  direct_max_bytes: number;
  storage_max_bytes: number | null;
}

/** A signed PUT for one file. The Content-Type and the exact size are part of the signature. */
export interface UploadTicket {
  upload_url: string;
  key: string;
  method: "PUT";
  content_type: string;
  content_length: number;
  expires_in: number;
}

export interface StoredUploadRequest {
  key: string;
  filename: string;
  sha256: string;
}

export async function getUploadCapability(tenderId: string): Promise<UploadCapability> {
  return requestBff<UploadCapability>(`${tenderPath(tenderId)}/documents/upload-capability`);
}

export async function requestUploadUrl(
  tenderId: string,
  filename: string,
  sizeBytes: number,
  idempotencyKey: string
): Promise<UploadTicket> {
  return requestBff<UploadTicket>(`${tenderPath(tenderId)}/documents/upload-url`, {
    method: "POST",
    headers: idempotent(idempotencyKey),
    body: JSON.stringify({ filename, size_bytes: sizeBytes }),
  });
}

export async function uploadFromStorage(
  tenderId: string,
  payload: StoredUploadRequest,
  idempotencyKey: string
): Promise<DocumentUploadResult> {
  return requestBff<DocumentUploadResult>(`${tenderPath(tenderId)}/documents/from-storage`, {
    method: "POST",
    headers: idempotent(idempotencyKey),
    body: JSON.stringify(payload),
  });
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
  filters: SearchFilters = {},
  perPortal?: number
): Promise<LivePortalSearchResponse> {
  const params = new URLSearchParams({
    q,
    country,
    limit: String(limit),
  });
  if (perPortal !== undefined) params.set("per_portal", String(perPortal));
  setFilters(params, filters);
  return requestBff<LivePortalSearchResponse>(
    `/api/bff/tenders/live-search?${params.toString()}`
  );
}

/** One numbered page of one portal; the pager's request. */
export async function fetchLivePortalPage(
  q: string,
  country: string,
  portal: string,
  page: number
): Promise<LivePortalPageResponse> {
  const params = new URLSearchParams({ q, country, portal, page: String(page) });
  return requestBff<LivePortalPageResponse>(`/api/bff/tenders/live-search?${params.toString()}`);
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

export async function getAiQuality(): Promise<unknown> {
  return requestBff<unknown>("/api/bff/ai/quality");
}

export async function getAiWorkerHealth(): Promise<AiWorkerHealthResponse> {
  return requestBff<AiWorkerHealthResponse>("/api/bff/system/ai-worker");
}

export async function aiMatchHsCode(payload: AiHsMatchRequest): Promise<AiHsMatchResponse> {
  return requestBff<AiHsMatchResponse>("/api/bff/ai/hs-match", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export async function aiTranslateText(payload: AiTranslateRequest): Promise<AiTranslateResponse> {
  return requestBff<AiTranslateResponse>("/api/bff/ai/translate", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export async function aiExtractClauses(
  payload: AiExtractClausesRequest
): Promise<AiExtractClausesResponse> {
  return requestBff<AiExtractClausesResponse>("/api/bff/ai/extract-clauses", {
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

export interface EarlySignalsResponse {
  source: string;
  total: number;
  items: EarlySignal[];
}

/** World Bank projects in preparation or financing. Kept apart from tenders. */
export async function listEarlySignals(): Promise<EarlySignalsResponse> {
  return requestBff<EarlySignalsResponse>("/api/bff/market/early-signals");
}

/** A person's decision on one early signal. The same key replays the stored result. */
export async function listSignalReviews(): Promise<SignalReviewsResponse> {
  return requestBff<SignalReviewsResponse>("/api/bff/market/signal-reviews");
}

export async function recordSignalReview(
  payload: { signal_source: "WORLD_BANK"; signal_id: string; status: SignalDecision; note: string | null },
  idempotencyKey: string
): Promise<SignalReviewItem> {
  return requestBff<SignalReviewItem>("/api/bff/market/signal-reviews", {
    method: "POST",
    headers: { "Idempotency-Key": idempotencyKey },
    body: JSON.stringify(payload),
  });
}

export async function getMarketShare(params: {
  buyer?: string;
  cpvDivision?: string;
  country?: string;
  from?: string;
  to?: string;
}): Promise<MarketShareResponse> {
  const query = new URLSearchParams();
  if (params.buyer) query.set("buyer", params.buyer);
  if (params.cpvDivision) query.set("cpv_division", params.cpvDivision);
  if (params.country) query.set("country", params.country);
  if (params.from) query.set("from", params.from);
  if (params.to) query.set("to", params.to);
  const search = query.toString();
  return requestBff<MarketShareResponse>(`/api/bff/analytics/market-share${search ? `?${search}` : ""}`);
}

/** Download link of a tender's OCDS 1.1 release package (JSON). */
export function ocdsExportPath(tenderId: string): string {
  return `${tenderPath(tenderId)}/ocds`;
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

export async function listRoutingRules(): Promise<RoutingRuleListResponse> {
  return requestBff<RoutingRuleListResponse>("/api/bff/routing-rules");
}

export async function createRoutingRule(
  savedSearchId: string,
  body: { channel: RoutingChannel; label: string; webhook_env_key: string },
  idempotencyKey: string
): Promise<RoutingRule> {
  return requestBff<RoutingRule>(`/api/bff/saved-searches/${encodeURIComponent(savedSearchId)}/routing-rules`, {
    method: "POST",
    headers: { "Idempotency-Key": idempotencyKey },
    body: JSON.stringify(body),
  });
}

export async function updateRoutingRule(
  ruleId: string,
  body: { label?: string; active?: boolean },
  idempotencyKey: string
): Promise<RoutingRule> {
  return requestBff<RoutingRule>(`/api/bff/routing-rules/${encodeURIComponent(ruleId)}`, {
    method: "PATCH",
    headers: { "Idempotency-Key": idempotencyKey },
    body: JSON.stringify(body),
  });
}

export async function deleteRoutingRule(ruleId: string, idempotencyKey: string): Promise<void> {
  await requestBff<unknown>(`/api/bff/routing-rules/${encodeURIComponent(ruleId)}`, {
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

// ---- Bid file, shipping requirements, document history and private tenders ----

const idempotent = (key: string): HeadersInit => ({ "Idempotency-Key": key });

export async function getBidCard(tenderId: string): Promise<BidCardResponse> {
  return requestBff<BidCardResponse>(`${tenderPath(tenderId)}/bid-card`);
}

export async function recordBidDecision(
  tenderId: string,
  payload: { decision: BidDecisionValue; rationale: string; supplier_id?: string | null },
  idempotencyKey: string
): Promise<BidDecisionItem> {
  return requestBff<BidDecisionItem>(`${tenderPath(tenderId)}/bid-decision`, {
    method: "POST",
    headers: idempotent(idempotencyKey),
    body: JSON.stringify(payload),
  });
}

export async function listRfqs(tenderId: string): Promise<RfqItem[]> {
  return requestBff<RfqItem[]>(`${tenderPath(tenderId)}/rfqs`);
}

export async function createRfq(tenderId: string, supplierId: string, idempotencyKey: string): Promise<RfqItem> {
  return requestBff<RfqItem>(`${tenderPath(tenderId)}/rfqs`, {
    method: "POST",
    headers: idempotent(idempotencyKey),
    body: JSON.stringify({ supplier_id: supplierId }),
  });
}

export async function listQuotes(tenderId: string): Promise<QuoteListItem[]> {
  return requestBff<QuoteListItem[]>(`${tenderPath(tenderId)}/quotes`);
}

export async function recordQuote(
  tenderId: string,
  payload: {
    rfq_id: string;
    unit_price: string;
    quantity: string;
    currency: string;
    incoterm: Incoterm;
    valid_until: string;
    basis: QuoteBasis;
    quote_ref: string | null;
  },
  idempotencyKey: string
): Promise<QuoteItem> {
  return requestBff<QuoteItem>(`${tenderPath(tenderId)}/quotes`, {
    method: "POST",
    headers: idempotent(idempotencyKey),
    body: JSON.stringify(payload),
  });
}

export async function listAddenda(tenderId: string): Promise<AddendumItem[]> {
  return requestBff<AddendumItem[]>(`${tenderPath(tenderId)}/addenda`);
}

/** Records an uploaded file as the next version of the document. The server computes the sha256. */
export async function uploadDocumentVersion(
  tenderId: string,
  documentId: string,
  file: File,
  changeNote: string,
  idempotencyKey: string
): Promise<DocumentVersionItem> {
  const body = new FormData();
  body.set("file", file);
  body.set("change_note", changeNote);
  return requestBff<DocumentVersionItem>(
    `${tenderPath(tenderId)}/documents/${encodeURIComponent(documentId)}/versions`,
    { method: "POST", headers: idempotent(idempotencyKey), body }
  );
}

export async function uploadVersionFromStorage(
  tenderId: string,
  documentId: string,
  payload: StoredUploadRequest & { change_note: string },
  idempotencyKey: string
): Promise<DocumentVersionItem> {
  return requestBff<DocumentVersionItem>(
    `${tenderPath(tenderId)}/documents/${encodeURIComponent(documentId)}/versions/from-storage`,
    { method: "POST", headers: idempotent(idempotencyKey), body: JSON.stringify(payload) }
  );
}

/** Rates are units of base currency per one unit of each other currency, typed in by the user. */
export async function compareQuotes(
  tenderId: string,
  baseCurrency: string,
  ratesToBase: Record<string, string>
): Promise<CompareQuotesResponse> {
  return requestBff<CompareQuotesResponse>(`${tenderPath(tenderId)}/quotes/compare`, {
    method: "POST",
    body: JSON.stringify({ base_currency: baseCurrency, rates_to_base: ratesToBase }),
  });
}

export async function listEnquiryDrafts(
  tenderId: string
): Promise<{ tender_id: string; total: number; items: EnquiryDraftItem[] }> {
  return requestBff(`${tenderPath(tenderId)}/enquiries`);
}

export async function replyToEnquiry(
  tenderId: string,
  enquiryId: string,
  payload: { official_reply: string; addendum_version_id: string | null; changes_condition?: boolean },
  idempotencyKey: string
): Promise<EnquiryReplyItem> {
  return requestBff<EnquiryReplyItem>(`${tenderPath(tenderId)}/enquiries/${encodeURIComponent(enquiryId)}/reply`, {
    method: "POST",
    headers: idempotent(idempotencyKey),
    body: JSON.stringify(payload),
  });
}

export async function getBidDraft(tenderId: string): Promise<BidDraftResponse> {
  return requestBff<BidDraftResponse>(`${tenderPath(tenderId)}/bid-draft`);
}

export async function getBidPackage(tenderId: string): Promise<BidPackageResponse> {
  return requestBff<BidPackageResponse>(`${tenderPath(tenderId)}/bid-package`);
}

export async function createGuarantee(tenderId: string, payload: GuaranteeRequest, idempotencyKey: string): Promise<GuaranteeItem> {
  return requestBff<GuaranteeItem>(`${tenderPath(tenderId)}/bid-guarantees`, {
    method: "POST",
    headers: idempotent(idempotencyKey),
    body: JSON.stringify(payload),
  });
}

export async function updateGuarantee(
  tenderId: string,
  guaranteeId: string,
  payload: GuaranteeRequest,
  idempotencyKey: string
): Promise<GuaranteeItem> {
  return requestBff<GuaranteeItem>(`${tenderPath(tenderId)}/bid-guarantees/${encodeURIComponent(guaranteeId)}`, {
    method: "PUT",
    headers: idempotent(idempotencyKey),
    body: JSON.stringify(payload),
  });
}

export async function deleteGuarantee(tenderId: string, guaranteeId: string, idempotencyKey: string): Promise<DeletedItem> {
  return requestBff<DeletedItem>(`${tenderPath(tenderId)}/bid-guarantees/${encodeURIComponent(guaranteeId)}`, {
    method: "DELETE",
    headers: idempotent(idempotencyKey),
  });
}

export async function createPackageFile(
  tenderId: string,
  payload: PackageFileRequest,
  idempotencyKey: string
): Promise<PackageFileItem> {
  return requestBff<PackageFileItem>(`${tenderPath(tenderId)}/bid-package-files`, {
    method: "POST",
    headers: idempotent(idempotencyKey),
    body: JSON.stringify(payload),
  });
}

export async function updatePackageFile(
  tenderId: string,
  fileId: string,
  payload: PackageFileRequest,
  idempotencyKey: string
): Promise<PackageFileItem> {
  return requestBff<PackageFileItem>(`${tenderPath(tenderId)}/bid-package-files/${encodeURIComponent(fileId)}`, {
    method: "PUT",
    headers: idempotent(idempotencyKey),
    body: JSON.stringify(payload),
  });
}

export async function deletePackageFile(tenderId: string, fileId: string, idempotencyKey: string): Promise<DeletedItem> {
  return requestBff<DeletedItem>(`${tenderPath(tenderId)}/bid-package-files/${encodeURIComponent(fileId)}`, {
    method: "DELETE",
    headers: idempotent(idempotencyKey),
  });
}

export async function saveBidPackageRules(
  tenderId: string,
  payload: { allowed_formats: string[] | null; required_order: string[] | null; source_clause_id: string | null },
  idempotencyKey: string
): Promise<PackageRulesItem> {
  return requestBff<PackageRulesItem>(`${tenderPath(tenderId)}/bid-package-rules`, {
    method: "PUT",
    headers: idempotent(idempotencyKey),
    body: JSON.stringify(payload),
  });
}

export async function listSupplyOptions(tenderId: string, requiredBy?: string): Promise<SupplyOptionsResponse> {
  const query = requiredBy ? `?required_by=${encodeURIComponent(requiredBy)}` : "";
  return requestBff<SupplyOptionsResponse>(`${tenderPath(tenderId)}/supply-options${query}`);
}

export async function createSupplyOption(
  tenderId: string,
  payload: Record<string, unknown>,
  idempotencyKey: string
): Promise<SupplyOptionItem> {
  return requestBff<SupplyOptionItem>(`${tenderPath(tenderId)}/supply-options`, {
    method: "POST",
    headers: idempotent(idempotencyKey),
    body: JSON.stringify(payload),
  });
}

export async function listOriginEligibility(tenderId: string): Promise<OriginEligibilityItem[]> {
  return requestBff<OriginEligibilityItem[]>(`${tenderPath(tenderId)}/origin-eligibility`);
}

export async function recordOriginEligibility(
  tenderId: string,
  country: string,
  payload: { eligible: boolean; source_note: string },
  idempotencyKey: string
): Promise<OriginEligibilityItem> {
  return requestBff<OriginEligibilityItem>(`${tenderPath(tenderId)}/origin-eligibility/${encodeURIComponent(country)}`, {
    method: "PUT",
    headers: idempotent(idempotencyKey),
    body: JSON.stringify(payload),
  });
}

export async function replaceSupplyRoute(
  tenderId: string,
  optionId: string,
  payload: UpdateSupplyRouteRequest,
  idempotencyKey: string
): Promise<SupplyOptionItem> {
  return requestBff<SupplyOptionItem>(`${tenderPath(tenderId)}/supply-options/${encodeURIComponent(optionId)}/route`, {
    method: "PUT",
    headers: idempotent(idempotencyKey),
    body: JSON.stringify(payload),
  });
}

export async function listRequirements(tenderId: string): Promise<RequirementsResponse> {
  return requestBff<RequirementsResponse>(`${tenderPath(tenderId)}/requirements`);
}

export async function createRequirement(
  tenderId: string,
  payload: { label: string; official_url: string | null },
  idempotencyKey: string
): Promise<RequirementItem> {
  return requestBff<RequirementItem>(`${tenderPath(tenderId)}/requirements`, {
    method: "POST",
    headers: idempotent(idempotencyKey),
    body: JSON.stringify(payload),
  });
}

export async function checkRequirement(
  tenderId: string,
  requirementId: string,
  payload: { status: RequirementStatus; official_url: string | null; last_checked_on: string },
  idempotencyKey: string
): Promise<RequirementItem> {
  return requestBff<RequirementItem>(
    `${tenderPath(tenderId)}/requirements/${encodeURIComponent(requirementId)}/check`,
    { method: "POST", headers: idempotent(idempotencyKey), body: JSON.stringify(payload) }
  );
}

export async function listDocumentVersions(tenderId: string): Promise<DocumentVersionListResponse> {
  return requestBff<DocumentVersionListResponse>(`${tenderPath(tenderId)}/document-versions`);
}

export async function compareDocumentVersions(
  tenderId: string,
  fromVersionId: string,
  toVersionId: string
): Promise<CompareDocumentVersionsResponse> {
  const query = new URLSearchParams({ from_version_id: fromVersionId, to_version_id: toVersionId });
  return requestBff<CompareDocumentVersionsResponse>(`${tenderPath(tenderId)}/document-versions/compare?${query}`);
}

export async function makeDocumentVersionCurrent(
  tenderId: string,
  versionId: string,
  idempotencyKey: string
): Promise<MakeCurrentResponse> {
  return requestBff<MakeCurrentResponse>(
    `${tenderPath(tenderId)}/document-versions/${encodeURIComponent(versionId)}/make-current`,
    { method: "POST", headers: idempotent(idempotencyKey) }
  );
}

/** Ask the tender's documents. A null version asks the current version; an explicit one asks that version. */
export async function askTenderDocuments(
  tenderId: string,
  question: string,
  idempotencyKey: string,
  tenderVersionId?: string
): Promise<AskDocumentsResponse> {
  return requestBff<AskDocumentsResponse>(`${tenderPath(tenderId)}/ask`, {
    method: "POST",
    headers: idempotent(idempotencyKey),
    body: JSON.stringify({ question, tender_version_id: tenderVersionId ?? null }),
  });
}

export async function confirmTenderAnswer(
  tenderId: string,
  answerId: string,
  idempotencyKey: string
): Promise<ConfirmAnswerResponse> {
  return requestBff<ConfirmAnswerResponse>(`${tenderPath(tenderId)}/ask/${encodeURIComponent(answerId)}/confirm`, {
    method: "POST",
    headers: idempotent(idempotencyKey),
  });
}

/** The latest proposed bid inputs of a tender, or null when none has been extracted. */
export async function getBidInputs(tenderId: string): Promise<BidInputsResponse | null> {
  return requestBff<BidInputsResponse | null>(`${tenderPath(tenderId)}/bid-inputs`);
}

export async function extractBidInputs(tenderId: string, idempotencyKey: string): Promise<BidInputsResponse> {
  return requestBff<BidInputsResponse>(`${tenderPath(tenderId)}/bid-inputs/extract`, {
    method: "POST",
    headers: idempotent(idempotencyKey),
  });
}

export async function confirmBidInputItem(
  tenderId: string,
  extractionId: string,
  itemKey: string,
  idempotencyKey: string
): Promise<ConfirmBidInputResponse> {
  return requestBff<ConfirmBidInputResponse>(
    `${tenderPath(tenderId)}/bid-inputs/${encodeURIComponent(extractionId)}/items/${encodeURIComponent(itemKey)}/confirm`,
    { method: "POST", headers: idempotent(idempotencyKey) }
  );
}

export async function assignSectionReviewer(
  tenderId: string,
  sectionKey: string,
  reviewerId: string,
  idempotencyKey: string
): Promise<AssignReviewerResponse> {
  return requestBff<AssignReviewerResponse>(
    `${tenderPath(tenderId)}/bid-sections/${encodeURIComponent(sectionKey)}/reviewer`,
    { method: "PUT", headers: idempotent(idempotencyKey), body: JSON.stringify({ reviewer_id: reviewerId }) }
  );
}

// Executive brief renders: read-only and nothing is stored. The answer is a file, not JSON.
async function postBriefFile(url: string, brief: ExecutiveBrief): Promise<Blob> {
  const res = await fetch(url, {
    method: "POST",
    cache: "no-store",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(brief),
  });
  if (!res.ok) {
    const text = await res.text();
    let parsed: unknown = null;
    if (text) {
      try {
        parsed = JSON.parse(text);
      } catch {
        parsed = { detail: text };
      }
    }
    const detail =
      typeof parsed === "object" && parsed !== null && "detail" in parsed
        ? (parsed as { detail: unknown }).detail
        : parsed;
    throw new BffHttpError(res.status, detail, parsed);
  }
  return res.blob();
}

export async function renderBriefPdf(brief: ExecutiveBrief): Promise<Blob> {
  return postBriefFile("/api/bff/reports/brief/pdf", brief);
}

export async function renderBriefSource(brief: ExecutiveBrief): Promise<Blob> {
  return postBriefFile("/api/bff/reports/brief/typ", brief);
}

export async function createPrivateTender(
  payload: CreatePrivateTenderRequest,
  idempotencyKey: string
): Promise<PrivateTenderItem> {
  return requestBff<PrivateTenderItem>("/api/bff/private-tenders", {
    method: "POST",
    headers: idempotent(idempotencyKey),
    body: JSON.stringify(payload),
  });
}

// Company dossier (organisations): the browser calls only these BFF routes.
export async function listOrganisations(): Promise<OrganisationListResponse> {
  return requestBff<OrganisationListResponse>("/api/bff/organisations");
}

export async function createOrganisation(
  payload: CreateOrganisationRequest,
  idempotencyKey: string
): Promise<OrganisationDossier> {
  return requestBff<OrganisationDossier>("/api/bff/organisations", {
    method: "POST",
    headers: { "Idempotency-Key": idempotencyKey },
    body: JSON.stringify(payload),
  });
}

export async function getOrganisationDossier(organisationId: string): Promise<OrganisationDossier> {
  return requestBff<OrganisationDossier>(`/api/bff/organisations/${encodeURIComponent(organisationId)}`);
}

export async function addOrganisationFact(
  organisationId: string,
  payload: AddOrganisationFactRequest,
  idempotencyKey: string
): Promise<OrganisationDossier> {
  return requestBff<OrganisationDossier>(`/api/bff/organisations/${encodeURIComponent(organisationId)}/facts`, {
    method: "POST",
    headers: { "Idempotency-Key": idempotencyKey },
    body: JSON.stringify(payload),
  });
}

export async function confirmOrganisationFact(
  organisationId: string,
  factId: string,
  idempotencyKey: string
): Promise<OrganisationDossier> {
  return requestBff<OrganisationDossier>(
    `/api/bff/organisations/${encodeURIComponent(organisationId)}/facts/${encodeURIComponent(factId)}/confirm`,
    { method: "POST", headers: { "Idempotency-Key": idempotencyKey } }
  );
}

export async function searchGleif(query: string): Promise<GleifSearchResponse> {
  return requestBff<GleifSearchResponse>(`/api/bff/organisations/gleif/search?q=${encodeURIComponent(query)}`);
}

export async function importGleif(payload: GleifImportRequest, idempotencyKey: string): Promise<OrganisationDossier> {
  return requestBff<OrganisationDossier>("/api/bff/organisations/gleif/import", {
    method: "POST",
    headers: { "Idempotency-Key": idempotencyKey },
    body: JSON.stringify(payload),
  });
}

export async function listEvidenceDocuments(): Promise<EvidenceDocumentListResponse> {
  return requestBff<EvidenceDocumentListResponse>("/api/bff/organisations/evidence-documents");
}

export async function listBidOutcomes(): Promise<BidOutcomesResponse> {
  return requestBff<BidOutcomesResponse>("/api/bff/organisations/bid-outcomes");
}

export async function confirmBidOutcome(
  tenderId: string,
  outcome: BidOutcomeCode,
  idempotencyKey: string
): Promise<BidOutcomeItem> {
  return requestBff<BidOutcomeItem>(`/api/bff/organisations/bid-outcomes/${encodeURIComponent(tenderId)}`, {
    method: "POST",
    headers: { "Idempotency-Key": idempotencyKey },
    body: JSON.stringify({ outcome }),
  });
}

// Executive brief: the browser calls only these BFF routes.
const execBriefPath = (tenderId: string) => `${tenderPath(tenderId)}/exec-brief`;

export async function getExecBrief(tenderId: string, context: ExecBriefContext): Promise<ExecBriefResponse> {
  return requestBff<ExecBriefResponse>(`${execBriefPath(tenderId)}?context=${encodeURIComponent(JSON.stringify(context))}`);
}

export async function hideExecBullet(
  tenderId: string,
  payload: { code: string; ref_id: string; reason: string; context: ExecBriefContext },
  idempotencyKey: string
): Promise<ExecBriefResponse> {
  return requestBff<ExecBriefResponse>(`${execBriefPath(tenderId)}/hide`, {
    method: "POST",
    headers: idempotent(idempotencyKey),
    body: JSON.stringify(payload),
  });
}

export async function addExecPoint(
  tenderId: string,
  payload: { quadrant: ExecBriefQuadrant; text: string; citation_ref: string; context: ExecBriefContext },
  idempotencyKey: string
): Promise<ExecBriefResponse> {
  return requestBff<ExecBriefResponse>(`${execBriefPath(tenderId)}/add`, {
    method: "POST",
    headers: idempotent(idempotencyKey),
    body: JSON.stringify(payload),
  });
}

/** Approves the brief. The PDF is stored in the approver's language, so `lang` is the language they are reading in. */
export async function approveExecBrief(
  tenderId: string,
  payload: { lang: "en" | "fr"; context: ExecBriefContext },
  idempotencyKey: string
): Promise<ExecBriefApproveResponse> {
  return requestBff<ExecBriefApproveResponse>(`${execBriefPath(tenderId)}/approve`, {
    method: "POST",
    headers: idempotent(idempotencyKey),
    body: JSON.stringify(payload),
  });
}

/** URL of the brief as a PDF (for the preview iframe and download) or as Typst source. Same origin, so the session applies. */
export function execBriefFileUrl(
  tenderId: string,
  kind: "pdf" | "typ",
  lang: "en" | "fr",
  context: ExecBriefContext
): string {
  return `${execBriefPath(tenderId)}/${kind}?lang=${lang}&context=${encodeURIComponent(JSON.stringify(context))}`;
}

export type SanctionsList = "OFAC_SDN" | "UN" | "EU";
export type SanctionsSubject = "supplier" | "partner" | "organisation";
export type SanctionsDecision = "CLEARED" | "CONFIRMED_MATCH";

export interface SanctionsResult {
  id: string;
  checked_at: string;
  status: "POSSIBLE_MATCH" | "NO_MATCH_FOUND" | "NEEDS_REVIEW";
  lists_checked: SanctionsList[];
  list_dates: Partial<Record<SanctionsList, string>>;
  stale_lists: SanctionsList[];
  unavailable_lists: SanctionsList[];
  matches: { list: SanctionsList; entry_id: string; name: string; score: number; strength: "STRONG" | "WEAK" }[];
  decision: SanctionsDecision | null;
  note: string | null;
}

export interface SanctionsListStatus {
  list: SanctionsList;
  last_refresh: string | null;
  last_attempt: string | null;
  rows: number;
  status: "CURRENT" | "STALE" | "NOT_CONNECTED";
  error: "DOWNLOAD_FAILED" | "DOWNLOAD_DENIED" | "INVALID_FILE" | "STORE_FAILED" | "NOT_REFRESHED" | null;
}

function sanctionsPath(subject: SanctionsSubject, id: string): string {
  return `/api/bff/sanctions/${subject}/${encodeURIComponent(id)}`;
}

export function getSanctionsScreening(subject: SanctionsSubject, id: string): Promise<SanctionsResult | null> {
  return requestBff(sanctionsPath(subject, id));
}

export function screenSanctionsSubject(subject: SanctionsSubject, id: string, key: string): Promise<SanctionsResult> {
  return requestBff(sanctionsPath(subject, id), { method: "POST", headers: { "Idempotency-Key": key } });
}

export function reviewSanctionsScreening(
  subject: SanctionsSubject, id: string, key: string,
  review: { screening_id: string; decision: SanctionsDecision; note: string },
): Promise<SanctionsResult> {
  return requestBff(`${sanctionsPath(subject, id)}/review`, {
    method: "POST", headers: { "Idempotency-Key": key }, body: JSON.stringify(review),
  });
}

export function getSanctionsSources(): Promise<{ items: SanctionsListStatus[] }> {
  return requestBff("/api/bff/sources/sanctions");
}
function sectorFieldsPath(tenderId: string): string {
  return `/api/bff/tenders/${encodeURIComponent(tenderId)}/sector-fields`;
}

export async function getSectorFields(tenderId: string): Promise<{ fields: SectorFieldItem[] }> {
  return requestBff(sectorFieldsPath(tenderId));
}

export async function extractSectorFields(tenderId: string, key: string): Promise<{ fields: SectorFieldItem[] }> {
  return requestBff(`${sectorFieldsPath(tenderId)}/extract`, { method: "POST", headers: idempotent(key) });
}

export async function reviewSectorField(
  tenderId: string, fieldId: string, status: SectorFieldDecision, key: string
): Promise<SectorFieldItem> {
  return requestBff(`${sectorFieldsPath(tenderId)}/${encodeURIComponent(fieldId)}/review`, {
    method: "POST",
    headers: idempotent(key),
    body: JSON.stringify({ status }),
  });
}

export async function getSectorFieldSource(tenderId: string, fieldId: string): Promise<SectorFieldSource> {
  return requestBff(`${sectorFieldsPath(tenderId)}/${encodeURIComponent(fieldId)}/source`);
}

export function getNetwork(query: string): Promise<import("./network").NetworkGraph> {
  return requestBff(`/api/bff/network${query ? `?${query}` : ""}`);
}
export function getCountryCounts(): Promise<import("./network").CountryCounts> {
  return requestBff("/api/bff/network/countries");
}
export function getNetworkNode(id: string, query: string): Promise<import("./network").NetworkDetail> {
  return requestBff(`/api/bff/network/nodes/${encodeURIComponent(id)}${query ? `?${query}` : ""}`);
}
