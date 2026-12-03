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
    TENDER_ARCHIVED: "Tender removed from the list",
    TENDER_RESTORED: "Tender restored to the list",
    PENDING: "Pending",
    CANCELLED: "Cancelled",
    DELIVERED: "Delivered",
    FAILED: "Failed",
    TECHNICAL_BID_LEAD: "Technical bid lead",
    COMMERCIAL_LEAD: "Commercial lead",
    AUTHORIZED_SIGNATORY: "Authorized signatory",
    COMPLIANT: "Meets requirements",
    NON_COMPLIANT: "Does not meet requirements",
    STALE_VERSION_APPROVAL_BLOCKED: "Approvals are older than the latest addendum",
    NEEDS_REVIEW: "Needs review",
    CLEAR: "Clear",
    FLAGGED: "Flagged",
    VERIFIED: "Verified",
    UNVERIFIED: "Not verified",
    EXPIRED: "Expired",
    ACTIVE: "Active",
    INACTIVE: "Inactive",
    ELIGIBLE: "Eligible",
    INELIGIBLE: "Not eligible",
    OPEN: "Open",
    CLOSED: "Closed",
    UNPUBLISHED_TIME: "Closing time not published",
    UNPUBLISHED_TIMEZONE: "Time zone not published",
    AWARDED: "Awarded",
    NO_AWARD_PUBLISHED: "No award published",
    TECHNICAL: "Technical",
    COMPLIANCE: "Compliance",
    CERTIFICATION: "Certification",
    DELIVERY: "Delivery",
    FINANCIAL: "Financial",
    ADDED: "Added",
    REMOVED: "Removed",
    MODIFIED: "Changed",
    UNCHANGED: "Unchanged",
    OFFICIAL_NOTICE: "Official notice",
    SIMULATED_TRIAL_SEED: "SIMULATED TRIAL SEED",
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
    TENDER_ARCHIVED: "Appel d'offres retiré de la liste",
    TENDER_RESTORED: "Appel d'offres restauré dans la liste",
    PENDING: "En attente",
    CANCELLED: "Annulé",
    DELIVERED: "Distribué",
    FAILED: "Échec",
    TECHNICAL_BID_LEAD: "Responsable technique",
    COMMERCIAL_LEAD: "Responsable commercial",
    AUTHORIZED_SIGNATORY: "Signataire habilité",
    COMPLIANT: "Conforme aux exigences",
    NON_COMPLIANT: "Non conforme aux exigences",
    STALE_VERSION_APPROVAL_BLOCKED: "Les approbations sont antérieures au dernier additif",
    NEEDS_REVIEW: "À vérifier",
    CLEAR: "Sans alerte",
    FLAGGED: "Signalé",
    VERIFIED: "Vérifié",
    UNVERIFIED: "Non vérifié",
    EXPIRED: "Expiré",
    ACTIVE: "Actif",
    INACTIVE: "Inactif",
    ELIGIBLE: "Éligible",
    INELIGIBLE: "Non éligible",
    OPEN: "Ouvert",
    CLOSED: "Clos",
    UNPUBLISHED_TIME: "Heure de clôture non publiée",
    UNPUBLISHED_TIMEZONE: "Fuseau horaire non publié",
    AWARDED: "Attribué",
    NO_AWARD_PUBLISHED: "Aucune attribution publiée",
    TECHNICAL: "Technique",
    COMPLIANCE: "Conformité",
    CERTIFICATION: "Certification",
    DELIVERY: "Livraison",
    FINANCIAL: "Financier",
    ADDED: "Ajoutée",
    REMOVED: "Supprimée",
    MODIFIED: "Modifiée",
    UNCHANGED: "Inchangée",
    OFFICIAL_NOTICE: "Avis officiel",
    // Mandated badge text (AGENTS.md), identical in both languages.
    SIMULATED_TRIAL_SEED: "SIMULATED TRIAL SEED",
  },
};

/** Unknown codes are returned unchanged. */
export function codeLabel(code: string, locale: Locale): string {
  const key = code.toUpperCase().replace(/^DEADLINE_REMINDER_V\d+$/, "DEADLINE_REMINDER");
  return LABELS[locale][key] ?? code;
}

/** Message for a 403 ROLE_NOT_PERMITTED detail; null for any other error. */
export function roleDeniedMessage(detail: unknown, locale: Locale): string | null {
  const d = detail as { code?: string; required_roles?: string[]; actor_role?: string | null } | null;
  if (d?.code !== "ROLE_NOT_PERMITTED") return null;
  const required = (d.required_roles ?? [])
    .map((r) => codeLabel(r, locale))
    .join(locale === "fr" ? " ou " : " or ");
  const own = d.actor_role ? codeLabel(d.actor_role, locale) : locale === "fr" ? "inconnu" : "unknown";
  return locale === "fr"
    ? `Action refusée (HTTP 403) : votre rôle (${own}) n'est pas autorisé. Rôle requis : ${required}.`
    : `Not permitted (HTTP 403): your role (${own}) cannot do this. Required role: ${required}.`;
}
