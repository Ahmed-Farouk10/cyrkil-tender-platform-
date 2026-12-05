"""Supplier certificate status (SEC-07, SUP-01/02): a supplier's own declaration is never COMPLIANT,
and no default expiry date is ever invented."""

from datetime import date
from types import SimpleNamespace
from uuid import uuid4

import pytest
from pydantic import ValidationError

from app.modules.diff.rules import evaluate_supplier_certs
from app.modules.suppliers.service import AddSupplierRequest

MIN_VALID = date(2027, 6, 1)


def _cert(code: str, status: str = "VERIFIED", expires: date = date(2028, 1, 1)) -> SimpleNamespace:
    return SimpleNamespace(
        id=uuid4(), cert_code=code, expires_at=expires, verification_status=status
    )


def test_unverified_required_certificate_needs_review_not_compliant() -> None:
    # Fails on the unchanged code: the status is NON_COMPLIANT (unverified certs are dropped as "missing").
    status, gaps = evaluate_supplier_certs([_cert("ISO 9001:2015", "NEEDS_REVIEW")], ["ISO 9001:2015"], MIN_VALID)
    assert status == "NEEDS_REVIEW"
    assert gaps and "not yet verified" in gaps[0]


def test_verified_valid_certificate_is_compliant() -> None:
    # Passes on the unchanged code too; kept so the fix cannot tighten a correct result.
    status, gaps = evaluate_supplier_certs([_cert("ISO 9001:2015")], ["ISO 9001:2015"], MIN_VALID)
    assert status == "COMPLIANT" and gaps == []


def test_missing_required_certificate_is_non_compliant() -> None:
    status, _ = evaluate_supplier_certs([], ["ISO 9001:2015"], MIN_VALID)
    assert status == "NON_COMPLIANT"


def test_verified_but_expired_certificate_is_non_compliant() -> None:
    status, _ = evaluate_supplier_certs([_cert("ISO 9001:2015", expires=date(2027, 1, 1))], ["ISO 9001:2015"], MIN_VALID)
    assert status == "NON_COMPLIANT"


def test_declared_certificate_without_expiry_is_rejected_not_defaulted() -> None:
    # Fails on the unchanged code: the request is accepted and a date 365 days ahead is invented.
    with pytest.raises(ValidationError):
        AddSupplierRequest(legal_name="Acme Pumps", origin_country="DE", cert_codes=["ISO 9001:2015"])


def test_declared_certificate_with_expiry_is_accepted() -> None:
    body = AddSupplierRequest(
        legal_name="Acme Pumps", origin_country="DE", cert_codes=["ISO 9001:2015"], cert_expires_at=date(2028, 1, 1)
    )
    assert body.cert_expires_at == date(2028, 1, 1)


def test_request_without_certificates_needs_no_expiry() -> None:
    assert AddSupplierRequest(legal_name="Acme Pumps", origin_country="DE").cert_expires_at is None
