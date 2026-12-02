"""Deterministic shaping of analytics results: scope disclaimers, demand split, award inference."""

from collections import defaultdict
from decimal import ROUND_HALF_UP, Decimal
from statistics import median
from typing import Any

import duckdb

from app import queries

AWARD_REASONS_NOT_PUBLISHED = "Award reasons not published"
EXCLUSION_REASONS_NOT_PUBLISHED = "Exclusion reasons not published"
Q4 = Decimal("0.0001")


def _s(value: Any) -> Any:
    """JSON-safe scalar: Decimal -> exact string, date -> ISO string."""
    if isinstance(value, Decimal):
        return str(value.quantize(Q4, ROUND_HALF_UP))
    if hasattr(value, "isoformat"):
        return value.isoformat()
    return value


def _scope(cur: duckdb.DuckDBPyConnection) -> tuple[dict[str, Any], dict[str, Any]]:
    s = queries.fetch_scope(cur)
    data_scope = {
        "seed_badge": "SIMULATED TRIAL SEED" if s["all_simulated"] else None,
        "is_simulated_seed": bool(s["all_simulated"]),
        "seed_badges": s["seed_badges"] or [],
        "source_datasets": s["source_datasets"] or [],
        "record_count": s["record_count"],
        "buyer_countries": s["buyer_countries"] or [],
        "cpv_codes": s["cpv_codes"] or [],
        "hs_codes": s["hs_codes"] or [],
        "disclaimer": (
            "Covers only the award-register records listed in this dataset. "
            "It is NOT total market volume and must not be read as such."
        ),
    }
    period_covered = {
        "from": _s(s["period_from"]),
        "to": _s(s["period_to"]),
        "basis": "notice_published_on",
    }
    return data_scope, period_covered


def get_demand(cur: duckdb.DuckDBPyConnection) -> dict[str, Any]:
    data_scope, period_covered = _scope(cur)
    breakdowns = {
        dim: [
            {
                "group_key": r["group_key"],
                "quantity_unit": r["quantity_unit"],
                "tender_notices": r["tender_notices"],
                "quantity_requested_in_tenders": _s(r["quantity_requested_in_tenders"]),
                "awards_with_published_quantity": r["awards_with_published_quantity"],
                "quantity_proven_awarded": _s(r["quantity_proven_awarded"]),
            }
            for r in queries.fetch_demand(cur, dim)
        ]
        for dim in queries.DEMAND_DIMENSIONS
    }
    return {
        "data_scope": data_scope,
        "period_covered": period_covered,
        "definitions": {
            "quantity_requested_in_tenders": "Sum of quantities requested in published tender notices (demand signal, not purchases).",
            "quantity_proven_awarded": "Sum of quantities in published award notices with status AWARDED only (proven purchases).",
        },
        "breakdowns": breakdowns,
    }


def _unit_price(row: dict[str, Any]) -> Decimal | None:
    qty, value = row["quantity_awarded"], row["awarded_value"]
    if row["award_status"] != "AWARDED" or not qty or value is None:
        return None
    return (value / qty).quantize(Q4, ROUND_HALF_UP)


def _infer(row: dict[str, Any], peers_by_key: dict[tuple, list[dict[str, Any]]], wins: dict[str, list[str]]) -> dict[str, Any] | None:
    """Deterministic price-position inference, kept apart from official reasons."""
    price = _unit_price(row)
    if price is None:
        return None
    key = (row["cpv_code"], row["currency"], row["quantity_unit"])
    peers = [p for p in peers_by_key[key] if p["notice_ref"] != row["notice_ref"]]
    other_wins = [ref for ref in wins[row["winner_name"]] if ref != row["notice_ref"]]
    evidence = [
        f"{row['notice_ref']}: awarded_value {_s(row['awarded_value'])} {row['currency']} / "
        f"quantity_awarded {_s(row['quantity_awarded'])} {row['quantity_unit']} = {price}",
        *[f"{p['notice_ref']}: unit price {_unit_price(p)} {row['currency']}" for p in peers],
    ]
    if other_wins:
        evidence.append(f"Other awards to {row['winner_name']} in dataset: {', '.join(other_wins)}")
    if len(peers) < 2:
        statement = f"Fewer than 2 comparable awards (CPV {row['cpv_code']}, {row['currency']}); no price position inferred."
    else:
        med = Decimal(median([_unit_price(p) for p in peers])).quantize(Q4, ROUND_HALF_UP)
        pct = ((price - med) / med * 100).quantize(Decimal("0.1"), ROUND_HALF_UP)
        side = "below" if pct < 0 else "above"
        hint = (
            "a price-weighted award is plausible"
            if pct < 0
            else "non-price criteria (technical, service, efficiency) plausibly carried weight"
        )
        statement = (
            f"Awarded unit price {price} {row['currency']} is {abs(pct)}% {side} the median "
            f"{med} {row['currency']} of {len(peers)} comparable awards (CPV {row['cpv_code']}); "
            f"{hint}. Not confirmed by the buyer; unit specs (kW rating) differ between notices."
        )
    return {
        "statement": statement,
        "is_official": False,
        "method": "Deterministic unit-price comparison against peer awards with same CPV, currency and unit.",
        "evidence_basis": evidence,
    }


def get_awards(cur: duckdb.DuckDBPyConnection) -> dict[str, Any]:
    data_scope, period_covered = _scope(cur)
    rows = queries.fetch_awards(cur)

    peers_by_key: dict[tuple, list[dict[str, Any]]] = defaultdict(list)
    wins: dict[str, list[str]] = defaultdict(list)
    for r in rows:
        if _unit_price(r) is not None:
            peers_by_key[(r["cpv_code"], r["currency"], r["quantity_unit"])].append(r)
            wins[r["winner_name"]].append(r["notice_ref"])

    awards = []
    for r in rows:
        reasons_published = r["official_award_reason"] is not None
        awards.append(
            {
                "notice_ref": r["notice_ref"],
                "title": r["title"],
                "buyer_name": r["buyer_name"],
                "buyer_country": r["buyer_country"],
                "cpv_code": r["cpv_code"],
                "hs_code": r["hs_code"],
                "notice_published_on": _s(r["notice_published_on"]),
                "awarded_on": _s(r["awarded_on"]),
                "award_status": r["award_status"],
                "quantity_requested": _s(r["quantity_requested"]),
                "quantity_awarded": _s(r["quantity_awarded"]),
                "quantity_unit": r["quantity_unit"],
                "winner_name": r["winner_name"],
                "winner_country": r["winner_country"],
                "awarded_value": _s(r["awarded_value"]),
                "currency": r["currency"],
                "bidders_count": r["bidders_count"],
                "official_reasons_published": reasons_published,
                "official_award_reason": r["official_award_reason"] or AWARD_REASONS_NOT_PUBLISHED,
                "official_exclusion_reasons": r["official_exclusion_reasons"] or EXCLUSION_REASONS_NOT_PUBLISHED,
                "analytical_inference": None if reasons_published else _infer(r, peers_by_key, wins),
                "seed_badge": r["seed_badge"],
            }
        )

    competitors: dict[str, dict[str, Any]] = {}
    for r in rows:
        if r["award_status"] != "AWARDED" or not r["winner_name"]:
            continue
        c = competitors.setdefault(
            r["winner_name"],
            {"winner_name": r["winner_name"], "winner_country": r["winner_country"], "wins": 0,
             "buyers": set(), "value_by_currency": defaultdict(Decimal)},
        )
        c["wins"] += 1
        c["buyers"].add(r["buyer_name"])
        if r["awarded_value"] is not None:
            c["value_by_currency"][r["currency"]] += r["awarded_value"]

    competitor_list = sorted(
        (
            {
                "winner_name": c["winner_name"],
                "winner_country": c["winner_country"],
                "wins": c["wins"],
                "buyers": sorted(c["buyers"]),
                # Summed per currency only; never converted or mixed across currencies.
                "awarded_value_by_currency": {k: _s(v) for k, v in sorted(c["value_by_currency"].items())},
            }
            for c in competitors.values()
        ),
        key=lambda c: (-c["wins"], c["winner_name"]),
    )

    return {
        "data_scope": data_scope,
        "period_covered": period_covered,
        "awards": awards,
        "competitors": competitor_list,
    }
