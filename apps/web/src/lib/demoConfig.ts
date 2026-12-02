import type {
  AddendumIngestRequest,
  DemoActor,
  DemoActorKey,
  SourceCoverageItem,
} from "@/lib/types";

export const DEFAULT_TENDER_ID = "33333333-3333-4333-8333-333333333301";
export const DEFAULT_CLAUSE_ID = "66666666-6666-4666-8666-666666666602";
export const DEFAULT_TENANT_ID = "11111111-1111-4111-8111-111111111101";

export const ACTOR_COOKIE_NAME = "cyrkil_demo_actor";

export const DEMO_ACTORS: Record<DemoActorKey, DemoActor> = {
  claire: {
    key: "claire",
    id: "11111111-1111-4111-8111-000000000001",
    name: "Claire Moreau",
    role: "TECHNICAL_BID_LEAD",
    title: "Technical Bid Lead",
  },
  karim: {
    key: "karim",
    id: "11111111-1111-4111-8111-000000000002",
    name: "Karim Benali",
    role: "COMMERCIAL_LEAD",
    title: "Commercial Lead",
  },
  jeanluc: {
    key: "jeanluc",
    id: "11111111-1111-4111-8111-000000000003",
    name: "Jean-Luc Martin",
    role: "AUTHORIZED_SIGNATORY",
    title: "Authorized Signatory",
  },
};

export const DEFAULT_DEMO_ACTOR: DemoActor = DEMO_ACTORS.claire;

export const SOURCE_COVERAGE: SourceCoverageItem[] = [
  {
    id: "ted",
    name: "TED (EU)",
    region: "European Union",
    protocol: "eForms XML / REST v3",
    status: "LIVE_SEED",
    note: "Active tender TED-2026-418920 & Corrigendum COR1",
  },
  {
    id: "boamp",
    name: "BOAMP (France)",
    region: "France",
    protocol: "OpenDataSoft API v2.1",
    status: "CONNECTOR_READY",
    note: "Public procurement notices & French DCE metadata",
  },
  {
    id: "ungm",
    name: "UNGM",
    region: "United Nations",
    protocol: "UNGM Feed / RSS",
    status: "CONNECTOR_READY",
    note: "UN agencies industrial & infrastructure RFPs",
  },
  {
    id: "samgov",
    name: "SAM.gov",
    region: "United States",
    protocol: "SAM Opportunities API v2",
    status: "MONITORED",
    note: "Federal contract opportunities & amendments",
  },
  {
    id: "worldbank",
    name: "World Bank",
    region: "Multilateral",
    protocol: "Procurement Notices API",
    status: "MONITORED",
    note: "IBRD / IDA financed project tenders",
  },
  {
    id: "etimad",
    name: "Etimad",
    region: "Saudi Arabia",
    protocol: "Portal Adapter",
    status: "MONITORED",
    note: "KSA government tender & addendum tracking",
  },
];

export const CANONICAL_ADDENDUM_V2_PAYLOAD: AddendumIngestRequest = {
  version_number: 2,
  addendum_ref: "TED-2026-418920-COR1",
  eforms_tags: ["BG-9", "BT-718", "BT-13716", "BT-141"],
  required_certs: [
    "ISO 9001:2015",
    "CE Machinery Directive 2006/42/EC",
    "IEC 60034-30-1 IE4",
  ],
  closing_at_utc: "2027-01-01T11:00:00Z",
  buyer_timezone: "Europe/Paris",
  closing_time_published: true,
  timezone_published: true,
  enquiry_deadline_utc: "2026-12-22T16:00:00Z",
  bid_validity_days: 120,
  official_source_url: "https://ted.europa.eu/en/notice/-/detail/418920-2026-COR1",
  changes_summary: [
    "Clause 2.4 amended: 75 kW separately testable motor assemblies must hold IEC 60034-30-1 IE4 certification (EU Ecodesign Reg. 2019/1781)",
    "Closing deadline extended by +14 days to 2027-01-01 12:00 Europe/Paris",
    "Mandatory IE4 conformity certificate valid through 120-day bid validity window",
  ],
  clause_updates: [
    {
      clause_ref: "2.4",
      page_number: 1,
      category: "CERTIFICATION",
      requirement_text:
        "Factories must hold valid ISO 9001:2015, CE Machinery Directive 2006/42/EC, and IEC 60034-30-1 IE4 certificates for 75 kW separately testable motor assemblies.",
      verbatim_quote:
        "Corrigendum TED-2026-418920-COR1: Clause 2.4 is amended to require IEC 60034-30-1 IE4 Super-Premium Efficiency Motor Certification (EU Ecodesign Regulation 2019/1781) for all 75 kW separately testable motor assemblies, valid through the 120-day bid validity period.",
    },
  ],
  document_filename: "TED-2026-418920_v2_Corrigendum_COR1.pdf",
  document_sha256:
    "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
};
