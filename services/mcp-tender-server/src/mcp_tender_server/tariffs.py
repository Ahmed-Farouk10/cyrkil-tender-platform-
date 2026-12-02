"""HS tariff and market-entry lookup table for read-only MCP access."""

from typing import Any

HS_TARIFF_SCHEDULES: dict[str, dict[str, Any]] = {
    "8413.70": {
        "hs_code": "8413.70",
        "description": "Other centrifugal pumps (including municipal submersible / dry-pit sewage pumping units)",
        "default_cpv": "42122220-8",
        "routes": {
            "DE->FR": {
                "customs_duty_rate": "0.0000",
                "customs_treatment": "EU Single Market (0% Intra-EU Duty)",
                "entry_requirements": [
                    "CE Machinery Directive 2006/42/EC",
                    "EU Ecodesign Reg. 2019/1781 (IEC 60034-30-1 IE4 for 75-200 kW motors)",
                    "EN 12050-1 Wastewater Lifting Plant Conformity",
                ],
                "last_checked": "2026-12-01",
                "official_source": "https://trade.ec.europa.eu/access-to-markets/en/home",
            },
            "IT->FR": {
                "customs_duty_rate": "0.0000",
                "customs_treatment": "EU Single Market (0% Intra-EU Duty)",
                "entry_requirements": [
                    "CE Machinery Directive 2006/42/EC",
                    "EU Ecodesign Reg. 2019/1781 (IEC 60034-30-1 IE4 for 75-200 kW motors)",
                    "EN 12050-1 Wastewater Lifting Plant Conformity",
                ],
                "last_checked": "2026-12-01",
                "official_source": "https://trade.ec.europa.eu/access-to-markets/en/home",
            },
            "CN->FR": {
                "customs_duty_rate": "0.0170",
                "customs_treatment": "EU MFN Third-Country Tariff (1.7% ad valorem)",
                "entry_requirements": [
                    "EU Customs Import Declaration (SAD)",
                    "CE Machinery Directive 2006/42/EC + EU Authorized Representative",
                    "IEC 60034-30-1 IE4 Accredited Lab Test Report",
                ],
                "last_checked": "2026-12-01",
                "official_source": "https://ec.europa.eu/taxation_customs/dds2/taric/taric_consultation.jsp",
            },
            "TR->FR": {
                "customs_duty_rate": "0.0000",
                "customs_treatment": "EU-Turkey Customs Union (A.TR Movement Certificate, 0%)",
                "entry_requirements": [
                    "A.TR Movement Certificate",
                    "CE Machinery Directive 2006/42/EC",
                    "IEC 60034-30-1 IE4 Test Report",
                ],
                "last_checked": "2026-12-01",
                "official_source": "https://trade.ec.europa.eu/access-to-markets/en/home",
            },
        },
    }
}


def lookup_tariff(hs_code: str, origin_country: str, dest_country: str) -> dict[str, Any]:
    """Return read-only tariff and entry requirements for an HS code and corridor."""
    normalized_hs = hs_code.strip()
    corridor = f"{origin_country.strip().upper()}->{dest_country.strip().upper()}"
    entry = HS_TARIFF_SCHEDULES.get(normalized_hs)
    if not entry:
        return {
            "hs_code": normalized_hs,
            "corridor": corridor,
            "status": "NEEDS_REVIEW",
            "message": "HS code not in local tariff catalog; human verification required.",
        }
    route_info = entry["routes"].get(corridor)
    if not route_info:
        return {
            "hs_code": normalized_hs,
            "description": entry["description"],
            "corridor": corridor,
            "status": "NEEDS_REVIEW",
            "message": f"Corridor {corridor} tariff not cached; verify via EU TARIC / ITC MacMap.",
        }
    return {
        "hs_code": normalized_hs,
        "description": entry["description"],
        "default_cpv": entry["default_cpv"],
        "corridor": corridor,
        "status": "VERIFIED",
        **route_info,
    }
