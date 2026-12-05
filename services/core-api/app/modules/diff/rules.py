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
    """Evaluate supplier certificates against the required codes.

    Only a VERIFIED, unexpired certificate satisfies a requirement. A declared but unverified one is
    NEEDS_REVIEW (never COMPLIANT); a missing or expired one is NON_COMPLIANT.
    """
    hard: list[tuple[int, str]] = []
    review: list[tuple[int, str]] = []
    by_code: dict[str, list[SupplierCertificate]] = {}
    for cert in certs:
        by_code.setdefault(cert.cert_code, []).append(cert)

    for index, req_cert in enumerate(required_certs):
        matching = by_code.get(req_cert, [])
        verified = [c for c in matching if c.verification_status == "VERIFIED"]
        if any(c.expires_at >= min_valid_date for c in verified):
            continue
        if not matching:
            hard.append((index, f"Missing required certificate: {req_cert}"))
        elif not verified:
            review.append((index, f"Certificate {req_cert} is declared but not yet verified"))
        else:
            latest_exp = max(c.expires_at for c in verified)
            hard.append(
                (
                    index,
                    f"Certificate {req_cert} expires {latest_exp.isoformat()} before required validity date {min_valid_date.isoformat()}",
                )
            )

    gaps = [text for _, text in sorted(hard + review)]
    if hard:
        status = "NON_COMPLIANT"
    elif review:
        status = "NEEDS_REVIEW"
    else:
        status = "COMPLIANT"
    return status, gaps
