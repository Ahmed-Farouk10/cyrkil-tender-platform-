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
    "nav.find": "Find",
    "nav.current": "Current tender",
    "nav.research": "Research",
    "nav.tenders": "Tenders",
    "nav.search": "Search",
    "nav.workspace": "Tender Workspace",
    "nav.sourcing": "Suppliers & costs",
    "nav.governance": "Sign-offs & export",
    "nav.market": "Market",
    "nav.ai-lab": "AI Lab",
    "nav.ai-quality": "AI quality",
    "nav.countries": "Countries",
    "nav.label": "Main navigation",
    "nav.menu": "Menu",
    "nav.help": "Help",
    "palette.trigger": "Search…",
    "palette.title": "Search and go to",
    "palette.placeholder": "Tender, reference or page",
    "palette.results": "Results",
    "palette.none": "No matches",
    "palette.loading": "Loading tenders…",
    "palette.loadFailed": "Tenders could not be loaded. Pages are still available.",
    "palette.kindView": "Page",
    "palette.kindTender": "Tender",
    "palette.kindAction": "Action",
    "palette.findTenders": "Find more tenders",
    "header.themeToggle": "Toggle light/dark theme",
    "header.actorLabel": "Signed in as",
    "header.account": "Account",
    "header.users": "Users",
    "header.signOut": "Sign out",
    "header.language": "Language",
    "header.tender": "Current tender",
    "header.simulated": "simulated",
    "help.title": "From search to export",
    "help.find": "Find a tender",
    "help.findText": "Search the official portals and import a notice.",
    "help.decide": "Decide whether to bid",
    "help.decideText": "Check the deadline, missing documents and the recommendation.",
    "help.price": "Compare suppliers and costs",
    "help.priceText": "Check supplier compliance and calculate landed cost.",
    "help.signOff": "Sign off and export",
    "help.signOffText": "Approve all four sections, export the bid and check its history.",
    "common.close": "Close",
    "common.empty": "Nothing to show yet",
    "header.aiDisclosure": "AI SYSTEM — NOT A HUMAN",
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
    "readiness.title": "Bid readiness",
    "readiness.recommendation": "Recommendation",
    "readiness.deadline": "Submission Deadline",
    "readiness.buyerTz": "Buyer Timezone",
    "readiness.userTz": "Local Timezone",
    "readiness.sanctionsGate": "Sanctions check",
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
    "suppliers.title": "Supplier compliance",
    "suppliers.certs": "Certificates",
    "suppliers.sanctions": "Sanctions Screening",
    "suppliers.landedCostTitle": "Landed cost",
    "suppliers.calculate": "Calculate landed cost",
    "suppliers.normalizedNotice": "Costs the Incoterm already covers are set to zero, so nothing counts twice.",
    "partners.recalculate": "Recalculate scores",
    "addenda.title": "Addenda",
    "addenda.ingestBtn": "Apply corrigendum COR1 (v2)",
    "addenda.diffTitle": "What changed",
    "addenda.clauseDiffs": "Changed clauses",
    "addenda.supplierDeltas": "Effect on suppliers",
    "addenda.reapproval": "Sections to approve again",
    "governance.title": "Sign-offs",
    "governance.exportBtn": "Export final bid package",
    "governance.previewBtn": "Preview draft",
    "governance.blockedTitle": "Export blocked",
    "governance.transition": "Change status",
    "governance.rationalePlaceholder": "Add your review note…",
    "audit.title": "Evidence Vault",
    "audit.verifyBtn": "Check history",
    "audit.chainValid": "History verified",
    "audit.chainInvalid": "History check failed",
    "audit.alertsTitle": "Alerts",
    "alerts.route.duty": "Import duty changed",
    "alerts.route.requirement": "Requirement changed",
    "alerts.route.origin": "Origin eligibility changed",
    "alerts.route.optionOne": "supply option to re-check",
    "alerts.route.optionMany": "supply options to re-check",
    "alerts.context.title": "Supply and cost context",
    "alerts.context.cheapest": "Cheapest landed total",
    "alerts.context.estimate": "Estimate",
    "alerts.context.confirmed": "Confirmed quote",
    "alerts.context.suppliers": "Suppliers",
    "alerts.context.qualified": "Qualified",
    "alerts.context.toConfirm": "To confirm",
    "alerts.context.none": "No supplier or cost data yet",
    "alerts.context.loadFailed": "Supply and cost context could not be loaded.",
    "market.signals.title": "Early signals",
    "market.signals.heading": "Projects being prepared or financed. These are not open tenders.",
    "market.signals.project": "Project",
    "market.signals.country": "Country",
    "market.signals.amount": "Amount",
    "market.signals.status": "Status",
    "market.signals.link": "Official project page",
    "market.signals.amountMissing": "Not published",
    "market.signals.statusMissing": "Not recorded",
    "market.signals.empty": "No projects in the pipeline right now.",
    "market.signals.error": "Could not load early signals.",
    "market.signals.notConnected": "Not connected yet: budgets, procurement plans, contracts nearing their end, shipping disruption and new duties. Reason: no free official feed.",
    "sources.title": "Sources and coverage",
  },
  fr: {
    "nav.find": "Trouver",
    "nav.current": "Dossier actif",
    "nav.research": "Analyse",
    "nav.tenders": "Appels d'offres",
    "nav.search": "Recherche",
    "nav.workspace": "Espace Appel d'Offres",
    "nav.sourcing": "Fournisseurs & coûts",
    "nav.governance": "Validations & export",
    "nav.market": "Marché",
    "nav.ai-lab": "Labo IA",
    "nav.ai-quality": "Qualité de l'IA",
    "nav.countries": "Pays",
    "nav.label": "Navigation principale",
    "nav.menu": "Menu",
    "nav.help": "Aide",
    "palette.trigger": "Rechercher…",
    "palette.title": "Rechercher et aller à",
    "palette.placeholder": "Appel d'offres, référence ou page",
    "palette.results": "Résultats",
    "palette.none": "Aucun résultat",
    "palette.loading": "Chargement des marchés…",
    "palette.loadFailed": "Les appels d'offres n'ont pas pu être chargés. Les pages restent accessibles.",
    "palette.kindView": "Page",
    "palette.kindTender": "Appel d'offres",
    "palette.kindAction": "Action",
    "palette.findTenders": "Trouver d'autres appels d'offres",
    "header.themeToggle": "Basculer thème clair/sombre",
    "header.actorLabel": "Connecté en tant que",
    "header.account": "Compte",
    "header.users": "Utilisateurs",
    "header.signOut": "Se déconnecter",
    "header.language": "Langue",
    "header.tender": "Appel d'offres actif",
    "header.simulated": "simulé",
    "help.title": "De la recherche à l'export",
    "help.find": "Trouver un appel d'offres",
    "help.findText": "Cherchez sur les portails officiels et importez un avis.",
    "help.decide": "Décider de répondre",
    "help.decideText": "Vérifiez la date limite, les documents manquants et la recommandation.",
    "help.price": "Comparer fournisseurs et coûts",
    "help.priceText": "Vérifiez la conformité des fournisseurs et calculez le coût rendu.",
    "help.signOff": "Valider et exporter",
    "help.signOffText": "Approuvez les quatre sections, exportez le dossier et vérifiez son historique.",
    "common.close": "Fermer",
    "common.empty": "Rien à afficher pour le moment",
    "header.aiDisclosure": "SYSTÈME IA — PAS UN HUMAIN",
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
    "readiness.title": "Préparation de l'offre",
    "readiness.recommendation": "Recommandation",
    "readiness.deadline": "Date Limite de Remise",
    "readiness.buyerTz": "Fuseau Acheteur",
    "readiness.userTz": "Fuseau Local",
    "readiness.sanctionsGate": "Contrôle des sanctions",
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
    "suppliers.title": "Conformité des fournisseurs",
    "suppliers.certs": "Certificats",
    "suppliers.sanctions": "Filtrage Sanctions",
    "suppliers.landedCostTitle": "Coût rendu",
    "suppliers.calculate": "Calculer le coût rendu",
    "suppliers.normalizedNotice": "Les postes déjà couverts par l'Incoterm sont à zéro pour ne rien compter deux fois.",
    "partners.recalculate": "Recalculer les scores",
    "addenda.title": "Additifs",
    "addenda.ingestBtn": "Appliquer le rectificatif COR1 (v2)",
    "addenda.diffTitle": "Ce qui a changé",
    "addenda.clauseDiffs": "Clauses modifiées",
    "addenda.supplierDeltas": "Effet sur les fournisseurs",
    "addenda.reapproval": "Sections à ré-approuver",
    "governance.title": "Validations",
    "governance.exportBtn": "Exporter le dossier final",
    "governance.previewBtn": "Aperçu du brouillon",
    "governance.blockedTitle": "Export bloqué",
    "governance.transition": "Changer le statut",
    "governance.rationalePlaceholder": "Ajoutez votre note de revue…",
    "audit.title": "Coffre de preuves",
    "audit.verifyBtn": "Vérifier l'historique",
    "audit.chainValid": "Historique vérifié",
    "audit.chainInvalid": "Échec de la vérification de l'historique",
    "audit.alertsTitle": "Alertes",
    "alerts.route.duty": "Droits d'importation modifiés",
    "alerts.route.requirement": "Exigence modifiée",
    "alerts.route.origin": "Éligibilité de l'origine modifiée",
    "alerts.route.optionOne": "option d'approvisionnement à revérifier",
    "alerts.route.optionMany": "options d'approvisionnement à revérifier",
    "alerts.context.title": "Contexte d'approvisionnement et de coûts",
    "alerts.context.cheapest": "Coût rendu le moins cher",
    "alerts.context.estimate": "Estimation",
    "alerts.context.confirmed": "Devis confirmé",
    "alerts.context.suppliers": "Fournisseurs",
    "alerts.context.qualified": "Qualifié",
    "alerts.context.toConfirm": "À confirmer",
    "alerts.context.none": "Aucune donnée fournisseur ou coût pour le moment",
    "alerts.context.loadFailed": "Le contexte d'approvisionnement et de coûts n'a pas pu être chargé.",
    "market.signals.title": "Signaux précoces",
    "market.signals.heading": "Projets en préparation ou financés. Ce ne sont pas des appels d'offres ouverts.",
    "market.signals.project": "Projet",
    "market.signals.country": "Pays",
    "market.signals.amount": "Montant",
    "market.signals.status": "Statut",
    "market.signals.link": "Fiche officielle du projet",
    "market.signals.amountMissing": "Non publié",
    "market.signals.statusMissing": "Non renseigné",
    "market.signals.empty": "Aucun projet en préparation pour le moment.",
    "market.signals.error": "Impossible de charger les signaux précoces.",
    "market.signals.notConnected": "Non connecté pour le moment : budgets, plans de passation, contrats proches de leur fin, perturbations du transport et nouveaux droits. Raison : aucun flux officiel gratuit.",
    "sources.title": "Sources et couverture",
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
