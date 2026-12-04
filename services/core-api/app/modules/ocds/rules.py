"""Pure OCDS 1.1 mapping of one tender into a release package. No I/O.

One release per version, one for the award when one is linked, and one for a cancellation. The last release in the
package is the latest state. Unconfirmed AI HS suggestions are never exported as classifications.
Money and quantities stay Decimal until `ocds_json` writes them, so no value is rounded by a float.
"""

import json
from dataclasses import dataclass, field
from datetime import UTC, date, datetime
from decimal import Decimal
from typing import Any
from uuid import UUID

OCDS_VERSION = "1.1"
PUBLISHER_NAME = "CYRKIL tender platform"
PREFIX_NOTE = (
    "The cyrkil- prefix is a local identifier. It is not registered with the Open Contracting Partnership."
)
# Portals whose external_ref already is the publisher's own OCID (DNCP stores its OCID as the reference).
OCID_REF_PORTALS = frozenset({"DNCP_PY"})
# Human-entered or confirmed HS sources. AI_SUGGESTED and UNKNOWN are never exported as classifications.
EXPORTABLE_HS_SOURCES = frozenset({"OFFICIAL_NOTICE", "ENTERED", "CONFIRMED"})
_STATUS_BY_NOTICE = {"OPEN": "active", "CLOSED": "active", "AWARDED": "complete", "CANCELLED": "cancelled"}


@dataclass(frozen=True)
class OcdsItem:
    item_code: str
    description: str
    quantity: Decimal | None
    unit: str | None
    cpv_code: str | None
    hs_code: str | None
    hs_source: str


@dataclass(frozen=True)
class OcdsVersion:
    version_number: int
    change_type: str
    published_at: datetime
    closing_at_utc: datetime | None
    closing_time_published: bool
    official_source_url: str | None
    items: list[OcdsItem] = field(default_factory=list)


@dataclass(frozen=True)
class OcdsTender:
    id: UUID
    external_ref: str
    source_portal: str
    title: str
    buyer_name: str
    buyer_country: str
    notice_status: str
    is_simulated_seed: bool


@dataclass(frozen=True)
class OcdsAward:
    notice_ref: str
    winner_name: str | None
    winner_country: str | None
    awarded_value: Decimal | None
    currency: str | None
    awarded_on: date | None


def source_ocid(tender: OcdsTender) -> str:
    """The publisher's own OCID when the source publishes one; otherwise a local cyrkil- identifier."""
    if tender.source_portal in OCID_REF_PORTALS and tender.external_ref:
        return tender.external_ref
    return f"cyrkil-{tender.id}"


def _iso(moment: datetime) -> str:
    return moment.astimezone(UTC).isoformat()


def _party_id(country: str, name: str) -> str:
    return f"{country}-{name}"


def _item(item: OcdsItem) -> dict[str, Any]:
    out: dict[str, Any] = {"id": item.item_code, "description": item.description}
    if item.cpv_code:
        out["classification"] = {"scheme": "CPV", "id": item.cpv_code}
    if item.hs_code and item.hs_source in EXPORTABLE_HS_SOURCES:
        out["additionalClassifications"] = [{"scheme": "HS", "id": item.hs_code}]
    if item.quantity is not None:
        out["quantity"] = item.quantity
    if item.unit:
        out["unit"] = {"name": item.unit}
    return out


def _tender_block(tender: OcdsTender, version: OcdsVersion, status: str) -> dict[str, Any]:
    block: dict[str, Any] = {
        "id": tender.external_ref,
        "title": tender.title,
        "status": status,
        "procuringEntity": {"id": _party_id(tender.buyer_country, tender.buyer_name), "name": tender.buyer_name},
        "items": [_item(i) for i in version.items],
    }
    if version.closing_at_utc is not None and version.closing_time_published:
        block["tenderPeriod"] = {"endDate": _iso(version.closing_at_utc)}
    if version.official_source_url:
        block["documents"] = [
            {
                "id": f"notice-{version.version_number}",
                "documentType": "tenderNotice",
                "url": version.official_source_url,
                "datePublished": _iso(version.published_at),
            }
        ]
    return block


def build_package(
    tender: OcdsTender,
    versions: list[OcdsVersion],
    award: OcdsAward | None,
    generated_at: datetime,
) -> dict[str, Any]:
    ocid = source_ocid(tender)
    status = _STATUS_BY_NOTICE.get(tender.notice_status, "active")
    releases: list[dict[str, Any]] = []
    ordered = sorted(versions, key=lambda v: v.version_number)
    for index, version in enumerate(ordered):
        release_tag = "tender" if index == 0 else "tenderUpdate"
        release: dict[str, Any] = {
            "ocid": ocid,
            "id": f"{ocid}-v{version.version_number:03d}",
            "date": _iso(version.published_at),
            "tag": [release_tag],
            "initiationType": "tender",
            "tender": _tender_block(tender, version, status),
        }
        if index > 0:
            release["tender"]["amendments"] = [
                {"description": f"Version {version.version_number}: {version.change_type}"}
            ]
        releases.append(release)

    if award is not None and award.awarded_on is not None:
        winner = award.winner_name or "Not published"
        supplier: dict[str, Any] = {"name": winner}
        if award.winner_name and award.winner_country:
            supplier["id"] = _party_id(award.winner_country, award.winner_name)
        award_block: dict[str, Any] = {
            "id": award.notice_ref,
            "status": "active",
            "date": _iso(datetime.combine(award.awarded_on, datetime.min.time(), tzinfo=UTC)),
            "suppliers": [supplier],
        }
        if award.awarded_value is not None and award.currency:
            award_block["value"] = {"amount": award.awarded_value, "currency": award.currency}
        releases.append(
            {
                "ocid": ocid,
                "id": f"{ocid}-award-{award.notice_ref}",
                "date": award_block["date"],
                "tag": ["award"],
                "initiationType": "tender",
                "awards": [award_block],
            }
        )

    if tender.notice_status == "CANCELLED":
        releases.append(
            {
                "ocid": ocid,
                "id": f"{ocid}-cancelled",
                # The cancellation moment is not stored; the last official version is the latest dated fact.
                "date": _iso(ordered[-1].published_at),
                "tag": ["tenderCancellation"],
                "initiationType": "tender",
                "tender": {"id": tender.external_ref, "status": "cancelled", "title": tender.title},
            }
        )

    description = PREFIX_NOTE if ocid.startswith("cyrkil-") else "Identifier published by the source."
    if tender.is_simulated_seed:
        description = f"SIMULATED TRIAL SEED, not a real tender. {description}"
    return {
        "version": OCDS_VERSION,
        "publisher": {"name": PUBLISHER_NAME},
        "publishedDate": _iso(generated_at),
        "description": description,
        "releases": releases,
    }


def ocds_json(value: Any) -> str:
    """JSON text of a package. Decimal becomes a bare JSON number with its exact digits; floats are refused."""
    if isinstance(value, Decimal):
        if not value.is_finite():
            raise ValueError("OCDS numbers must be finite")
        return format(value.normalize(), "f")
    if isinstance(value, float):
        raise TypeError("money and quantities must be Decimal, never float")
    if isinstance(value, dict):
        return "{" + ", ".join(f"{json.dumps(k)}: {ocds_json(v)}" for k, v in value.items()) + "}"
    if isinstance(value, list):
        return "[" + ", ".join(ocds_json(v) for v in value) + "]"
    return json.dumps(value)
