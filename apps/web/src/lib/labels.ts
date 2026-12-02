import type { Locale } from "@/lib/types";

/** Plain-language names for backend codes (statuses, recommendations, section keys, events). */
const LABELS: Record<Locale, Record<string, string>> = {
  en: {
    DRAFT: "Draft",
    IN_REVIEW: "In review",
    APPROVED: "Approved",
    NEEDS_REAPPROVAL: "Needs re-approval",
    BLOCKED: "Blocked",
    GO: "Go",
    CONDITIONAL_GO: "Go, with conditions",
    TECHNICAL_OFFER: "Technical offer",
    SUPPLIER_SELECTION: "Supplier selection",
    FINANCIAL_OFFER: "Financial offer",
    ADMINISTRATIVE_FILE: "Administrative file",
    ADDENDUM_INGESTED: "Addendum received",
    DEADLINE_REMINDER: "Deadline reminder",
    BID_SECTION_TRANSITIONED: "Bid section status changed",
    TENDER_IMPORTED_LIVE: "Live tender imported",
    PENDING: "Pending",
    CANCELLED: "Cancelled",
    DISPATCHED: "Sent",
    SENT: "Sent",
    COMPLIANT: "Meets requirements",
    NON_COMPLIANT: "Does not meet requirements",
    STALE_VERSION_APPROVAL_BLOCKED: "Approvals are older than the latest addendum",
  },
  fr: {
    DRAFT: "Brouillon",
    IN_REVIEW: "En revue",
    APPROVED: "Approuvé",
    NEEDS_REAPPROVAL: "À ré-approuver",
    BLOCKED: "Bloqué",
    GO: "Go",
    CONDITIONAL_GO: "Go, sous conditions",
    TECHNICAL_OFFER: "Offre technique",
    SUPPLIER_SELECTION: "Choix des fournisseurs",
    FINANCIAL_OFFER: "Offre financière",
    ADMINISTRATIVE_FILE: "Dossier administratif",
    ADDENDUM_INGESTED: "Additif reçu",
    DEADLINE_REMINDER: "Rappel de date limite",
    BID_SECTION_TRANSITIONED: "Statut d'une section modifié",
    TENDER_IMPORTED_LIVE: "Appel d'offres importé",
    PENDING: "En attente",
    CANCELLED: "Annulé",
    DISPATCHED: "Envoyé",
    SENT: "Envoyé",
    COMPLIANT: "Conforme aux exigences",
    NON_COMPLIANT: "Non conforme aux exigences",
    STALE_VERSION_APPROVAL_BLOCKED: "Les approbations sont antérieures au dernier additif",
  },
};

/** Unknown codes are returned unchanged. */
export function codeLabel(code: string, locale: Locale): string {
  const key = code.toUpperCase().replace(/^DEADLINE_REMINDER_V\d+$/, "DEADLINE_REMINDER");
  return LABELS[locale][key] ?? code;
}
