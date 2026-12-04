"""Certificate rule shared by addendum re-evaluation and item compliance, and the section reset an addendum or a changed enquiry reply both apply."""

from collections.abc import Sequence
from datetime import date
from uuid import UUID

from app.db.models import BidSection, SupplierCertificate

# Sections whose approval no longer holds once the tender's conditions change.
REAPPROVAL_FROM_STATUSES = frozenset({"APPROVED", "IN_REVIEW"})


def reset_sections_for_reapproval(sections: Sequence[BidSection], default_reviewer_id: UUID | None) -> list[str]:
    """Send APPROVED and IN_REVIEW sections back to NEEDS_REAPPROVAL, in the order given. Returns their keys.

    A section with no reviewer gets the tender's default technical reviewer, when there is one.
    """
    keys: list[str] = []
    for section in sections:
        if section.status in REAPPROVAL_FROM_STATUSES:
            section.status = "NEEDS_REAPPROVAL"
            section.version += 1
            if section.assigned_reviewer_id is None and default_reviewer_id is not None:
                section.assigned_reviewer_id = default_reviewer_id
            keys.append(section.section_key)
    return keys


def evaluate_supplier_certs(
    certs: list[SupplierCertificate],
    required_certs: list[str],
    min_valid_date: date,
) -> tuple[str, list[str]]:
    """Deterministically evaluate supplier certificates against required certs and expiry."""
    gaps: list[str] = []
    by_code: dict[str, list[SupplierCertificate]] = {}
    for cert in certs:
        if cert.verification_status == "VERIFIED":
            by_code.setdefault(cert.cert_code, []).append(cert)

    for req_cert in required_certs:
        matching = by_code.get(req_cert, [])
        if not matching:
            gaps.append(f"Missing required certificate: {req_cert}")
            continue
        valid_matching = [c for c in matching if c.expires_at >= min_valid_date]
        if not valid_matching:
            latest_exp = max(c.expires_at for c in matching)
            gaps.append(
                f"Certificate {req_cert} expires {latest_exp.isoformat()} before required validity date {min_valid_date.isoformat()}"
            )

    status = "NON_COMPLIANT" if gaps else "COMPLIANT"
    return status, gaps
