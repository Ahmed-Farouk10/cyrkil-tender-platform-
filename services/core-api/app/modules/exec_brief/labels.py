"""EN and FR sentences for each rule code, used by the PDF. The UI renders the same codes through lib/i18n.tsx."""

from typing import Final

BULLET_TEXT: Final[dict[str, dict[str, str]]] = {
    "STRENGTH_CERT_MET": {
        "en": "Clause {clause_ref} is covered by a valid certificate ({code}).",
        "fr": "La clause {clause_ref} est couverte par un certificat valide ({code}).",
    },
    "STRENGTH_CONFIRMED_QUOTE": {
        "en": "Confirmed supplier quote {quote_ref} is on file.",
        "fr": "Le devis fournisseur confirmé {quote_ref} est enregistré.",
    },
    "WEAKNESS_OPEN_ITEM": {
        "en": "A checklist item is still open.",
        "fr": "Un point de la liste de contrôle reste ouvert.",
    },
    "WEAKNESS_CERT_GAP": {
        "en": "Clause {clause_ref} names a certificate that has lapsed or is not valid on the closing day.",
        "fr": "La clause {clause_ref} vise un certificat expiré ou non valide à la date de clôture.",
    },
    "WEAKNESS_CERT_EXPIRES_SOON": {
        "en": "Certificate {code} lapses {days} days after closing.",
        "fr": "Le certificat {code} expire {days} jours après la clôture.",
    },
    "WEAKNESS_SUPPLIER_NOT_SCREENED": {
        "en": "The chosen supplier is not cleared by sanctions screening ({status}).",
        "fr": "Le fournisseur retenu n'est pas validé par le contrôle de sanctions ({status}).",
    },
    "OPPORTUNITY_REPEAT_BUYER": {
        "en": "The buyer made {count} similar awards in this category; the median bidder count was {bidders} (division {division}).",
        "fr": "L'acheteur a attribué {count} marchés similaires dans cette catégorie ; le nombre médian de candidats était {bidders} (division {division}).",
    },
    "OPPORTUNITY_SIGNAL_SAME_COUNTRY": {
        "en": "A confirmed World Bank signal ({signal_id}) is in the same country ({country}).",
        "fr": "Un signal Banque mondiale confirmé ({signal_id}) concerne le même pays ({country}).",
    },
    "OPPORTUNITY_DEADLINE_EXTENDED": {
        "en": "The closing date was extended by about {days} day(s) in a later version.",
        "fr": "La date de clôture a été repoussée d'environ {days} jour(s) dans une version ultérieure.",
    },
    "THREAT_ADDENDUM_CHANGED": {
        "en": "An addendum changed the tender (version {version}).",
        "fr": "Un additif a modifié l'appel d'offres (version {version}).",
    },
    "THREAT_DUTY_SHARE": {
        "en": "Duty is {share}% of the landed cost of {option} (limit {limit}%, {currency}).",
        "fr": "Les droits représentent {share} % du coût rendu de {option} (seuil {limit} %, {currency}).",
    },
    "THREAT_SOURCE_NOT_CONNECTED": {
        "en": "No connected source covers {country}; not connected: {sources}.",
        "fr": "Aucune source connectée ne couvre {country} ; non connectées : {sources}.",
    },
    "STRENGTH_WON_BEFORE": {
        "en": "Won {count} earlier tender(s) for this buyer or CPV division (matched by {match}).",
        "fr": "{count} appel(s) d'offres antérieur(s) remporté(s) pour cet acheteur ou cette division CPV (critère : {match}).",
    },
    "STRENGTH_ELIGIBLE_RANK1": {
        "en": "{option} ranks first on landed cost among eligible origins.",
        "fr": "{option} arrive en tête au coût rendu parmi les origines éligibles.",
    },
    "WEAKNESS_ORIGIN_NOT_ELIGIBLE": {
        "en": "The lowest landed cost ({option}, {currency}) comes from an origin recorded as not eligible.",
        "fr": "Le coût rendu le plus bas ({option}, {currency}) provient d'une origine enregistrée comme non éligible.",
    },
    "WEAKNESS_SUPPLIER_UNVERIFIED": {
        "en": "{unverified} of {total} certificate(s) held by the chosen supplier are not verified.",
        "fr": "{unverified} certificat(s) sur {total} détenu(s) par le fournisseur retenu ne sont pas vérifiés.",
    },
    "THREAT_LEAD_TIME_EXCEEDS_CLOSING": {
        "en": "Door-to-door lead time for {option} is {lead_days} days; {days_left} days remain to closing.",
        "fr": "Le délai de livraison porte à porte de {option} est de {lead_days} jours ; il reste {days_left} jours avant la clôture.",
    },
}

SANCTIONS_STATUS_TEXT = {
    "en": {
        "NEEDS_REVIEW": "needs review", "NO_MATCH_FOUND": "no match found", "POSSIBLE_MATCH": "possible match",
        "CONFIRMED_MATCH": "confirmed match", "FLAGGED": "flagged", "BLOCKED": "blocked",
    },
    "fr": {
        "NEEDS_REVIEW": "à vérifier", "NO_MATCH_FOUND": "aucune correspondance", "POSSIBLE_MATCH": "correspondance possible",
        "CONFIRMED_MATCH": "correspondance confirmée", "FLAGGED": "signalé", "BLOCKED": "bloqué",
    },
}
