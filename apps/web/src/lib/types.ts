export type Locale = "en" | "fr";

export type DemoActorKey = "ahmed" | "karim" | "admin";

export type UserRole =
  | "TECHNICAL_BID_LEAD"
  | "COMMERCIAL_LEAD"
  | "AUTHORIZED_SIGNATORY";

export interface TenantUserSummary {
  id: string;
  username: string | null;
  full_name: string;
  email: string;
  role: UserRole | string;
  has_password: boolean;
}

export interface TenantUserListResponse {
  total: number;
  users: TenantUserSummary[];
}

export interface CreateTenantUserRequest {
  username: string;
  full_name: string;
  email: string;
  role: UserRole;
  password: string;
}

export interface DemoActor {
  /** Username: a demo key or a DB user's username. */
  key: string;
  id: string;
  name: string;
  role: string;
  title: string;
}

export interface SourceCoverageItem {
  id: string;
  name: string;
  region: string;
  protocol: string;
  status: "LIVE_SEED" | "CONNECTOR_READY" | "MONITORED";
  note: string;
}

export interface DeadlineSummaryDTO {
  closing_at_utc: string | null;
  buyer_timezone: string | null;
  closing_at_buyer_tz: string | null;
  user_timezone: string;
  closing_at_user_tz: string | null;
  closing_time_published: boolean;
  timezone_published: boolean;
  deadline_status: string;
  warnings: string[];
}

export interface SupplierReadinessSummaryDTO {
  total_evaluations: number;
  compliant_count: number;
  non_compliant_count: number;
}

export interface PartnerReadinessSummaryDTO {
  total_evaluated: number;
  eligible_count: number;
}

export interface BidSectionStatusDTO {
  id: string;
  section_key: string;
  status: string;
  approved_tender_version_id: string | null;
  assigned_reviewer_id: string | null;
  missing_items: string[];
}

export interface SanctionsGateSummaryDTO {
  status: "CLEAR" | "NEEDS_REVIEW" | "BLOCKED";
  clear_count: number;
  needs_review_count: number;
  flagged_count: number;
  blocked_count: number;
}

export interface BidReadinessResponse {
  tender_id: string;
  external_ref: string;
  title: string;
  is_simulated_seed: boolean;
  seed_badge: string | null;
  current_version_number: number;
  status: string;
  deadline_summary: DeadlineSummaryDTO;
  supplier_summary: SupplierReadinessSummaryDTO;
  partner_summary: PartnerReadinessSummaryDTO;
  bid_sections: BidSectionStatusDTO[];
  missing_documents: string[];
  sanctions_gate_summary: SanctionsGateSummaryDTO;
  recommendation: "GO" | "CONDITIONAL_GO" | "BLOCKED";
}

export interface SupplierCertificateDTO {
  id: string;
  cert_code: string;
  cert_scope: string;
  issued_at: string;
  expires_at: string;
  verification_status: string;
  is_expiring_before_validity_end: boolean;
  is_verified: boolean;
}

export interface LandedCostQuoteDTO {
  id: string;
  incoterm: string;
  currency: string;
  pricing_basis: string;
  goods_value: string;
  freight_cost: string;
  insurance_cost: string;
  customs_duty: string;
  handling_inland_cost: string;
  bank_guarantee_fee: string;
  total_landed_cost: string;
  transit_days: number;
  duty_exempt: boolean;
  version: number;
}

export interface SupplierComparisonItem {
  evaluation_id: string;
  supplier_id: string;
  boq_item_id: string;
  boq_item_code: string | null;
  legal_name: string;
  supplier_role: string;
  is_direct_factory: boolean;
  origin_country: string;
  lei_or_reg_number: string | null;
  sanctions_screening_status: string;
  sanctions_checked_at: string | null;
  sanctions_source: string | null;
  compliance_status: string;
  gap_reasons: string[];
  certificates: SupplierCertificateDTO[];
  missing_certs: string[];
  expiring_certs: string[];
  landed_cost_quotes: LandedCostQuoteDTO[];
}

export interface SupplierComparisonResponse {
  tender_id: string;
  tender_version_id: string;
  version_number: number;
  closing_at_utc: string | null;
  bid_validity_days: number;
  validity_end_date: string | null;
  total_suppliers: number;
  items: SupplierComparisonItem[];
}

export interface PartnerScoreWeights {
  sector_execution: string;
  delivery_reliability: string;
  financial_capacity: string;
  compliance_maturity: string;
}

export interface PartnerDimensionInput {
  partner_id: string;
  sector_execution: string;
  delivery_reliability: string;
  financial_capacity: string;
  compliance_maturity: string;
}

export interface PartnerScoreRequest {
  weights?: PartnerScoreWeights;
  partner_inputs?: PartnerDimensionInput[];
}

export interface PartnerDimensionBreakdown {
  sector_execution: string;
  delivery_reliability: string;
  financial_capacity: string;
  compliance_maturity: string;
}

export interface PartnerScoreItem {
  rank: number;
  partner_id: string;
  legal_name: string;
  country: string;
  lei_or_reg_number: string | null;
  active_registration: boolean;
  sanctions_screening_status: string;
  has_required_license: boolean;
  tax_clearance_expires_at: string;
  eligible: boolean;
  disqualification_reasons: string[];
  weighted_score: string | null;
  dimension_scores: PartnerDimensionBreakdown | null;
  covers: string[];
  missing_gaps: string[];
}

export interface PartnerScoreResponse {
  tender_id: string;
  tender_version_id: string;
  validity_end_date: string;
  weights: Record<string, string>;
  total_partners: number;
  eligible_count: number;
  governance_notice: string;
  items: PartnerScoreItem[];
}

export type IncotermType = "EXW" | "FOB" | "CIF" | "CIP" | "DAP" | "DDP";
export type PricingBasisType = "INITIAL_ESTIMATE" | "CONFIRMED_QUOTE";

export interface LandedCostCalculateRequest {
  incoterm: IncotermType;
  currency?: string;
  pricing_basis: PricingBasisType;
  goods_value: string;
  export_freight?: string;
  marine_insurance?: string;
  customs_duty_rate?: string;
  port_handling?: string;
  inland_transport?: string;
  bank_guarantee_fee?: string;
  duty_exempt?: boolean;
  transit_days?: number;
}

export interface LandedCostBreakdown {
  goods_value: string;
  export_freight: string;
  marine_insurance: string;
  customs_duty: string;
  port_handling: string;
  inland_transport: string;
  bank_guarantee_fee: string;
  total_landed_cost: string;
}

export interface LandedCostCalculateResponse {
  tender_id: string;
  tenant_id: string;
  incoterm: IncotermType;
  currency: string;
  pricing_basis: PricingBasisType;
  duty_exempt: boolean;
  customs_duty_rate: string;
  transit_days: number;
  normalized_legs: string[];
  breakdown: LandedCostBreakdown;
}

export interface BidSectionItem {
  id: string;
  tender_id: string;
  section_key: string;
  status: string;
  approved_tender_version_id: string | null;
  assigned_reviewer_id: string | null;
  assigned_reviewer_name: string | null;
  missing_items_json: string[];
  version: number;
}

export interface BidSectionListResponse {
  tender_id: string;
  total: number;
  sections: BidSectionItem[];
}

export interface TransitionSectionRequest {
  target_status: string;
  expected_version: number;
  rationale: string;
  clear_missing_items?: boolean;
  /** Uploaded documents of the current version that prove the cleared items. Required when clearing. */
  evidence_document_ids?: string[];
}

export interface TransitionSectionResponse {
  id: string;
  tender_id: string;
  section_key: string;
  previous_status: string;
  status: string;
  version: number;
  approved_tender_version_id: string | null;
  tender_status: string;
}

export interface ClauseUpdateInput {
  clause_ref: string;
  page_number?: number;
  category?: string;
  requirement_text: string;
  verbatim_quote: string;
}

export interface AddendumIngestRequest {
  version_number?: number | null;
  addendum_ref: string;
  eforms_tags?: string[];
  required_certs?: string[];
  closing_at_utc?: string | null;
  buyer_timezone?: string | null;
  closing_time_published?: boolean;
  timezone_published?: boolean;
  enquiry_deadline_utc?: string | null;
  bid_validity_days?: number;
  official_source_url: string;
  changes_summary?: string[];
  clause_updates?: ClauseUpdateInput[];
  document_filename: string;
  document_sha256: string;
}

export interface SupplierDeltaItem {
  supplier_id: string;
  legal_name: string;
  from_status: string | null;
  to_status: string | null;
  gap_reasons: string[];
}

export interface AddendumIngestResponse {
  tender_id: string;
  tender_version_id: string;
  version_number: number;
  addendum_ref: string;
  tender_status: string;
  cancelled_reminders: number;
  re_evaluated_suppliers: SupplierDeltaItem[];
  needs_reapproval_sections: string[];
}

export interface ClauseDiffItem {
  clause_ref: string;
  change_kind: string;
  from_requirement_text: string | null;
  to_requirement_text: string | null;
  from_verbatim_quote: string | null;
  to_verbatim_quote: string | null;
  category: string;
}

export interface SectionReapprovalItem {
  section_id: string;
  section_key: string;
  status: string;
  assigned_reviewer_id: string | null;
  assigned_reviewer_name: string | null;
  version: number;
}

export interface AffectedBoqDiffItem {
  item_code: string;
  description: string;
  change_kind: string;
  from_spec?: string | null;
  to_spec?: string | null;
}

export interface DeadlineDeltaDTO {
  from_closing_at_utc?: string | null;
  to_closing_at_utc?: string | null;
  from_closing_display?: string | null;
  to_closing_display?: string | null;
  delta_days?: number | null;
  changed?: boolean;
}

export interface TenderDiffResponse {
  tender_id: string;
  from_version: number;
  to_version: number;
  eforms_tags: string[];
  clause_diffs: ClauseDiffItem[];
  affected_boq_items: AffectedBoqDiffItem[];
  supplier_compliance_deltas: SupplierDeltaItem[];
  deadline_delta: DeadlineDeltaDTO;
  needs_reapproval_sections: SectionReapprovalItem[];
}

export interface TenderClauseSearchHit {
  id: string;
  clause_ref: string;
  page_number: number;
  category: string;
  requirement_text: string;
  verification_status: string;
}

export interface TenderSearchItem {
  id: string;
  external_ref: string;
  source_portal: string;
  title: string;
  buyer_name: string;
  buyer_country: string;
  sector_code: string;
  status: string;
  is_simulated_seed: boolean;
  seed_badge: string | null;
  matching_clauses: TenderClauseSearchHit[];
}

export interface TenderSearchResponse {
  query: string;
  total: intOrNumber;
  items: TenderSearchItem[];
}

type intOrNumber = number;

export interface AuditLogItem {
  id: string;
  tenant_id: string;
  tender_id: string | null;
  actor_id: string;
  action: string;
  entity_type: string;
  entity_id: string;
  payload_json: Record<string, unknown>;
  prev_hash: string;
  record_hash: string;
  created_at: string;
}

export interface AuditLogListResponse {
  tender_id: string;
  total: number;
  events: AuditLogItem[];
}

export interface AuditVerifyResponse {
  tender_id: string;
  valid: boolean;
  event_count: number;
  latest_hash: string;
}

export interface OutboxAlertItem {
  id: string;
  tenant_id: string;
  tender_id: string | null;
  event_type: string;
  payload_json: Record<string, unknown>;
  status: string;
  scheduled_for_utc: string | null;
  created_at: string;
}

export interface TenderAlertsResponse {
  tender_id: string;
  total: number;
  alerts: OutboxAlertItem[];
  delivery?: "enabled" | "disabled";
}

export interface CreateEnquiryRequest {
  clause_id: string;
  draft_question: string;
}

export interface CreateEnquiryResponse {
  id: string;
  tender_id: string;
  clause_id: string;
  draft_question: string;
  status: string;
  requires_human_approval: boolean;
  auto_submitted: boolean;
  ai_disclosure: string;
}

export interface BlockingSectionDetail {
  section_id: string;
  section_key: string;
  status: string;
  approved_tender_version_id: string | null;
  assigned_reviewer_name: string | null;
  missing_items: string[];
}

export interface NonCompliantSupplierDetail {
  supplier_id: string;
  legal_name: string;
  compliance_status: string;
  gap_reasons: string[];
}

export interface ExportBlockedDetail {
  code: string;
  message?: string;
  current_tender_version: number;
  blocking_sections: BlockingSectionDetail[];
  missing_documents: string[];
  non_compliant_suppliers: NonCompliantSupplierDetail[];
}

export interface ExportSuccessResponse {
  tender_id: string;
  tender_version_number: number;
  submittable: true;
  package_sha256: string;
}

export interface DraftPreviewResponse {
  tender_id: string;
  tender_version_number: number;
  submittable: false;
  watermark: string;
  blocking_sections: BlockingSectionDetail[];
  missing_documents: string[];
}

export type BidExportResponse = ExportSuccessResponse | DraftPreviewResponse;

export interface TenderDiffEnvelope {
  has_addendum: boolean;
  diff: TenderDiffResponse | null;
}

// Phase B · Market Intelligence (read-only DuckDB analytics). Decimals arrive as exact strings.
export interface MarketDataScope {
  seed_badge: string | null;
  is_simulated_seed: boolean;
  source_datasets: string[];
  record_count: number;
  buyer_countries: string[];
  cpv_codes: string[];
  hs_codes: string[];
  disclaimer: string;
}

export interface MarketPeriodCovered {
  from: string | null;
  to: string | null;
  basis: string;
}

export type DemandDimension = "buyer" | "country" | "season" | "code";

export interface DemandRow {
  group_key: string;
  quantity_unit: string;
  tender_notices: number;
  quantity_requested_in_tenders: string;
  awards_with_published_quantity: number;
  quantity_proven_awarded: string;
}

export interface MarketDemandResponse {
  data_scope: MarketDataScope;
  period_covered: MarketPeriodCovered;
  definitions: Record<"quantity_requested_in_tenders" | "quantity_proven_awarded", string>;
  breakdowns: Record<DemandDimension, DemandRow[]>;
}

export interface AnalyticalInference {
  statement: string;
  is_official: false;
  method: string;
  evidence_basis: string[];
}

export interface MarketAwardRecord {
  notice_ref: string;
  title: string;
  buyer_name: string;
  buyer_country: string;
  cpv_code: string;
  hs_code: string | null;
  notice_published_on: string;
  awarded_on: string | null;
  award_status: "AWARDED" | "NO_AWARD_PUBLISHED" | "CANCELLED";
  quantity_requested: string;
  quantity_awarded: string | null;
  quantity_unit: string;
  winner_name: string | null;
  winner_country: string | null;
  awarded_value: string | null;
  currency: string | null;
  bidders_count: number | null;
  official_reasons_published: boolean;
  official_award_reason: string;
  official_exclusion_reasons: string;
  analytical_inference: AnalyticalInference | null;
  seed_badge: string | null;
}

export interface MarketCompetitor {
  winner_name: string;
  winner_country: string | null;
  wins: number;
  buyers: string[];
  awarded_value_by_currency: Record<string, string>;
}

export interface MarketAwardsResponse {
  data_scope: MarketDataScope;
  period_covered: MarketPeriodCovered;
  awards: MarketAwardRecord[];
  competitors: MarketCompetitor[];
}

export interface LivePortalNotice {
  id: string;
  portal: import("@/lib/livePortals").LivePortalId;
  external_ref: string;
  title: string;
  description?: string;
  buyer_name: string;
  country: string;
  cpv_codes: string[];
  published_on: string | null;
  deadline: string | null;
  official_url: string;
}

/** One numbered page of one portal. `error` is set when the page could not be read (SAM.gov quota). */
export interface LivePortalPageResponse {
  portal: string;
  page: number;
  page_count?: number;
  total: number;
  items: LivePortalNotice[];
  error?: "SAM_QUOTA";
  sam_available_at?: string;
}

export interface LivePortalSearchResponse {
  query: string;
  country: string;
  total_ted: number;
  total_boamp: number;
  total_worldbank: number;
  total_sam: number;
  total_ukcf: number;
  total_prozorro: number;
  total_secop: number;
  total_dncp: number;
  total_canadabuys: number;
  total_idb: number;
  checked_at_utc: string;
  items: LivePortalNotice[];
  sources: {
    ted: "ok" | "error" | "skipped";
    boamp: "ok" | "error" | "skipped";
    worldbank: "ok" | "error" | "skipped";
    sam: "ok" | "error" | "skipped";
    ukcf: "ok" | "error" | "skipped";
    prozorro: "ok" | "error" | "skipped";
    secop: "ok" | "error" | "skipped";
    dncp: "ok" | "error" | "skipped";
    canadabuys: "ok" | "error" | "skipped";
    idb: "ok" | "error" | "skipped";
  };
  source_reasons?: { sam?: string };
  /** ISO time SAM.gov calls resume, while its daily quota pause is active. */
  sam_available_at?: string;
}

export interface ProductTenderItem {
  id: string;
  external_ref: string;
  source_portal: string;
  title: string;
  buyer_name: string;
  buyer_country: string;
  notice_status: string;
  is_simulated_seed: boolean;
  closing_at_utc: string | null;
  official_source_url: string | null;
  matched_on: Array<"HS" | "CPV" | "TEXT">;
  hs_codes: string[];
}

export interface ProductSupplierItem {
  id: string;
  legal_name: string;
  supplier_role: string;
  origin_country: string;
  sanctions_screening_status: string;
  is_simulated_seed: boolean;
  hs_codes: string[];
}

export interface ProductSearchResponse {
  query: string;
  hs_code: string | null;
  sector_id: string | null;
  as_of: string;
  tenders: ProductTenderItem[];
  suppliers: ProductSupplierItem[];
}

export interface AskGroundedResponse {
  question: string;
  extracted_query: string;
  extracted_country: string;
  extracted_sector?: string | null;
  /** The filters the search ran with, written by code. */
  applied_filters?: string;
  answer: string;
  grounding_status:
    | "VERIFIED_AGAINST_QUOTES"
    | "DETERMINISTIC_FALLBACK"
    | "NO_MATCHING_NOTICES";
  cited_refs: string[];
  rejected_ungrounded_refs: string[];
  provider: string;
  ai_disclosure: string;
  notices: LivePortalNotice[];
}

export interface LiveMarketAwardItem {
  id: string;
  portal: "TED_EU" | "WORLD_BANK" | "AUSTENDER_AU";
  notice_ref: string;
  title: string;
  buyer_name: string;
  country: string;
  winner_name: string | null;
  awarded_value: string | null;
  /** ISO 4217, where the feed publishes it. */
  currency?: string | null;
  published_on: string | null;
  official_url: string;
  reason_disclosure: string;
}

export interface LiveMarketAwardsResponse {
  query: string;
  total: number;
  items: LiveMarketAwardItem[];
}

export interface AiWorkerHealthResponse {
  ai_worker: {
    status: string;
    provider?: string;
  };
}

export interface AiHsMatchRequest {
  document_version_id: string;
  page_number: number;
  clause_ref: string;
  verbatim_quote: string;
  source_text?: string;
}

export interface AiHsMatchResponse {
  document_version_id: string;
  page_number: number;
  clause_ref: string;
  verbatim_quote: string;
  proposed_hs_code: string | null;
  proposed_cpv_code: string | null;
  rationale: string;
  confidence: number;
  verification_status: "VERIFIED" | "NEEDS_REVIEW";
  guardrail_reason: string | null;
  ai_disclosure: string;
}

export interface AiTranslateRequest {
  text: string;
  source_lang: "EN" | "FR" | "AR";
  target_lang: "EN" | "FR" | "AR";
  clause_refs?: string[];
}

export interface AiTranslateResponse {
  source_lang: "EN" | "FR" | "AR";
  target_lang: "EN" | "FR" | "AR";
  translated_text: string;
  preserved_clause_refs: string[];
  ai_disclosure: string;
}

export interface AiExtractClausesRequest {
  document_version_id: string;
  source_pages: Record<number, string>;
}

export interface AiExtractedClauseItem {
  document_version_id: string;
  page_number: number;
  clause_ref: string;
  category: string;
  requirement_text: string;
  verbatim_quote: string;
  confidence: number;
  verification_status: "VERIFIED" | "NEEDS_REVIEW";
  guardrail_reason: string | null;
  ai_disclosure: string;
}

export interface AiExtractClausesResponse {
  document_version_id: string;
  clauses: AiExtractedClauseItem[];
  provider: string;
  ai_disclosure: string;
}

export interface TenderSummaryItem {
  id: string;
  external_ref: string;
  source_portal: string;
  title: string;
  buyer_name: string;
  buyer_country: string;
  sector_code: string;
  status: string;
  is_simulated_seed: boolean;
  seed_badge: string | null;
  closing_at_utc?: string | null;
  closing_time_published?: boolean;
  buyer_timezone?: string | null;
  notice_status: NoticeStatus;
  /** Last successful check against the official source; null means never checked. */
  last_checked_at: string | null;
  award: TenderAwardSummary | null;
  /** Set while the tender is removed from the list. */
  archived_at: string | null;
}

export interface TenderArchiveResponse {
  tender_id: string;
  archived_at: string | null;
}

/** A reminder still queued for the current version; kind separates the closing and the enquiry deadline. */
export interface ScheduledReminder {
  kind: "CLOSING" | "ENQUIRY";
  scheduled_for_utc: string;
}

export interface TenderRemindersResponse {
  /** Days before each deadline, sorted from the largest. */
  lead_days: number[];
  scheduled: ScheduledReminder[];
}

/** Figures computed from imported tenders and official award records only; never simulated data. */
export interface ImportedAnalyticsScope {
  /** Earliest dated fact of the figures (closing or award date), or null when nothing is dated. */
  from: string | null;
  to: string | null;
  tender_count: number;
  award_count: number;
  sources: string[];
}

/** Competitor share of imported official awards. Shares are exact decimals from 0 to 1, as strings. */
export interface MarketShareWinner {
  winner: string;
  award_count: number;
  count_share: string;
  valued_count: number;
  /** Per currency. A currency is never added to or compared with another. */
  value_share_by_currency: Record<string, string>;
}

export interface MarketShareResponse {
  dataset: "IMPORTED";
  scope: {
    buyer: string | null;
    cpv_division: string | null;
    country: string | null;
    from: string | null;
    to: string | null;
    record_count: number;
    unnamed_count: number;
    sources: string[];
  };
  winners: MarketShareWinner[];
}

export type SignalDecision = "CONFIRMED" | "DISMISSED";

export interface SignalReviewItem {
  signal_source: string;
  signal_id: string;
  status: SignalDecision;
  note: string | null;
  reviewed_by: string;
  reviewed_by_name: string | null;
  reviewed_at: string;
}

export interface SignalReviewsResponse {
  items: SignalReviewItem[];
}

export interface ImportedAnalyticsResponse {
  dataset: "IMPORTED";
  scope: ImportedAnalyticsScope;
  demand_by_buyer: { buyer: string; country: string; tender_count: number }[];
  demand_by_country: { country: string; tender_count: number }[];
  demand_by_month: { month: string; tender_count: number }[];
  undated_tender_count: number;
  /** Quantity range per item and unit; decimals arrive as strings. */
  quantity_ranges: { item: string; unit: string; minimum: string; median: string; maximum: string; sample_size: number }[];
  requested_vs_awarded: {
    unit: string;
    requested_total: string;
    requested_count: number;
    awarded_total: string;
    awarded_count: number;
  }[];
  competitors: { winner: string; award_count: number; awarded_value_by_currency: Record<string, string> }[];
}

export type SupplierType = "FACTORY" | "TRADER" | "AGENT";
export type FactStatus = "VERIFIED" | "TO_CONFIRM";

export interface QualificationDocument {
  id: string;
  doc_type: string;
  issuer: string;
  issued_on: string;
  expires_on: string;
  factory_scope: string;
  product_scope: string;
  verified: boolean;
  verified_at: string | null;
  expired: boolean;
}

/** A supplier's reusable qualification file. Each fact carries its own VERIFIED or TO_CONFIRM status. */
export interface QualificationFile {
  supplier_id: string;
  legal_name: string;
  supplier_type: SupplierType | null;
  documents_status: FactStatus;
  capacity_status: FactStatus;
  quantity_status: FactStatus;
  lead_time_status: FactStatus;
  documents: QualificationDocument[];
}

export interface ConsortiumRequirement {
  item: string;
  certificates: string[];
  covered_by: string[];
  missing: boolean;
}

export interface ConsortiumCoverageResponse {
  tender_id: string;
  partners: string[];
  requirements: ConsortiumRequirement[];
  missing_count: number;
}

/** The live-portal search a saved search repeats; countries empty means all countries. */
export interface SavedSearchQuery {
  q: string;
  countries: string[];
  sector: string | null;
}

export interface SavedSearch {
  id: string;
  name: string;
  query: SavedSearchQuery;
  created_at: string;
  last_run_at: string | null;
  /** Open notices the last run matched; null before the first run. */
  last_match_count: number | null;
}

export interface SavedSearchListResponse {
  total: number;
  items: SavedSearch[];
}

export type RoutingChannel = "SLACK" | "TEAMS";

/** connection is CONNECTED, NOT_CONNECTED or URL_HOST_NOT_ALLOWED; the webhook address is never sent to the browser. */
export interface RoutingRule {
  id: string;
  saved_search_id: string;
  channel: RoutingChannel;
  label: string;
  webhook_env_key: string;
  active: boolean;
  created_at: string;
  connection: "CONNECTED" | "NOT_CONNECTED" | "URL_HOST_NOT_ALLOWED";
  last_status: string | null;
  last_error: string | null;
  last_routed_at: string | null;
}

export interface RoutingRuleListResponse {
  total: number;
  items: RoutingRule[];
}

export type NoticeStatus = "OPEN" | "CANCELLED" | "AWARDED" | "CLOSED";

/** Award facts linked to a tender, as published; absent facts stay null. */
export interface TenderAwardSummary {
  notice_ref: string;
  winner_name: string | null;
  awarded_value: string | null;
  currency: string | null;
  awarded_on: string | null;
}

export interface DeliveryPlace {
  country: string | null;
  city: string | null;
  postal_code: string | null;
  nuts: string | null;
}

export interface ItemCitation {
  document_version_id: string;
  page: number;
  clause_ref: string;
  verbatim_quote: string;
}

export interface CitedValue {
  value: string;
  citation: ItemCitation | null;
  verification_status: "VERIFIED" | "NEEDS_REVIEW";
}

export interface ItemHsProposal {
  hs_code: string | null;
  cpv_code: string | null;
  confidence: string;
  verbatim_quote: string;
  quote_verified: boolean;
  rationale: string;
  matched_because: string[];
  missing_for_compliance: string[];
  provider: string;
}

export interface ItemSupplierCompliance {
  supplier_id: string;
  legal_name: string;
  status: "COMPLIANT" | "NON_COMPLIANT" | "NEEDS_REVIEW" | "NOT_ASSESSED";
  certificate_gaps: string[];
  unevidenced_specifications: string[];
}

export interface TenderItem {
  id: string;
  item_code: string;
  source: "SEED" | "OFFICIAL_NOTICE" | "PLACEHOLDER" | "DOCUMENT";
  description: string;
  quantity: string | null;
  unit: string | null;
  cpv_code: string | null;
  hs_code: string | null;
  /** Who gave the HS code. AI_SUGGESTED always needs review. */
  hs_source: HsSource;
  match_status: string;
  verification_status: string;
  required_certs: string[];
  fields: Partial<Record<"description" | "quantity" | "unit", CitedValue>>;
  specifications: CitedValue[];
  certificates: CitedValue[];
  hs: ItemHsProposal | null;
  document_id: string | null;
  confirmed_at: string | null;
  confirmed_by_name: string | null;
  compliance: ItemSupplierCompliance[];
}

export interface TenderItemsResponse {
  tender_id: string;
  tender_version_id: string;
  version_number: number;
  delivery_place: DeliveryPlace[] | null;
  documents: Array<{ id: string; filename: string; sha256: string; document_version_id: string; text_source: "TEXT" | "OCR" }>;
  items: TenderItem[];
}

export interface DocumentUploadResult {
  document_id: string;
  filename: string;
  sha256: string;
  items_created: number;
  already_extracted: boolean;
  provider: string | null;
}

export interface TenderDetail extends TenderSummaryItem {
  delivery_place: DeliveryPlace[] | null;
  official_source_url: string | null;
  award_notice_url: string | null;
}

export interface TenderListResponse {
  total: number;
  items: TenderSummaryItem[];
}

export interface ImportLiveTenderResponse {
  tender_id: string;
  external_ref: string;
  created: boolean;
  clauses_imported: number;
  is_simulated_seed: boolean;
  /** The tender was already in the list; it is re-checked against the official source. */
  already_imported: boolean;
  ai_provider?: string;
}

export interface AddSupplierRequest {
  legal_name: string;
  supplier_role: "FACTORY" | "TRADER" | "AGENT";
  origin_country: string;
  lei_or_reg_number?: string;
  sanctions_screening_status?: "CLEAR" | "NEEDS_REVIEW" | "FLAGGED" | "BLOCKED";
  cert_codes: string[];
  cert_expires_at?: string;
}

export interface AddSupplierResponse {
  supplier_id: string;
  evaluation_id: string;
  compliance_status: string;
  gap_reasons: string[];
}

// ---- Bid file (services/core-api/app/modules/bid_file/schemas.py). Decimals arrive as strings. ----

export type BidDecisionValue = "BID" | "NO_BID";
export type Incoterm = "EXW" | "FOB" | "CIF" | "CIP" | "DAP" | "DDP";

export interface BidDecisionItem {
  id: string;
  decision: BidDecisionValue;
  rationale: string;
  decided_by: string;
  decided_at: string;
  supplier_id: string | null;
}

/** A reason keeping a checklist line open. `code` is translated as bidFile.reason.<code>; `params` fill its {placeholders}. */
export interface ChecklistReason {
  code: string;
  params: Record<string, string>;
}

export interface ChecklistItem {
  key: string;
  /** Translation key for the line's label. */
  label_key: string;
  done: boolean;
  reasons: ChecklistReason[];
}

/** Stored clause status, straight from extraction: VERIFIED only when its quote was found in the document. */
export type ClauseVerificationStatus = "VERIFIED" | "NEEDS_REVIEW";

export interface ClauseCardItem {
  clause_ref: string;
  page: number;
  text: string;
  verification_status: ClauseVerificationStatus;
}

export interface BidCardResponse {
  tender_id: string;
  latest_decision: BidDecisionItem | null;
  decision_required: boolean;
  checklist: ChecklistItem[];
  sections_total: number;
  sections_unapproved: number;
  clauses_unverified: number;
  quotes_recorded: number;
  mandatory_conditions: ClauseCardItem[];
  evaluation_criteria: ClauseCardItem[];
  required_forms: ClauseCardItem[];
  other_requirements: ClauseCardItem[];
}

/** A quote is an ESTIMATE until the supplier's written quote is checked and named by quote_ref. */
export type QuoteBasis = "ESTIMATE" | "CONFIRMED";

export interface RfqItem {
  id: string;
  tender_id: string;
  supplier_id: string;
  legal_name: string;
  created_at: string;
}

export interface QuoteItem {
  id: string;
  rfq_id: string;
  unit_price: string;
  quantity: string;
  currency: string;
  incoterm: Incoterm;
  valid_until: string;
  received_at: string;
  basis: QuoteBasis;
  quote_ref: string | null;
}

export interface QuoteListItem extends QuoteItem {
  supplier_name: string;
}

export interface RankedQuoteItem {
  quote_id: string;
  legal_name: string;
  currency: string;
  basis: QuoteBasis;
  goods_value_base: string | null;
  expired: boolean;
  rank: number | null;
  note: string;
}

export interface RateUsedItem {
  currency: string;
  rate_to_base: string;
  source: "BASE" | "USER_ENTERED";
}

export interface CompareQuotesResponse {
  tender_id: string;
  base_currency: string;
  rates_used: RateUsedItem[];
  quotes: RankedQuoteItem[];
  scope: string;
}

export interface AddendumItem {
  version_id: string;
  version_number: number;
  addendum_ref: string | null;
  published_at: string;
  change_summary: string[];
}

/** One draft per envelope. Values not recorded read "[to be provided: ...]"; nothing is invented. */
export interface EnvelopeDraftItem {
  envelope: BidPackageEnvelope;
  label: string;
  text: string;
}

export interface BidDraftResponse {
  tender_id: string;
  drafts: EnvelopeDraftItem[];
}

export type BidPackageEnvelope = "TECHNICAL" | "FINANCIAL" | "ADMINISTRATIVE" | "BUYER_FORMS";
export type GuaranteeKind = "BID_BOND" | "PERFORMANCE" | "ADVANCE_PAYMENT" | "OTHER";
export type GuaranteeStatus = "REQUIRED" | "REQUESTED" | "RECEIVED";

export interface GuaranteeItem {
  id: string;
  kind: GuaranteeKind;
  amount: string | null;
  currency: string | null;
  issuer: string | null;
  expires_on: string | null;
  status: GuaranteeStatus;
  clause_id: string | null;
  recorded_by: string;
  recorded_at: string;
}

export interface GuaranteeRequest {
  kind: GuaranteeKind;
  amount: string | null;
  currency: string | null;
  issuer: string | null;
  expires_on: string | null;
  status: GuaranteeStatus;
  clause_id: string | null;
}

export interface PackageFileItem {
  id: string;
  envelope: BidPackageEnvelope;
  position: number;
  file_name: string;
  file_format: string;
  needs_signature: boolean;
  signed_by: string | null;
  signed_on: string | null;
  recorded_by: string;
  recorded_at: string;
}

export interface PackageFileRequest {
  envelope: BidPackageEnvelope;
  position: number;
  file_name: string;
  file_format: string;
  needs_signature: boolean;
  signed_by: string | null;
  signed_on: string | null;
}

export interface PackageRulesItem {
  allowed_formats: string[] | null;
  required_order: string[] | null;
  source_clause_id: string | null;
  entered_by: string;
}

export interface BidPackageResponse {
  tender_id: string;
  guarantees: GuaranteeItem[];
  package_files: PackageFileItem[];
  rules: PackageRulesItem | null;
}

export interface DeletedItem {
  id: string;
  deleted: boolean;
}

/** Row of the readiness enquiries list (GET .../enquiries). */
export interface EnquiryDraftItem {
  id: string;
  tender_id: string;
  clause_id: string;
  clause_ref: string | null;
  draft_question: string;
  status: string;
  official_reply: string | null;
  requires_human_approval: boolean;
  auto_submitted: boolean;
  ai_disclosure: string;
}

export interface EnquiryReplyItem {
  id: string;
  clause_id: string;
  status: string;
  official_reply: string | null;
  addendum_version_id: string | null;
  reply_recorded_at: string | null;
}

// ---- Shipping and requirements (shipping_requirements/schemas.py) ----

export type SupplyBasis = "ESTIMATE" | "CONFIRMED";
export type CostKind = "FREIGHT" | "INSURANCE" | "DUTY" | "HANDLING" | "INLAND" | "BANK_FEE" | "OTHER";
export type OriginStatus = "ELIGIBLE" | "NOT_ELIGIBLE" | "NOT_PUBLISHED";
export type RequirementStatus = "MET" | "OPEN" | "NOT_APPLICABLE";

export type HsSource = "OFFICIAL_NOTICE" | "ENTERED" | "AI_SUGGESTED" | "CONFIRMED" | "UNKNOWN";
export type CostLineSource = "ENTERED" | "QUOTE" | "TARIFF_SOURCE";

export interface CostLineItem {
  kind: CostKind;
  amount: string;
  note: string | null;
  source: CostLineSource;
}

export type RouteMode = "SEA" | "AIR" | "ROAD" | "RAIL";
export type CustomsTreatment = "EXEMPT" | "PREFERENTIAL" | "STANDARD" | "UNKNOWN";

export interface RouteLegItem {
  seq: number;
  from_point: string;
  to_point: string;
  mode: RouteMode;
  transit_days: number;
  clearance_days: number | null;
  storage_days: number | null;
  distance_km: string | null;
  note: string | null;
}

export interface UpdateSupplyRouteRequest {
  customs_treatment: CustomsTreatment;
  treatment_source: string | null;
  legs: Array<{
    from_point: string;
    to_point: string;
    mode: RouteMode;
    transit_days: number;
    clearance_days: number | null;
    storage_days: number | null;
    distance_km: string | null;
    note: string | null;
  }>;
}

export interface SupplyOptionItem {
  id: string;
  label: string;
  origin_country: string;
  currency: string;
  basis: SupplyBasis;
  quote_ref: string | null;
  ship_on: string | null;
  transit_days: number | null;
  arrival_on: string | null;
  cost_lines: CostLineItem[];
  created_at: string;
  customs_treatment: CustomsTreatment;
  treatment_source: string | null;
  route_legs: RouteLegItem[];
}

/** A reason is a stable code plus its values; the screen words it in EN or FR. */
export interface ReasonItem {
  code: string;
  params: Record<string, string | number | string[]>;
}

export interface RankedSupplyOptionItem {
  option: SupplyOptionItem;
  /** Null when the cost lines cannot be summed in one currency; landed_total_reason then gives the code. */
  landed_total: string | null;
  landed_total_currency: string | null;
  landed_total_reason: ReasonItem | null;
  origin_status: OriginStatus;
  arrival_on: string | null;
  arrives_before_required: boolean | null;
  rank: number | null;
  door_to_door_days: number | null;
  exit_point: string | null;
  entry_point: string | null;
  customs_treatment: CustomsTreatment;
  total_distance_km: string | null;
  reasons: ReasonItem[];
}

export interface SupplyOptionsResponse {
  tender_id: string;
  required_by: string | null;
  options: RankedSupplyOptionItem[];
  duty_scope: string;
}

export interface OriginEligibilityItem {
  country: string;
  eligible: boolean;
  source_note: string;
  recorded_at: string;
}

export interface RequirementItem {
  id: string;
  label: string;
  status: RequirementStatus;
  official_url: string | null;
  last_checked_on: string | null;
  needs_review: boolean;
}

export interface RequirementsResponse {
  tender_id: string;
  items: RequirementItem[];
}

// ---- Document history (document_history/schemas.py) ----

export interface DocumentVersionItem {
  id: string;
  document_name: string;
  version_number: number;
  sha256: string;
  source: string;
  change_note: string;
  has_text: boolean;
  /** OCR when the text was read from a scan or image: check it against the original. */
  text_source: "TEXT" | "OCR";
  is_current: boolean;
  recorded_at: string;
  /** The uploaded file this version came from; null for a version recorded without a file. */
  file_document_id: string | null;
}

export interface DocumentVersionListResponse {
  tender_id: string;
  versions: DocumentVersionItem[];
}

export interface DocumentDiffLine {
  op: "SAME" | "ADDED" | "REMOVED";
  text: string;
}

export interface CompareDocumentVersionsResponse {
  tender_id: string;
  document_name: string;
  from_version: DocumentVersionItem;
  to_version: DocumentVersionItem;
  content_changed: boolean;
  added: number;
  removed: number;
  lines: DocumentDiffLine[];
}

export interface MakeCurrentResponse {
  version: DocumentVersionItem;
  reapproval_required_sections: string[];
}

export interface AssignReviewerResponse {
  section_key: string;
  assigned_reviewer_id: string;
}

// ---- Private tenders (private_requests/schemas.py) ----

export interface PrivateItemInput {
  description: string;
  quantity: string | null;
  unit: string | null;
}

export interface CreatePrivateTenderRequest {
  title: string;
  buyer_name: string;
  buyer_country: string;
  sector_code: string;
  closing_at_utc?: string | null;
  closing_time_published?: boolean;
  buyer_timezone?: string | null;
  items?: PrivateItemInput[];
}

export interface PrivateTenderItem {
  tender_id: string;
  external_ref: string;
  title: string;
  source_portal: string;
  status: string;
  created_at: string;
}

/** A passage retrieved for a question. Citations can only point at these. */
export interface AskSource {
  chunk_id: string;
  document_id: string;
  document_name: string;
  page: number;
  clause_ref: string | null;
  text: string;
}

export interface AskClaim {
  text: string;
  citations: { chunk_id: string; quote: string }[];
}

/** A grounded answer. Every claim has passed the server's verifier; "I don't know" is status ABSTAINED. */
export interface AskDocumentsResponse {
  answer_id: string;
  status: "ANSWERED" | "PARTIAL" | "ABSTAINED";
  answer: string;
  claims: AskClaim[];
  unanswered: string[];
  sources: AskSource[];
  searched: string;
  tender_version_id: string;
  verified_count: number;
  dropped_count: number;
  answered_by: string | null;
  embedding_status: "EMBEDDED" | "FTS_ONLY";
  ai_disclosure: string;
}

export interface ConfirmAnswerResponse {
  answer_id: string;
  status: "CONFIRMED";
  confirmed_by: string;
}

export type DeadlineKind = "CLOSING" | "ENQUIRY" | "SITE_VISIT" | "OTHER";

/** One AI-proposed bid input. Stays NEEDS_REVIEW until a person confirms it; its quote is the only evidence. */
export interface BidInputItem {
  item_key: string;
  text: string;
  citations: { chunk_id: string; quote: string }[];
  kind: DeadlineKind | null;
  date_text: string | null;
  verification_status: "NEEDS_REVIEW" | "CONFIRMED";
  confirmed_by: string | null;
}

/** Proposed bid inputs of one tender version, after verification. Nothing here feeds the bid card. */
export interface BidInputsResponse {
  extraction_id: string;
  tender_version_id: string;
  provider: string;
  created_at: string;
  created_by: string;
  kept_count: number;
  dropped_count: number;
  mandatory_conditions: BidInputItem[];
  evaluation_criteria: BidInputItem[];
  required_forms: BidInputItem[];
  deadlines: BidInputItem[];
  sources: AskSource[];
  ai_disclosure: string;
}

export interface ConfirmBidInputResponse {
  extraction_id: string;
  item_key: string;
  verification_status: "CONFIRMED";
  confirmed_by: string;
}

// Company dossier, GLEIF imports and bid outcomes (organisations module).
export type OrganisationKind = "OWN" | "SUPPLIER" | "PARTNER" | "BUYER" | "COMPETITOR";
export type FactSource = "GLEIF" | "UPLOAD" | "CYRKIL" | "ENTERED";
export type FactStatusCode = "VERIFIED" | "NEEDS_REVIEW";
export type EnteredFactSource = "ENTERED" | "UPLOAD";
export type FactKind =
  | "LEGAL_NAME"
  | "LEI"
  | "REGISTRY_NUMBER"
  | "COUNTRY"
  | "ADDRESS"
  | "ENTITY_STATUS"
  | "REGISTRATION_STATUS"
  | "RENEWAL_DATE"
  | "CERTIFICATE"
  | "PAST_AWARD"
  | "CAPACITY"
  | "DOCUMENT"
  | "OTHER";
export type BidOutcomeCode = "WON" | "LOST" | "NO_AWARD";

export interface OrganisationListItem {
  id: string;
  kind: OrganisationKind;
  name: string | null;
  country: string | null;
  lei: string | null;
  linked: boolean;
}

export interface OrganisationListResponse {
  items: OrganisationListItem[];
}

export interface DocumentRef {
  id: string;
  document_name: string;
  version_number: number;
  sha256: string;
  tender_id: string;
  tender_title: string | null;
}

export interface OrganisationFact {
  id: string;
  kind: string;
  value: string;
  source: FactSource;
  source_ref: string | null;
  source_url: string | null;
  checked_on: string;
  status: FactStatusCode;
  recorded_by_name: string | null;
  recorded_at: string;
  confirmed_by_name: string | null;
  confirmed_at: string | null;
  document: DocumentRef | null;
}

export interface DerivedFact {
  kind: string;
  value: string | null;
  source: "CYRKIL";
  source_ref: string | null;
  source_url: string | null;
  checked_on: string | null;
  status: FactStatusCode;
  match: "EXACT" | "POSSIBLE" | null;
  details: Record<string, string | null>;
}

export interface OrganisationDossier {
  id: string;
  kind: OrganisationKind;
  name: string | null;
  country: string | null;
  lei: string | null;
  linked: boolean;
  facts: OrganisationFact[];
  derived: DerivedFact[];
}

export interface CreateOrganisationRequest {
  kind: OrganisationKind;
  display_name: string | null;
  country: string | null;
  lei: string | null;
  supplier_id: string | null;
  partner_id: string | null;
  buyer_id: string | null;
}

export interface AddOrganisationFactRequest {
  kind: FactKind;
  value: string;
  source: EnteredFactSource;
  document_version_id: string | null;
  source_url: string | null;
  checked_on: string | null;
}

export interface GleifSearchItem {
  lei: string;
  name: string;
}

export interface GleifSearchResponse {
  items: GleifSearchItem[];
}

export interface GleifImportRequest {
  lei: string;
  kind: OrganisationKind;
  organisation_id: string | null;
}

export interface EvidenceDocumentItem {
  id: string;
  document_name: string;
  version_number: number;
  sha256: string;
  tender_id: string;
  tender_title: string | null;
  is_current: boolean;
  recorded_at: string;
}

export interface EvidenceDocumentListResponse {
  items: EvidenceDocumentItem[];
}

export interface BidOutcomeSuggestion {
  outcome: BidOutcomeCode;
  match_kind: "EXACT" | "POSSIBLE" | null;
  matched_name: string | null;
}

export interface BidOutcomeConfirmed {
  outcome: BidOutcomeCode;
  suggested: boolean;
  confirmed_by_name: string | null;
  confirmed_at: string | null;
}

export interface BidOutcomeItem {
  tender_id: string;
  title: string;
  buyer_name: string;
  buyer_country: string;
  cpv_code: string;
  award_record_id: string;
  winner_name: string | null;
  awarded_on: string | null;
  suggestion: BidOutcomeSuggestion | null;
  confirmed: BidOutcomeConfirmed | null;
}

export interface WinRateItem {
  key: string;
  wins: number;
  confirmed: number;
  /** Decimal as text, e.g. "0.3333". Null until there are enough wins plus losses. NO_AWARD is not counted. */
  rate: string | null;
  enough: boolean;
}

export interface BidOutcomesResponse {
  items: BidOutcomeItem[];
  own_company: boolean;
  win_rates: Record<"buyer" | "cpv_division" | "country", WinRateItem[]>;
}

// Executive brief (core-api /api/v1/tenders/{id}/exec-brief). Text is never sent: bullets carry a code and params.
export type ExecBriefStatus = "DRAFT" | "APPROVED" | "NEEDS_REAPPROVAL";
export type ExecBriefQuadrant = "STRENGTH" | "WEAKNESS" | "OPPORTUNITY" | "THREAT";

export interface ExecBriefCitation {
  kind: string;
  ref_id: string;
  label: string;
  page: number | null;
  quote: string | null;
}

export interface ExecBriefBullet {
  id: string;
  quadrant: ExecBriefQuadrant;
  code: string;
  params: Record<string, string | number>;
  citation: ExecBriefCitation;
  status: "VERIFIED" | "NEEDS_REVIEW";
}

export interface ExecBriefHidden {
  code: string;
  ref_id: string;
  reason: string;
  by: string;
  at: string;
}

export interface ExecBriefAdded {
  quadrant: ExecBriefQuadrant;
  text: string;
  citation_ref: string;
  by: string;
  at: string;
}

export interface ExecBriefCompliance {
  clause_id: string;
  clause_ref: string;
  page: number;
  requirement: string;
  status: "MET" | "GAP" | "NEEDS_EVIDENCE";
  evidence: { id: string; label: string; expires_on: string } | null;
  stale: boolean;
}

export interface ExecBriefDocument {
  group: "NOTICE" | "CERTIFICATE";
  id: string;
  label: string;
  status: "VERIFIED" | "NEEDS_REVIEW";
  date: string | null;
}

export interface ExecBriefResponse {
  tender_id: string;
  status: ExecBriefStatus;
  input_hash: string;
  method: Record<string, number>;
  summary: {
    decision: "BID" | "NO_BID" | null;
    decision_id: string | null;
    open_items: { key: string; label_key: string }[];
    closing_utc: string | null;
    buyer_timezone: string | null;
    closing_time_published: boolean;
    version_number: number;
    sanctions_status: string | null;
  };
  swot: ExecBriefBullet[];
  hidden: ExecBriefHidden[];
  added: ExecBriefAdded[];
  compliance: ExecBriefCompliance[];
  documents: ExecBriefDocument[];
  confirmed_sector_fields: (SectorFieldItem & { status: "CONFIRMED"; document_name: string })[];
  sign_off: {
    approved_by_name: string | null;
    approved_at: string | null;
    document_version_id: string | null;
    input_hash: string | null;
  };
}

/** What the browser knows and the database does not: the registry's coverage for the tender's country, and the
 * countries of confirmed early signals. Sent with every brief call; the brief hashes it as an input. */
export interface ExecBriefContext {
  registry: { coverage: "NATIONAL" | "PARTIAL" | "NONE" | null; sources: string[] };
  signal_countries: { signal_id: string; country: string }[];
}

export interface ExecBriefApproveResponse {
  status: ExecBriefStatus;
  approved_by_name: string;
  approved_at: string;
  document_version_id: string;
  input_hash: string;
}

export type SectorFieldKind = "POWER_MW" | "VOLTAGE_KV" | "FLOW_M3H" | "HEAD_M" | "QUANTITY_TONNES" | "UNITS_COUNT";
export type SectorFieldDecision = "CONFIRMED" | "REJECTED";

export interface SectorFieldItem {
  id: string;
  document_version_id: string;
  field: SectorFieldKind;
  value: string;
  unit: string;
  page: number;
  verbatim_quote: string;
  status: "NEEDS_REVIEW" | SectorFieldDecision;
  confirmed_by: string | null;
  confirmed_at: string | null;
}

export interface SectorFieldSource {
  document_name: string;
  page: number;
  text: string;
}
