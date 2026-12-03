/** Deterministic normalisation of live-portal fields. No framework imports, so a plain script can load it. */

// ISO 3166-1 alpha-3:alpha-2, plus XKX (Kosovo, used by EU sources).
const ISO3_PAIRS = `
  AND:AD ARE:AE AFG:AF ATG:AG AIA:AI ALB:AL ARM:AM AGO:AO ATA:AQ ARG:AR
  ASM:AS AUT:AT AUS:AU ABW:AW ALA:AX AZE:AZ BIH:BA BRB:BB BGD:BD BEL:BE
  BFA:BF BGR:BG BHR:BH BDI:BI BEN:BJ BLM:BL BMU:BM BRN:BN BOL:BO BES:BQ
  BRA:BR BHS:BS BTN:BT BVT:BV BWA:BW BLR:BY BLZ:BZ CAN:CA CCK:CC COD:CD
  CAF:CF COG:CG CHE:CH CIV:CI COK:CK CHL:CL CMR:CM CHN:CN COL:CO CRI:CR
  CUB:CU CPV:CV CUW:CW CXR:CX CYP:CY CZE:CZ DEU:DE DJI:DJ DNK:DK DMA:DM
  DOM:DO DZA:DZ ECU:EC EST:EE EGY:EG ESH:EH ERI:ER ESP:ES ETH:ET FIN:FI
  FJI:FJ FLK:FK FSM:FM FRO:FO FRA:FR GAB:GA GBR:GB GRD:GD GEO:GE GUF:GF
  GGY:GG GHA:GH GIB:GI GRL:GL GMB:GM GIN:GN GLP:GP GNQ:GQ GRC:GR SGS:GS
  GTM:GT GUM:GU GNB:GW GUY:GY HKG:HK HMD:HM HND:HN HRV:HR HTI:HT HUN:HU
  IDN:ID IRL:IE ISR:IL IMN:IM IND:IN IOT:IO IRQ:IQ IRN:IR ISL:IS ITA:IT
  JEY:JE JAM:JM JOR:JO JPN:JP KEN:KE KGZ:KG KHM:KH KIR:KI COM:KM KNA:KN
  PRK:KP KOR:KR KWT:KW CYM:KY KAZ:KZ LAO:LA LBN:LB LCA:LC LIE:LI LKA:LK
  LBR:LR LSO:LS LTU:LT LUX:LU LVA:LV LBY:LY MAR:MA MCO:MC MDA:MD MNE:ME
  MAF:MF MDG:MG MHL:MH MKD:MK MLI:ML MMR:MM MNG:MN MAC:MO MNP:MP MTQ:MQ
  MRT:MR MSR:MS MLT:MT MUS:MU MDV:MV MWI:MW MEX:MX MYS:MY MOZ:MZ NAM:NA
  NCL:NC NER:NE NFK:NF NGA:NG NIC:NI NLD:NL NOR:NO NPL:NP NRU:NR NIU:NU
  NZL:NZ OMN:OM PAN:PA PER:PE PYF:PF PNG:PG PHL:PH PAK:PK POL:PL SPM:PM
  PCN:PN PRI:PR PSE:PS PRT:PT PLW:PW PRY:PY QAT:QA REU:RE ROU:RO SRB:RS
  RUS:RU RWA:RW SAU:SA SLB:SB SYC:SC SDN:SD SWE:SE SGP:SG SHN:SH SVN:SI
  SJM:SJ SVK:SK SLE:SL SMR:SM SEN:SN SOM:SO SUR:SR SSD:SS STP:ST SLV:SV
  SXM:SX SYR:SY SWZ:SZ TCA:TC TCD:TD ATF:TF TGO:TG THA:TH TJK:TJ TKL:TK
  TLS:TL TKM:TM TUN:TN TON:TO TUR:TR TTO:TT TUV:TV TWN:TW TZA:TZ UKR:UA
  UGA:UG UMI:UM USA:US URY:UY UZB:UZ VAT:VA VCT:VC VEN:VE VGB:VG VIR:VI
  VNM:VN VUT:VU WLF:WF WSM:WS XKX:XK YEM:YE MYT:YT ZAF:ZA ZMB:ZM ZWE:ZW
`;

const ISO3_TO_ISO2 = new Map(
  ISO3_PAIRS.trim()
    .split(/\s+/)
    .map((pair) => pair.split(":") as [string, string])
);

export const ISO2_CODES: string[] = [...ISO3_TO_ISO2.values()];

const ISO2_TO_ISO3_ALL = new Map([...ISO3_TO_ISO2].map(([iso3, iso2]) => [iso2, iso3]));

export function iso2ToIso3(code: string): string | null {
  return ISO2_TO_ISO3_ALL.get(code) ?? null;
}

export function iso3ToIso2(code: string): string | null {
  return ISO3_TO_ISO2.get(code.trim().toUpperCase()) ?? null;
}

/** Accepts an alpha-2 or alpha-3 code; anything else (e.g. a country name) is unknown. Never slices. */
export function countryToIso2(value: string | null | undefined): string | null {
  const code = (value ?? "").trim().toUpperCase();
  return /^[A-Z]{2}$/.test(code) ? code : iso3ToIso2(code);
}

export function parseDeadline(raw: string | null | undefined): {
  closingAtUtc: string | null;
  closingTimePublished: boolean;
  timezonePublished: boolean;
} {
  const s = (raw ?? "").trim();
  if (/T\d{2}:\d{2}/.test(s)) {
    const hasZone = /(Z|[+-]\d{2}:?\d{2})$/i.test(s);
    // shortcut: with no published zone the notice's wall-clock digits sit in the UTC field, flagged
    // timezonePublished=false; add a local-time column when these need conversion.
    const parsed = new Date(hasZone ? s : `${s}Z`);
    if (!Number.isNaN(parsed.getTime())) {
      return {
        closingAtUtc: parsed.toISOString(),
        closingTimePublished: true,
        timezonePublished: hasZone,
      };
    }
  }
  const date = s.match(/^\d{4}-\d{2}-\d{2}/)?.[0];
  return {
    // End of day only anchors the published date; closingTimePublished=false says there is no time.
    closingAtUtc: date ? `${date}T23:59:59Z` : null,
    closingTimePublished: false,
    timezonePublished: false,
  };
}

/**
 * `open` holds only notices whose published deadline is still ahead; `undated` counts those with no
 * readable deadline, which cannot be confirmed open.
 */
export function splitByDeadline<T extends { deadline: string | null }>(
  notices: T[],
  now: Date = new Date()
): { open: T[]; undated: number } {
  const open: T[] = [];
  let undated = 0;
  for (const notice of notices) {
    const raw = (notice.deadline ?? "").trim();
    // TED also sends a date with a zone and no time ("2026-12-04+01:00"), which Date cannot parse.
    const zoned = raw.match(/^(\d{4}-\d{2}-\d{2})(Z|[+-]\d{2}:\d{2})$/);
    const closes = Date.parse(
      (zoned ? `${zoned[1]}T23:59:59${zoned[2]}` : parseDeadline(raw).closingAtUtc) ?? ""
    );
    if (Number.isNaN(closes)) undated += 1;
    else if (closes > now.getTime()) open.push(notice);
  }
  return { open, undated };
}
