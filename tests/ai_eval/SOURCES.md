# Evaluation fixtures: sources, licence, checksums

Each fixture is one public French procurement notice (avis de marché) published on BOAMP (boamp.fr). They were
downloaded on 2026-12-04 from the public PDF links on boamp.fr, with no login. Each `notice.pdf` has a text layer
(checked with pypdf) and is under 2 MB. The runner refuses any file whose sha256 differs from the table below.

**Licence.** The boamp.fr legal notice states: "Sauf mention contraire, tous les contenus de ce site sont sous licence
etalab-2.0" (Licence Ouverte 2.0, which permits reuse with attribution). This is the site-wide statement, not a
per-notice licence; the notices carry no separate licence text. Attribution: BOAMP, the notice number shown in each row.

**Official form.** The BOAMP PDF extracts are not the official format. Each notice's own text says so and gives the
official notice address (`https://www.boamp.fr/pages/avis/?q=idweb:<notice number>`).

| Fixture | Notice | Source URL (PDF) | Pages | Downloaded | sha256 |
|---|---|---|---|---|---|
| boamp-25-111815 | BOAMP 25-111815 (Villeneuve-le-Roi, catering framework) | https://www.boamp.fr/telechargements/FILES/PDF/2025/10/25-111815.pdf | 13 | 2026-12-04 | 16f5838c2c6d240629b1df3318af3109cd51af836fb611d28e2d530abbef61b2 |
| boamp-25-37720 | BOAMP 25-37720 (Côte d'Azur Habitat, heating maintenance) | https://www.boamp.fr/telechargements/FILES/PDF/2025/04/25-37720.pdf | 19 | 2026-12-04 | 347ba63ab9bac287f85c2ce21d4aa3a661e6b82c1babd9bffb8ddc8d3802a950 |
| boamp-26-104989 | BOAMP 26-104989 (Brignoles, waste collection, 2 lots) | https://www.boamp.fr/telechargements/FILES/PDF/2026/10/26-104989.pdf | 7 | 2026-12-04 | d157d8f6cbcd54d1aef9543d0f1e0079e2a5151a909f08395a1f00d19b117040 |
| boamp-26-35389 | BOAMP 26-35389 (Ile de France Mobilités, property assistance) | https://www.boamp.fr/telechargements/FILES/PDF/2026/04/26-35389.pdf | 6 | 2026-12-04 | 2036fbfc3a21fc0372d587ce4b7988da8331f02d41422939c63ef23551eee645 |
| boamp-26-64087 | BOAMP 26-64087 (Drancy, illegal dumping clearance) | https://www.boamp.fr/telechargements/FILES/PDF/2026/06/26-64087.pdf | 6 | 2026-12-04 | c59bb8fcd2445b62822cceebc11bac2b1aa2a74f3add8d4cc871107edb9c41fb |
| boamp-26-74324 | BOAMP 26-74324 (Ecole polytechnique, ultra-high-speed camera) | https://www.boamp.fr/telechargements/FILES/PDF/2026/07/26-74324.pdf | 4 | 2026-12-04 | 2c4fa9ca3cb927d13a2de8ec592c1fc8623e8f60f1a09358776ae7d715efc11b |

## Checked and not used

- **World Bank bidding documents** (thedocs.worldbank.org, documents1.worldbank.org): the request-for-bids copies say
  "may be used and reproduced for non-commercial purposes only". That does not meet the reuse condition. The works
  template is also 15.8 MB.
- **UK Contracts Finder attachment** (Defra invitation to tender, 892 KB): page 2 states OGL v3.0, but page 4 says the
  ITT "is subject to copyright" and restricts distribution. The terms conflict, so it is excluded.
- **TED notices** (ted.europa.eu): the PDF endpoints return a human-verification challenge to automated download. It
  was not bypassed. TED reuse is under Commission Decision 2011/833/EU, but no TED file is included.
