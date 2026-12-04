// Input of the executive brief renders (POST /api/bff/reports/brief/*). Mirrors core-api's BriefDocument.
// Types only, so the browser bundle stays free of server code.

export type BriefLanguage = "en" | "fr";
export type BriefStatus = "DRAFT" | "APPROVED" | "NEEDS_REAPPROVAL";
export type BriefDecision = "BID" | "NO_BID";
export type BriefComplianceStatus = "MET" | "GAP" | "NEEDS_EVIDENCE";
export type BriefReferenceKind = "DOCUMENT" | "FACT" | "AWARD" | "CLAUSE";

export interface BriefCover {
  tender_ref: string;
  title: string;
  buyer: string;
  country: string;
  closing_utc: string | null;
  buyer_timezone: string | null;
  closing_time_published: boolean;
  local_timezone: string | null;
  decision: BriefDecision | null;
  status: BriefStatus;
  approved_by: string | null;
  approved_at: string | null;
}

export interface BriefRefText {
  text: string;
  ref: string;
}

export interface BriefComplianceRow {
  clause_ref: string;
  page: number | null;
  requirement: string;
  status: BriefComplianceStatus;
  evidence_ref: string | null;
}

export interface BriefBar {
  label: string;
  /** Decimal string, never a number: amounts stay exact. */
  value: string;
}

export interface BriefChart {
  title: string;
  unit: string;
  currency: string | null;
  bars: BriefBar[];
}

export interface BriefReference {
  ref: string;
  kind: BriefReferenceKind;
  label: string;
  page: number | null;
  quote: string | null;
  source_url: string | null;
  sha256: string | null;
}

export interface ExecutiveBrief {
  cover: BriefCover;
  swot: {
    strengths: BriefRefText[];
    weaknesses: BriefRefText[];
    opportunities: BriefRefText[];
    threats: BriefRefText[];
  };
  compliance: BriefComplianceRow[];
  /** At most three. */
  charts: BriefChart[];
  references: BriefReference[];
  language: BriefLanguage;
  generated_by?: "Rules, no AI model";
}
