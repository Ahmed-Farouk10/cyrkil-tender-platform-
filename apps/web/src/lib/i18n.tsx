"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import type { Locale } from "@/lib/types";

const MESSAGES: Record<Locale, Record<string, string>> = {
  en: {
    "brand.tagline": "Governed Industrial Tender Intelligence",
    "nav.readiness": "Readiness & Search",
    "nav.suppliers": "Suppliers & Landed Cost",
    "nav.partners": "Local Partners",
    "nav.addenda": "Addenda & Diff",
    "nav.governance": "Bid Governance",
    "nav.audit": "Audit & Alerts",
    "nav.sources": "Source Coverage",
    "header.themeToggle": "Toggle light/dark theme",
    "header.actorLabel": "Signed in as",
    "header.aiDisclosure": "AI SYSTEM — NOT A HUMAN",
    "header.governancePill": "Governance by design · EU AI Act · GDPR",
    "header.humanLoop": "Human in the loop · Commitments need human approval",
    "banner.simulatedSeed": "SIMULATED SEED DATA",
    "common.loading": "Loading…",
    "common.refresh": "Refresh",
    "common.submit": "Submit",
    "common.cancel": "Cancel",
    "common.status": "Status",
    "common.version": "Version",
    "common.actions": "Actions",
    "common.error": "Error",
    "readiness.title": "Bid / No-Bid Readiness Card",
    "readiness.recommendation": "Recommendation",
    "readiness.deadline": "Submission Deadline",
    "readiness.buyerTz": "Buyer Timezone",
    "readiness.userTz": "Local Timezone",
    "readiness.sanctionsGate": "Sanctions Gate",
    "readiness.missingDocs": "Missing Documents",
    "readiness.searchTitle": "Tender & Clause Search",
    "readiness.searchPlaceholder": "Search tenders, clauses, standards (e.g. ATEX, IE4, pump)…",
    "readiness.enquiryTitle": "Draft Buyer Clarification Enquiry",
    "readiness.enquiryNotice": "Draft only — requires human approval, never auto-submitted.",
    "readiness.enquirySubmit": "Save Clarification Draft",
    "readiness.enquiryOpenBtn": "Draft Official Buyer Enquiry",
    "readiness.enquiryCloseBtn": "Close Enquiry Drafter",
    "readiness.enquiryClauseLabel": "Tender Clause",
    "readiness.enquiryQuestionLabel": "Clarification Question Draft",
    "readiness.enquiryNoClauses": "No clauses extracted for this tender yet. Import or extract clauses before drafting an enquiry.",
    "readiness.enquirySavedHeading": "Saved Enquiry Drafts",
    "readiness.enquirySavedEmpty": "No enquiry drafts saved for this tender yet.",
    "readiness.enquiryDraftSaved": "Draft Saved",
    "readiness.enquiryReplyLabel": "Official Reply",
    "suppliers.title": "Supplier Compliance & Comparison",
    "suppliers.certs": "Certificates",
    "suppliers.sanctions": "Sanctions Screening",
    "suppliers.landedCostTitle": "Deterministic Landed Cost Calculator",
    "suppliers.calculate": "Calculate Landed Cost",
    "suppliers.normalizedNotice": "Normalized Incoterm legs zeroed to prevent double-counting",
    "partners.title": "Two-Stage Local Partner Scoring",
    "partners.stage1": "Stage 1: Hard Eligibility Gate",
    "partners.stage2": "Stage 2: Weighted Scoring",
    "partners.recalculate": "Recalculate Scores",
    "addenda.title": "Addendum Ingestion & Version Diff",
    "addenda.ingestBtn": "Ingest Corrigendum COR1 (v2)",
    "addenda.diffTitle": "Structured Version Diff",
    "addenda.clauseDiffs": "Clause Changes",
    "addenda.supplierDeltas": "Supplier Compliance Impact",
    "addenda.reapproval": "Sections Requiring Re-Approval",
    "governance.title": "Bid Section State Machine & Export Gate",
    "governance.exportBtn": "Export Final Bid Package",
    "governance.previewBtn": "Generate Draft Preview",
    "governance.blockedTitle": "Export Blocked — Governance Gate",
    "governance.transition": "Transition Section",
    "governance.rationalePlaceholder": "Enter human review rationale…",
    "audit.title": "Cryptographic Audit Log & Outbox Alerts",
    "audit.verifyBtn": "Verify SHA-256 Chain",
    "audit.chainValid": "Hash Chain Verified",
    "audit.chainInvalid": "Hash Chain Broken",
    "audit.alertsTitle": "Outbox & Live SSE Alerts",
    "sources.title": "Procurement Portal Source Coverage",
  },
  fr: {
    "brand.tagline": "Intelligence Industrielle Gouvernée des Appels d'Offres",
    "nav.readiness": "Préparation & Recherche",
    "nav.suppliers": "Fournisseurs & Coût Rendu",
    "nav.partners": "Partenaires Locaux",
    "nav.addenda": "Additifs & Diff",
    "nav.governance": "Gouvernance & Export",
    "nav.audit": "Audit & Alertes",
    "nav.sources": "Sources Couvertes",
    "header.themeToggle": "Basculer thème clair/sombre",
    "header.actorLabel": "Connecté en tant que",
    "header.aiDisclosure": "SYSTÈME IA — PAS UN HUMAIN",
    "header.governancePill": "Gouvernance dès la conception · AI Act UE · RGPD",
    "header.humanLoop": "Humain dans la boucle · Les engagements exigent une validation humaine",
    "banner.simulatedSeed": "DONNÉES DE DÉMONSTRATION SIMULÉES",
    "common.loading": "Chargement…",
    "common.refresh": "Actualiser",
    "common.submit": "Valider",
    "common.cancel": "Annuler",
    "common.status": "Statut",
    "common.version": "Version",
    "common.actions": "Actions",
    "common.error": "Erreur",
    "readiness.title": "Fiche Go / No-Go",
    "readiness.recommendation": "Recommandation",
    "readiness.deadline": "Date Limite de Remise",
    "readiness.buyerTz": "Fuseau Acheteur",
    "readiness.userTz": "Fuseau Local",
    "readiness.sanctionsGate": "Contrôle Sanctions",
    "readiness.missingDocs": "Documents Manquants",
    "readiness.searchTitle": "Recherche DCE & Clauses",
    "readiness.searchPlaceholder": "Rechercher appels d'offres, clauses, normes (ex. ATEX, IE4)…",
    "readiness.enquiryTitle": "Brouillon de Question Acheteur",
    "readiness.enquiryNotice": "Brouillon uniquement — validation humaine requise, jamais envoyé automatiquement.",
    "readiness.enquirySubmit": "Enregistrer le Brouillon",
    "readiness.enquiryOpenBtn": "Rédiger une Question Acheteur",
    "readiness.enquiryCloseBtn": "Fermer l'Éditeur de Question",
    "readiness.enquiryClauseLabel": "Clause du Marché",
    "readiness.enquiryQuestionLabel": "Brouillon de Question de Clarification",
    "readiness.enquiryNoClauses": "Aucune clause extraite pour cet appel d'offres. Importez ou extrayez des clauses avant de rédiger une question.",
    "readiness.enquirySavedHeading": "Brouillons de Questions Enregistrés",
    "readiness.enquirySavedEmpty": "Aucun brouillon de question enregistré pour cet appel d'offres.",
    "readiness.enquiryDraftSaved": "Brouillon Enregistré",
    "readiness.enquiryReplyLabel": "Réponse Officielle",
    "suppliers.title": "Conformité & Comparaison Fournisseurs",
    "suppliers.certs": "Certificats",
    "suppliers.sanctions": "Filtrage Sanctions",
    "suppliers.landedCostTitle": "Calculateur Déterministe de Coût Rendu",
    "suppliers.calculate": "Calculer le Coût Rendu",
    "suppliers.normalizedNotice": "Postes Incoterm normalisés à zéro pour éviter le double comptage",
    "partners.title": "Évaluation des Partenaires Locaux en Deux Étapes",
    "partners.stage1": "Étape 1 : Filtre d'Éligibilité Stricte",
    "partners.stage2": "Étape 2 : Score Pondéré",
    "partners.recalculate": "Recalculer les Scores",
    "addenda.title": "Ingestion d'Additif & Diff Structuré",
    "addenda.ingestBtn": "Ingérer le Rectificatif COR1 (v2)",
    "addenda.diffTitle": "Diff Structuré entre Versions",
    "addenda.clauseDiffs": "Modifications de Clauses",
    "addenda.supplierDeltas": "Impact Conformité Fournisseurs",
    "addenda.reapproval": "Sections à Ré-approuver",
    "governance.title": "Machine à États des Sections & Porte d'Export",
    "governance.exportBtn": "Exporter le Dossier Final",
    "governance.previewBtn": "Générer Aperçu Brouillon",
    "governance.blockedTitle": "Export Bloqué — Porte de Gouvernance",
    "governance.transition": "Changer le Statut",
    "governance.rationalePlaceholder": "Saisir la justification de revue humaine…",
    "audit.title": "Journal d'Audit Cryptographique & Alertes",
    "audit.verifyBtn": "Vérifier la Chaîne SHA-256",
    "audit.chainValid": "Chaîne de Hachage Vérifiée",
    "audit.chainInvalid": "Chaîne de Hachage Rompue",
    "audit.alertsTitle": "Boîte d'Envoi & Alertes SSE en Direct",
    "sources.title": "Couverture des Portails d'Appels d'Offres",
  },
};

interface I18nContextValue {
  locale: Locale;
  setLocale: (next: Locale) => void;
  toggleLocale: () => void;
  t: (key: string) => string;
}

const I18nContext = createContext<I18nContextValue | null>(null);
const STORAGE_KEY = "cyrkil_locale";

export function I18nProvider({ children }: { children: ReactNode }) {
  const [locale, setLocaleState] = useState<Locale>("en");

  useEffect(() => {
    try {
      const stored = window.localStorage.getItem(STORAGE_KEY);
      if (stored === "en" || stored === "fr") {
        setLocaleState(stored);
      }
    } catch {
      // Ignore storage access errors
    }
  }, []);

  // Screen readers pick pronunciation from <html lang>, so keep it in step with the toggle.
  useEffect(() => {
    document.documentElement.lang = locale;
  }, [locale]);

  const setLocale = useCallback((next: Locale) => {
    setLocaleState(next);
    try {
      window.localStorage.setItem(STORAGE_KEY, next);
    } catch {
      // Ignore storage errors
    }
  }, []);

  const toggleLocale = useCallback(() => {
    setLocale(locale === "en" ? "fr" : "en");
  }, [locale, setLocale]);

  const t = useCallback(
    (key: string) => MESSAGES[locale][key] ?? MESSAGES.en[key] ?? key,
    [locale]
  );

  const value = useMemo(
    () => ({
      locale,
      setLocale,
      toggleLocale,
      t,
    }),
    [locale, setLocale, toggleLocale, t]
  );

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18nContextValue {
  const ctx = useContext(I18nContext);
  if (!ctx) {
    throw new Error("useI18n must be used within an I18nProvider");
  }
  return ctx;
}
