"""Unit tests for LandedCostCalculateRequest validation and LandedCostService."""

from decimal import Decimal
from uuid import uuid4

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from pydantic import ValidationError

from app.modules.costing.router import router as costing_router
from app.modules.costing.service import LandedCostCalculateRequest, LandedCostService


def _base_payload(**overrides: object) -> dict[str, object]:
    payload: dict[str, object] = {
        "incoterm": "FOB",
        "currency": "EUR",
        "pricing_basis": "CONFIRMED_QUOTE",
        "goods_value": Decimal("100000.0000"),
        "export_freight": Decimal("4500.0000"),
        "marine_insurance": Decimal("750.0000"),
        "customs_duty_rate": Decimal("0.05"),
        "port_handling": Decimal("1200.0000"),
        "inland_transport": Decimal("1800.0000"),
        "bank_guarantee_fee": Decimal("950.0000"),
        "duty_exempt": False,
        "transit_days": 18,
    }
    payload.update(overrides)
    return payload


def test_customs_duty_rate_above_one_raises_validation_error() -> None:
    with pytest.raises(ValidationError):
        LandedCostCalculateRequest(**_base_payload(customs_duty_rate=Decimal("1.5")))


def test_customs_duty_rate_negative_raises_validation_error() -> None:
    with pytest.raises(ValidationError):
        LandedCostCalculateRequest(**_base_payload(customs_duty_rate=Decimal("-0.01")))


def test_customs_duty_rate_above_one_returns_422_http() -> None:
    app = FastAPI()
    app.include_router(costing_router)
    client = TestClient(app)

    response = client.post(
        f"/api/v1/tenders/{uuid4()}/landed-cost/calculate",
        headers={"X-Tenant-ID": str(uuid4())},
        json={
            "incoterm": "FOB",
            "currency": "EUR",
            "pricing_basis": "CONFIRMED_QUOTE",
            "goods_value": "100000.0000",
            "customs_duty_rate": "1.5",
        },
    )
    assert response.status_code == 422


def test_landed_cost_service_calculates_five_percent_duty() -> None:
    service = LandedCostService()
    req = LandedCostCalculateRequest(**_base_payload(customs_duty_rate=Decimal("0.05")))
    res = service.calculate(tenant_id=uuid4(), tender_id=uuid4(), payload=req)

    assert res.customs_duty_rate == "0.0500"
    # Duty is on the CIF customs value (goods 100,000 + freight 4,500 + insurance 750), not goods alone.
    assert res.breakdown.customs_duty == "5262.5000"
    assert res.breakdown.total_landed_cost == "114462.5000"


def test_landed_cost_service_accepts_boundary_duty_rate_one() -> None:
    service = LandedCostService()
    req = LandedCostCalculateRequest(
        **_base_payload(
            goods_value=Decimal("1000.0000"),
            export_freight=Decimal("0"),
            marine_insurance=Decimal("0"),
            port_handling=Decimal("0"),
            inland_transport=Decimal("0"),
            bank_guarantee_fee=Decimal("0"),
            customs_duty_rate=Decimal("1"),
        )
    )
    res = service.calculate(tenant_id=uuid4(), tender_id=uuid4(), payload=req)

    assert res.customs_duty_rate == "1.0000"
    assert res.breakdown.customs_duty == "1000.0000"
    assert res.breakdown.total_landed_cost == "2000.0000"
