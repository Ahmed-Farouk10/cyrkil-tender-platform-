"""Certificate rule shared by addendum re-evaluation and item compliance."""

from datetime import date

from app.db.models import SupplierCertificate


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
