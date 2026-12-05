"""Landed cost per Incoterm: reference numbers from the COO audit (FUN-04, LCC-03/04).

Assumed inputs (the audit publishes its totals, not its inputs; these are the inputs that
reproduce both audit totals, and the split between freight, insurance, port and inland is an assumption):
- goods_value 100,000.0000 (ex-works for EXW; the all-in price for DDP)
- export_freight 1,500.0000 and marine_insurance 370.0000 (together 1,870.0000)
- customs_duty_rate 0.05
- port_handling 120.0000 and inland_transport 210.0000 (together 330.0000)
- bank_guarantee_fee 0 (kept at zero so the DDP total is the goods price alone)

Arithmetic:
- EXW: duty on the CIF customs value = 5% x (100,000 + 1,870) = 5,093.50, so the total is
  100,000 + 1,870 + 5,093.50 + 330 = 107,293.50. The audit's previous 107,200 is the same total
  with duty on goods only (5% x 100,000 = 5,000), so the 93.50 gap is the duty on freight and insurance.
- DDP: the seller pays every leg and the duty, so the buyer's landed cost is the price, 100,000.
"""

from decimal import Decimal
from uuid import uuid4

import pytest

from app.modules.costing.service import LandedCostCalculateRequest, LandedCostService

AUDIT_INPUTS = {
    "currency": "EUR",
    "pricing_basis": "CONFIRMED_QUOTE",
    "goods_value": Decimal("100000"),
    "export_freight": Decimal("1500"),
    "marine_insurance": Decimal("370"),
    "customs_duty_rate": Decimal("0.05"),
    "port_handling": Decimal("120"),
    "inland_transport": Decimal("210"),
    "bank_guarantee_fee": Decimal("0"),
    "duty_exempt": False,
    "transit_days": 30,
}


def _calc(incoterm: str, **overrides: object) -> dict[str, str]:
    payload = LandedCostCalculateRequest(**{**AUDIT_INPUTS, "incoterm": incoterm, **overrides})
    result = LandedCostService().calculate(uuid4(), uuid4(), payload)
    return result.breakdown.model_dump() | {"normalized_legs": result.normalized_legs}


def test_exw_total_matches_audit_reference() -> None:
    # Fails on the unchanged code: duty is taken on goods only, giving 107,200.0000.
    assert _calc("EXW")["total_landed_cost"] == "107293.5000"


def test_exw_duty_is_on_cif_customs_value() -> None:
    # Fails on the unchanged code: customs_duty is 5000.0000 (goods only) instead of 5093.5000.
    assert _calc("EXW")["customs_duty"] == "5093.5000"


def test_ddp_total_equals_price_and_never_adds_duty_or_transport() -> None:
    # Fails on the unchanged code: duty 5000.0000 is added on top of the DDP price, giving 105,000.0000.
    result = _calc("DDP")
    assert result["total_landed_cost"] == "100000.0000"
    assert result["customs_duty"] == "0.0000"
    assert result["port_handling"] == "0.0000"
    assert result["inland_transport"] == "0.0000"


@pytest.mark.parametrize(
    ("incoterm", "expected_total", "expected_normalized"),
    [
        # CIF/CIP: the price already includes freight and insurance, so the buyer pays 5% duty on the 100,000
        # price, plus port (120) and inland (210): 100,000 + 5,000 + 330 = 105,330.
        ("CIF", "105330.0000", ["export_freight", "marine_insurance"]),
        ("CIP", "105330.0000", ["export_freight", "marine_insurance"]),
        # DAP: the seller also pays inland to the named place; the buyer keeps duty and import port handling:
        # 100,000 + 5,000 + 120 = 105,120.
        ("DAP", "105120.0000", ["export_freight", "marine_insurance", "inland_transport"]),
    ],
)
def test_seller_paid_legs_are_not_added_to_buyer_cost(
    incoterm: str, expected_total: str, expected_normalized: list[str]
) -> None:
    # Fails on the unchanged code for DAP: inland_transport is not zeroed, so the total is 105,450.
    result = _calc(incoterm)
    assert result["normalized_legs"] == expected_normalized
    assert result["total_landed_cost"] == expected_total
