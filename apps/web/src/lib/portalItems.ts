/** Lots/items, delivery places and eligibility text as the official APIs publish them. Nothing is inferred. */

import { countryToIso2, iso3ToIso2 } from "./portalNormalize";

export interface NoticeItem {
  item_code: string;
  description: string;
  quantity: string | null;
  unit: string | null;
  cpv_code: string | null;
}

export interface DeliveryPlace {
  country: string | null;
  city: string | null;
  postal_code: string | null;
  nuts: string | null;
}

export interface NoticeItemFacts {
  items: NoticeItem[];
  delivery_places: DeliveryPlace[];
  eligibility: string[];
}

const MAX_ITEMS = 500; // core-api's own limit
const MAX_ELIGIBILITY = 20;

type Json = Record<string, unknown>;

const list = (value: unknown): unknown[] => (value == null ? [] : Array.isArray(value) ? value : [value]);
const obj = (value: unknown): Json => (value && typeof value === "object" && !Array.isArray(value) ? (value as Json) : {});

const ENTITIES: Record<string, string> = { "&amp;": "&", "&apos;": "'", "&quot;": '"', "&lt;": "<", "&gt;": ">" };

/** A string, or the text of an eForms node ({"#text": ...}); blank is null. */
function text(value: unknown, max = 200): string | null {
  const first = list(value)[0];
  const raw = typeof first === "string" || typeof first === "number" ? String(first) : obj(first)["#text"];
  if (typeof raw !== "string") return null;
  const clean = raw.replace(/&(amp|apos|quot|lt|gt);/g, (entity) => ENTITIES[entity]).trim();
  return clean ? clean.slice(0, max) : null;
}

/** A published quantity above zero; buyers use 0 where they state none. */
function quantity(value: unknown): string | null {
  const raw = text(value);
  return raw && /^\d{1,14}(\.\d+)?$/.test(raw) && /[1-9]/.test(raw) ? raw : null;
}

const country = (code: string | null): string | null =>
  code ? (iso3ToIso2(code) ?? countryToIso2(code) ?? null) : null;

const nutsCode = (code: string | null): string | null => (code && /^[A-Z]{2}[A-Z0-9]{0,3}$/.test(code) ? code : null);

/** Distinct places; a place that only repeats part of a fuller one is dropped. */
function distinctPlaces(places: DeliveryPlace[]): DeliveryPlace[] {
  const keys = ["country", "city", "postal_code", "nuts"] as const;
  const covers = (a: DeliveryPlace, b: DeliveryPlace) => keys.every((k) => b[k] === null || a[k] === b[k]);
  const kept: DeliveryPlace[] = [];
  for (const place of places) {
    if (keys.every((k) => place[k] === null) || kept.some((other) => covers(other, place))) continue;
    for (let i = kept.length - 1; i >= 0; i--) if (covers(place, kept[i])) kept.splice(i, 1);
    kept.push(place);
  }
  return kept.slice(0, 50);
}

function description(title: string | null, body: string | null, code: string): string {
  const parts = [title, body && body !== title ? body : null].filter(Boolean);
  return parts.length ? parts.join(". ").slice(0, 4000) : code;
}

/* TED Search API v3: lot fields arrive as parallel arrays. */

const TED_PLACE = ["country", "city", "post-code", "subdiv"] as const;
const TED_SCOPES = ["lot", "proc"] as const;

export const TED_ITEM_FIELDS: string[] = [
  "identifier-lot",
  "title-lot",
  "description-lot",
  "quantity-lot",
  "quantity-unit-lot",
  "main-classification-lot",
  "selection-criterion-description-lot",
  ...TED_SCOPES.flatMap((scope) => TED_PLACE.map((part) => `place-of-performance-${part}-${scope}`)),
];

/** Multilingual fields are {lang: [text per lot]}. */
function tedTexts(value: unknown): unknown[] {
  const byLang = obj(value);
  const lang = ["eng", "fra"].find((l) => byLang[l]) ?? Object.keys(byLang)[0];
  return lang ? list(byLang[lang]) : list(value);
}

export function tedItemFacts(notice: Json): NoticeItemFacts {
  const ids = list(notice["identifier-lot"]).map(String).slice(0, MAX_ITEMS);
  const total = list(notice["identifier-lot"]).length;
  // TED omits missing values, so a shorter array cannot be matched to its lots: it is not read.
  const perLot = (values: unknown[]): unknown[] => (values.length === total ? values : []);
  const titles = perLot(tedTexts(notice["title-lot"]));
  const bodies = perLot(tedTexts(notice["description-lot"]));
  const quantities = perLot(list(notice["quantity-lot"]));
  const units = perLot(list(notice["quantity-unit-lot"]));
  const cpvs = perLot(list(notice["main-classification-lot"]));
  const items = ids.map((code, i) => ({
    item_code: code,
    description: description(text(titles[i], 500), text(bodies[i], 4000), code),
    quantity: quantity(quantities[i]),
    unit: text(units[i], 32),
    cpv_code: text(cpvs[i], 32),
  }));

  const places = TED_SCOPES.flatMap((scope) => {
    const columns = TED_PLACE.map((part) => list(notice[`place-of-performance-${part}-${scope}`]).map(String));
    const rows = Math.max(...columns.map((column) => column.length));
    return Array.from({ length: rows }, (_, i) => {
      // A column of another length is read only where it says the same thing for every row.
      const [c, city, post, nuts] = columns.map((column) =>
        column.length === rows ? column[i] : new Set(column).size === 1 ? column[0] : null
      );
      return { country: country(c), city: text(city), postal_code: text(post, 32), nuts: nutsCode(nuts) };
    });
  });

  const eligibility = [...new Set(tedTexts(notice["selection-criterion-description-lot"]).map((t) => text(t, 4000)))]
    .filter((t): t is string => t !== null)
    .slice(0, MAX_ELIGIBILITY);

  return { items, delivery_places: distinctPlaces(places), eligibility };
}

/* BOAMP: `donnees` is a JSON string; only its eForms form states lots as fields. */

function boampPlaces(project: Json): DeliveryPlace[] {
  return list(project["cac:RealizedLocation"]).map((location) => {
    const address = obj(obj(location)["cac:Address"]);
    return {
      country: country(text(obj(address["cac:Country"])["cbc:IdentificationCode"])),
      city: text(address["cbc:CityName"]),
      postal_code: text(address["cbc:PostalZone"], 32),
      nuts: nutsCode(text(address["cbc:CountrySubentityCode"])),
    };
  });
}

export function boampItemFacts(donnees: string | null | undefined): NoticeItemFacts {
  let notice: Json = {};
  try {
    notice = obj(Object.values(obj(obj(JSON.parse(donnees ?? "")).EFORMS))[0]);
  } catch {
    // unverified: the older BOAMP schemas (FNSimple, MAPA) are not read for lots or places.
  }
  const lots = list(notice["cac:ProcurementProjectLot"]).slice(0, MAX_ITEMS).map(obj);
  const items = lots.flatMap((lot) => {
    const code = text(lot["cbc:ID"], 64);
    if (!code) return [];
    const project = obj(lot["cac:ProcurementProject"]);
    const amount = project["cbc:EstimatedOverallContractQuantity"];
    return [
      {
        item_code: code,
        description: description(text(project["cbc:Name"], 500), text(project["cbc:Description"], 4000), code),
        quantity: quantity(amount),
        unit: quantity(amount) ? text(obj(list(amount)[0])["@unitCode"], 32) : null,
        cpv_code: text(obj(project["cac:MainCommodityClassification"])["cbc:ItemClassificationCode"], 32),
      },
    ];
  });
  const places = [notice, ...lots].flatMap((part) => boampPlaces(obj(part["cac:ProcurementProject"])));
  return { items, delivery_places: distinctPlaces(places), eligibility: [] };
}

/* SAM.gov publishes no lots: only the place of performance and the set-aside. */

export interface SamPlace {
  city?: { name?: string | null } | null;
  state?: { code?: string | null } | null;
  zip?: string | null;
  country?: { code?: string | null } | null;
}

export function samItemFacts(place: SamPlace | null | undefined, setAside: string | null | undefined): NoticeItemFacts {
  return {
    items: [],
    delivery_places: distinctPlaces([
      {
        country: country(text(place?.country?.code)),
        city: text(place?.city?.name),
        postal_code: text(place?.zip, 32),
        nuts: null, // NUTS is a European classification
      },
    ]),
    eligibility: text(setAside, 4000) ? [`Set-aside: ${text(setAside, 4000)}`] : [],
  };
}
