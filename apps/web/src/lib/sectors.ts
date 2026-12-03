// shortcut: CYRKIL's official 42-sector list is not in the repo; replace this table when the owner supplies it
// Built from the CPV 2008 divisions. Python twin: services/core-api/app/modules/tenders/sectors.py
// (tests/sectors_parity.check.ts keeps the two tables identical).

// id|EN|FR|CPV prefixes|HS prefixes|EN synonyms|FR synonyms|AR synonyms
// The first EN / FR synonym is the keyword sent to portals that cannot filter by CPV.
export const SECTOR_TABLE = `
agriculture|Agriculture, farming and fishing products|Produits agricoles et de la pêche|03|01 06 07 08 10 12 13 14|agricultural;agriculture;seeds;livestock;crops;fishery|agricole;semences;bétail;élevage;pêche|زراعة;زراعية;بذور;ماشية
energy-fuels|Energy, fuels and solar|Énergie, carburants et solaire|09|27|solar;fuel;energy;petroleum;diesel;electricity supply;photovoltaic|solaire;carburant;énergie;gazole;photovoltaïque|طاقة;وقود;طاقة شمسية;شمسية
mining|Mining and quarrying products|Produits des mines et carrières|14|25 26|mining;minerals;quarry;aggregates;sand and gravel|minier;minerais;carrière;granulats|تعدين;معادن;محاجر
food|Food and beverages|Alimentation et boissons|15|02 03 04 05 09 11 15 16 17 18 19 20 21 22 23 24|food;beverages;catering supplies;meat;dairy;flour|alimentaire;denrées;boissons;viande;produits laitiers|أغذية;غذائية;مشروبات
farm-machinery|Agricultural machinery|Matériel agricole|16|8432 8433 8434 8436 8701|tractor;agricultural machinery;farm equipment;harvester|tracteur;machine agricole;matériel agricole;moissonneuse|جرارات;معدات زراعية
textiles|Clothing, textiles and leather|Habillement, textiles et cuir|18 19|41 42 43 50 51 52 53 54 55 56 57 58 59 60 61 62 63 64 65|uniforms;textile;clothing;footwear;garments;leather|uniformes;textiles;habillement;vêtements;chaussures;cuir|ملابس;منسوجات;أحذية;أزياء موحدة
printing|Printed matter and paper|Imprimés et papier|22|47 48 49|printing;printed matter;books;publications;paper|impression;imprimés;livres;papeterie;papier|طباعة;مطبوعات;كتب;ورق
chemicals|Chemicals, plastics and rubber|Produits chimiques, plastiques et caoutchouc|24|28 29 32 34 35 36 37 38 39 40|chemicals;chemical;reagents;plastics;rubber;explosives|produits chimiques;chimique;réactifs;plastiques;caoutchouc|كيماويات;مواد كيميائية;بلاستيك;مطاط
fertilisers|Fertilisers|Engrais|2441 2442 2443 2444|31|fertilizer;fertiliser;urea;npk;nitrogen compounds;manure|engrais;fertilisant;urée;amendements|أسمدة;سماد;مخصبات;يوريا
it-hardware|Computers and office equipment|Matériel informatique et de bureau|30|8470 8471 8473|computer;laptop;it equipment;office equipment;printers;hardware|ordinateur;matériel informatique;imprimantes;bureautique|حواسيب;حاسوب;أجهزة كمبيوتر;طابعات
electrical|Electrical equipment and lighting|Équipements électriques et éclairage|31|85|electrical equipment;transformer;generator;cables;lighting;batteries|équipement électrique;transformateur;groupe électrogène;câbles;éclairage|معدات كهربائية;محولات;مولدات;كابلات;إنارة
telecom|Radio, TV and communication equipment|Équipements de télécommunication|32|8517 8525 8527 8528|telecommunication equipment;electronics;radio equipment;network equipment;telephones|équipement de télécommunication;électronique;radiocommunication;téléphones|معدات اتصالات;إلكترونيات;أجهزة لاسلكية
medical|Medical equipment and pharmaceuticals|Équipements médicaux et pharmaceutiques|33|30 33 9018 9019 9020 9021 9022|medical;medical equipment;hospital;pharmaceutical;medicines;vaccines;surgical|médical;hospitalier;pharmaceutique;médicaments;vaccins;chirurgical|طبية;معدات طبية;مستشفى;أدوية;لقاحات
vehicles|Vehicles and transport equipment|Véhicules et matériel de transport|34|86 87 88 89|vehicles;vehicle;trucks;buses;ambulance;railway;aircraft;boats|véhicules;camions;autobus;ferroviaire;aéronefs;bateaux|مركبات;سيارات;شاحنات;حافلات;سكك حديدية
security-defence|Security, fire, police and defence equipment|Équipements de sécurité, incendie, police et défense|35|93|firefighting;security equipment;defence;police equipment;surveillance;ammunition|incendie;équipement de sécurité;défense;police;vidéosurveillance;munitions|إطفاء;معدات أمنية;دفاع;شرطة;مراقبة
sport-culture-goods|Musical, sports and leisure goods|Articles de sport, musique et loisirs|37|92 95|sports equipment;sporting goods;musical instruments;toys;playground equipment|articles de sport;instruments de musique;jouets;aire de jeux|معدات رياضية;آلات موسيقية;ألعاب
lab-instruments|Laboratory, optical and precision instruments|Instruments de laboratoire, d'optique et de précision|38|90|laboratory equipment;laboratory;microscope;measuring instruments;optical|équipement de laboratoire;laboratoire;microscope;instruments de mesure;optique|معدات مختبرات;مختبر;مجاهر;أجهزة قياس
furniture|Furniture, appliances and cleaning products|Mobilier, électroménager et produits d'entretien|39|94|furniture;furnishings;domestic appliances;cleaning products;mattresses|mobilier;meubles;électroménager;produits d'entretien;matelas|أثاث;مفروشات;أجهزة منزلية;منظفات
water-supply|Water supply and collected water|Eau et approvisionnement en eau|41|2201|water;drinking water;potable water|eau;eau potable|مياه;مياه الشرب
industrial-machinery|Industrial, mining and construction machinery|Machines industrielles, minières et de chantier|42 43|84|pump;water pump;machinery;compressor;excavator;valves;turbine;boiler|pompe;pompe à eau;machines;compresseur;excavatrice;vannes;chaudière|مضخات;مضخة;آلات;ضواغط;حفارات;صمامات
construction-materials|Construction materials and metal products|Matériaux de construction et produits métalliques|44|44 45 46 68 69 70 72 73 74 75 76 78 79 80 81 82 83|construction materials;cement;steel;pipes;timber|matériaux de construction;ciment;acier;tuyaux;bois de construction|مواد بناء;إسمنت;حديد;صلب;أنابيب
construction-works|Construction and civil works|Travaux de construction et génie civil|45||construction;civil works;road works;building works;rehabilitation works;bridge|travaux;génie civil;voirie;bâtiment;réhabilitation;construction|إنشاءات;أشغال;بناء;طرق;جسور
software|Software and information systems|Logiciels et systèmes d'information|48||software;information system;erp;database;licences|logiciel;système d'information;progiciel;base de données|برمجيات;برامج;نظم معلومات;قواعد بيانات
repair-maintenance|Repair, maintenance and installation|Réparation, entretien et installation|50 51||maintenance;repair;installation services;servicing|maintenance;réparation;entretien;services d'installation|صيانة;إصلاح;تركيب
hospitality|Hotel, restaurant and retail services|Hôtellerie, restauration et commerce|55||catering;hotel;restaurant services;accommodation|restauration;hôtellerie;traiteur;hébergement|فنادق;تموين;إعاشة
transport-logistics|Transport and logistics services|Services de transport et de logistique|60 63||transport;logistics;freight;shipping;warehousing;travel agency|transport;logistique;fret;entreposage;agence de voyages|نقل;لوجستيات;شحن;تخزين
postal-telecom-services|Postal and telecommunication services|Services postaux et de télécommunication|64||postal services;courier;telecommunication services;internet services|services postaux;courrier;services de télécommunication;accès internet|بريد;خدمات اتصالات;إنترنت
utilities|Public utilities|Services publics en réseau|65||utilities;water distribution;gas distribution;electricity distribution|services d'utilité publique;distribution d'eau;distribution de gaz;distribution d'électricité|مرافق عامة;توزيع المياه;توزيع الكهرباء
financial|Financial and insurance services|Services financiers et d'assurance|66||insurance;financial services;banking;audit of accounts|assurance;services financiers;bancaire|تأمين;خدمات مالية;مصرفية
real-estate|Real estate services|Services immobiliers|70||real estate;property management;leasing of buildings|immobilier;gestion immobilière;location d'immeubles|عقارات;إدارة الأملاك
engineering|Architecture and engineering services|Services d'architecture et d'ingénierie|71||engineering services;architecture;design and supervision;surveying;feasibility study|ingénierie;architecture;maîtrise d'œuvre;topographie;étude de faisabilité|خدمات هندسية;هندسة معمارية;إشراف هندسي;دراسة جدوى
it-services|IT services|Services informatiques|72||it services;software development;cybersecurity;data processing;web development|services informatiques;développement logiciel;cybersécurité;infogérance|خدمات تقنية المعلومات;تطوير البرمجيات;أمن سيبراني
research|Research and development|Recherche et développement|73||research;research and development;r and d|recherche;recherche et développement|بحث علمي;البحث والتطوير;أبحاث
public-administration|Administration, defence and social security services|Services d'administration publique et de sécurité sociale|75||public administration;social security;civil defence services|administration publique;sécurité sociale|إدارة عامة;ضمان اجتماعي
oil-gas-services|Oil and gas industry services|Services à l'industrie pétrolière et gazière|76||drilling services;oilfield;oil and gas services|forage pétrolier;services pétroliers|خدمات النفط;حقول النفط
agri-forestry-services|Agricultural, forestry and horticultural services|Services agricoles, forestiers et horticoles|77||forestry;landscaping;horticultural;pest control in agriculture|sylviculture;espaces verts;horticole;forestier|غابات;بستنة;تنسيق الحدائق
business-services|Business, legal and consulting services|Services aux entreprises, juridiques et de conseil|79||consulting;consultancy;legal services;marketing;recruitment;security guard;translation services|conseil;services juridiques;recrutement;gardiennage;traduction|استشارات;خدمات قانونية;تسويق;توظيف;حراسة
education|Education and training services|Services d'enseignement et de formation|80||training;education;teaching;capacity building|formation;enseignement;éducation|تدريب;تعليم;بناء القدرات
health-social|Health and social work services|Services de santé et d'action sociale|85||health services;social services;social work;healthcare|services de santé;action sociale;services sociaux;soins|خدمات صحية;رعاية صحية;خدمات اجتماعية
environment|Sewage, waste, cleaning and environmental services|Assainissement, déchets, nettoyage et environnement|90||waste;sewage;cleaning services;sanitation;environmental;recycling|déchets;assainissement;nettoyage;environnement;recyclage|نفايات;صرف صحي;نظافة;بيئة;تدوير
culture-services|Recreation, culture and sport services|Services récréatifs, culturels et sportifs|92||cultural services;museum;entertainment;broadcasting;event organisation|services culturels;musée;spectacles;audiovisuel|خدمات ثقافية;متاحف;ترفيه;إذاعة
other-services|Other community and personal services|Autres services collectifs et personnels|98||laundry;funeral services;community services|blanchisserie;pompes funèbres;services communautaires|غسيل الملابس;خدمات جنائزية;خدمات مجتمعية
`;

export interface Sector {
  id: string;
  en: string;
  fr: string;
  cpv: string[];
  hs: string[];
  synonyms: { en: string[]; fr: string[]; ar: string[] };
}

export const SECTORS: Sector[] = SECTOR_TABLE.trim()
  .split("\n")
  .map((line) => {
    const [id, en, fr, cpv, hs, synEn, synFr, synAr] = line.trim().split("|");
    return {
      id,
      en,
      fr,
      cpv: cpv.split(" ").filter(Boolean),
      hs: hs.split(" ").filter(Boolean),
      synonyms: { en: synEn.split(";"), fr: synFr.split(";"), ar: synAr.split(";") },
    };
  });

export const sectorById = (id: string): Sector | undefined => SECTORS.find((s) => s.id === id);

/** Lower case, no accents, single spaces: the form both sides of every text match are put in. */
export function foldText(text: string): string {
  return text
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

// Whole words, allowing a plural ending and the Arabic article.
const PHRASES = SECTORS.flatMap((s) =>
  [...s.synonyms.en, ...s.synonyms.fr, ...s.synonyms.ar].map((word) => {
    const folded = foldText(word);
    return { id: s.id, length: folded.length, pattern: new RegExp(`(?<= )(?:و?ال)?${folded}(?:s|es|x)?(?= )`, "gu") };
  })
);

const hits = (padded: string, pattern: RegExp) => padded.search(pattern) >= 0;

/** The sector of the longest synonym found in the text; ties go to the earlier table row. */
export function sectorFromText(text: string): string | null {
  const padded = ` ${foldText(text)} `;
  let best: { id: string; length: number } | null = null;
  for (const p of PHRASES) {
    if ((!best || p.length > best.length) && hits(padded, p.pattern)) best = p;
  }
  return best?.id ?? null;
}

/** The folded text without the words that named the sector. */
export function stripSectorWords(text: string, id: string): string {
  let padded = ` ${foldText(text)} `;
  for (const p of PHRASES.filter((x) => x.id === id).sort((a, b) => b.length - a.length)) {
    padded = padded.replace(p.pattern, "");
  }
  return padded.replace(/ +/g, " ").trim();
}

function longestPrefix(code: string, key: "cpv" | "hs"): string | null {
  let best: { id: string; length: number } | null = null;
  for (const s of SECTORS) {
    for (const prefix of s[key]) {
      if (code.startsWith(prefix) && (!best || prefix.length > best.length)) best = { id: s.id, length: prefix.length };
    }
  }
  return best?.id ?? null;
}

/** Sector of an 8-digit CPV code (check digit allowed); anything else is unknown. */
export function sectorForCpv(code: string): string | null {
  const m = code.trim().match(/^(\d{8})(?:-\d)?$/);
  return m ? longestPrefix(m[1], "cpv") : null;
}

export function sectorForHs(code: string): string | null {
  const digits = code.replace(/[.\s]/g, "");
  return /^\d{2,10}$/.test(digits) ? longestPrefix(digits, "hs") : null;
}

export function cpvPrefixesForSector(id: string): string[] {
  return sectorById(id)?.cpv ?? [];
}

/** A published CPV code decides; a notice with none is matched on the sector's words. */
export function noticeMatchesSector(cpvCodes: string[], text: string, id: string): boolean {
  const cpv = cpvCodes.filter((c) => sectorForCpv(c));
  // A division such as 24 also covers its split-out groups such as 2444.
  if (cpv.length > 0) return cpv.some((c) => cpvPrefixesForSector(id).some((p) => c.trim().startsWith(p)));
  const padded = ` ${foldText(text)} `;
  return PHRASES.some((p) => p.id === id && hits(padded, p.pattern));
}
