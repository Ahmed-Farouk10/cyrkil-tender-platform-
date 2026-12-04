"""Executive brief rules: each SWOT rule fires only on its fact, the compliance statuses, and the input fingerprint."""

from datetime import UTC, date, datetime
from decimal import Decimal
from uuid import uuid4

from app.modules.exec_brief.rules import (
    CERT_EXPIRY_WARNING_DAYS,
    BriefFacts,
    CertFact,
    ClauseFact,
    OpenItem,
    QuoteFact,
    SupplierFact,
    build_swot,
    compliance_matrix,
    facts_payload,
    input_hash,
)

TODAY = date(2026, 12, 4)
CLOSING = date(2027, 1, 15)
VERSION = uuid4()


def _facts(**overrides) -> BriefFacts:
    base = {
        "tender_id": uuid4(),
        "version_id": VERSION,
        "version_number": 1,
        "closing_on": CLOSING,
        "decision": "BID",
        "decision_id": uuid4(),
        "open_items": (),
        "clauses": (),
        "certs": (),
        "quotes": (),
        "supplier": SupplierFact(id=uuid4(), name="Hydroforge", sanctions_status="CLEAR"),
    }
    base.update(overrides)
    return BriefFacts(**base)


def _clause(text: str, mandatory: bool = True, version_id=VERSION) -> ClauseFact:
    return ClauseFact(id=uuid4(), clause_ref="4.2", page=7, text=text, quote=text, mandatory=mandatory, version_id=version_id)


def _codes(bullets) -> list[str]:
    return [b["code"] for b in bullets]


def test_no_facts_gives_no_bullets():
    assert build_swot(_facts(supplier=None), TODAY) == []


def test_strength_cert_met_fires_on_valid_named_cert_only():
    cert = CertFact(id=uuid4(), code="ISO 9001", expires_on=date(2028, 1, 1))
    facts = _facts(clauses=(_clause("Bidder shall hold ISO 9001 certification."),), certs=(cert,))
    bullets = build_swot(facts, TODAY)
    strengths = [b for b in bullets if b["code"] == "STRENGTH_CERT_MET"]
    assert len(strengths) == 1
    assert strengths[0]["citation"] == {"kind": "CERT", "ref_id": str(cert.id), "label": "ISO 9001", "page": None, "quote": "Bidder shall hold ISO 9001 certification."}
    assert strengths[0]["status"] == "VERIFIED"


def test_strength_cert_met_does_not_fire_when_clause_names_no_cert():
    cert = CertFact(id=uuid4(), code="ISO 9001", expires_on=date(2028, 1, 1))
    facts = _facts(clauses=(_clause("Delivery within 30 days."),), certs=(cert,))
    assert "STRENGTH_CERT_MET" not in _codes(build_swot(facts, TODAY))


def test_strength_confirmed_quote_fires_only_for_confirmed_basis():
    confirmed = QuoteFact(id=uuid4(), basis="CONFIRMED", quote_ref="Q-17")
    estimate = QuoteFact(id=uuid4(), basis="ESTIMATE", quote_ref="Q-18")
    assert _codes(build_swot(_facts(quotes=(confirmed,)), TODAY)) == ["STRENGTH_CONFIRMED_QUOTE"]
    assert build_swot(_facts(quotes=(estimate,)), TODAY) == []


def test_weakness_open_item_fires_per_open_checklist_line():
    facts = _facts(open_items=(OpenItem(key="guarantee", label_key="checklist.guarantee"),))
    bullets = build_swot(facts, TODAY)
    assert _codes(bullets) == ["WEAKNESS_OPEN_ITEM"]
    assert bullets[0]["citation"]["ref_id"] == str(VERSION)
    assert build_swot(_facts(), TODAY) == []


def test_weakness_cert_gap_fires_when_named_cert_has_lapsed():
    expired = CertFact(id=uuid4(), code="ISO 14001", expires_on=date(2026, 6, 30))
    clause = _clause("Bidder shall hold ISO 14001.")
    bullets = build_swot(_facts(clauses=(clause,), certs=(expired,)), TODAY)
    gaps = [b for b in bullets if b["code"] == "WEAKNESS_CERT_GAP"]
    assert len(gaps) == 1
    assert gaps[0]["citation"]["kind"] == "CLAUSE"
    assert gaps[0]["citation"]["ref_id"] == str(clause.id)


def test_weakness_cert_gap_does_not_fire_when_no_cert_is_named():
    expired = CertFact(id=uuid4(), code="ISO 14001", expires_on=date(2026, 6, 30))
    bullets = build_swot(_facts(clauses=(_clause("Delivery within 30 days."),), certs=(expired,)), TODAY)
    assert "WEAKNESS_CERT_GAP" not in _codes(bullets)


def test_cert_expiry_warning_threshold_is_inclusive_at_the_window_edge():
    inside = CertFact(id=uuid4(), code="ISO 9001", expires_on=date.fromordinal(CLOSING.toordinal() + CERT_EXPIRY_WARNING_DAYS))
    outside = CertFact(id=uuid4(), code="ISO 9001", expires_on=date.fromordinal(CLOSING.toordinal() + CERT_EXPIRY_WARNING_DAYS + 1))
    clause = _clause("Bidder shall hold ISO 9001.")
    assert "WEAKNESS_CERT_EXPIRES_SOON" in _codes(build_swot(_facts(clauses=(clause,), certs=(inside,)), TODAY))
    assert "WEAKNESS_CERT_EXPIRES_SOON" not in _codes(build_swot(_facts(clauses=(clause,), certs=(outside,)), TODAY))


def test_supplier_not_screened_fires_as_needs_review_and_not_when_clear():
    facts = _facts(supplier=SupplierFact(id=uuid4(), name="Aquacore", sanctions_status="NEEDS_REVIEW"))
    bullets = build_swot(facts, TODAY)
    assert _codes(bullets) == ["WEAKNESS_SUPPLIER_NOT_SCREENED"]
    assert bullets[0]["status"] == "NEEDS_REVIEW"
    assert build_swot(_facts(), TODAY) == []


def test_threat_addendum_fires_from_version_two_only():
    assert build_swot(_facts(version_number=1), TODAY) == []
    bullets = build_swot(_facts(version_number=2), TODAY)
    assert _codes(bullets) == ["THREAT_ADDENDUM_CHANGED"]
    assert bullets[0]["params"] == {"version": 2}


def test_bullets_come_in_quadrant_order_and_every_one_has_a_citation():
    cert = CertFact(id=uuid4(), code="ISO 9001", expires_on=date(2028, 1, 1))
    facts = _facts(
        clauses=(_clause("Bidder shall hold ISO 9001."),),
        certs=(cert,),
        quotes=(QuoteFact(id=uuid4(), basis="CONFIRMED", quote_ref="Q-1"),),
        open_items=(OpenItem(key="x", label_key="y"),),
        version_number=2,
        supplier=SupplierFact(id=uuid4(), name="A", sanctions_status="NEEDS_REVIEW"),
    )
    bullets = build_swot(facts, TODAY)
    order = [b["quadrant"] for b in bullets]
    assert order == sorted(order, key=["STRENGTH", "WEAKNESS", "OPPORTUNITY", "THREAT"].index)
    assert all(b["citation"]["ref_id"] and b["citation"]["kind"] for b in bullets)


def test_compliance_statuses_met_gap_and_needs_evidence():
    valid = CertFact(id=uuid4(), code="ISO 9001", expires_on=date(2028, 1, 1))
    lapsed = CertFact(id=uuid4(), code="ISO 14001", expires_on=date(2026, 6, 30))
    facts = _facts(
        clauses=(
            _clause("Bidder shall hold ISO 9001."),
            _clause("Bidder shall hold ISO 14001."),
            _clause("Bidder shall deliver in 30 days."),
            _clause("Annex 2 is informative.", mandatory=False),
        ),
        certs=(valid, lapsed),
    )
    rows = {r.requirement: r for r in compliance_matrix(facts, TODAY)}
    assert len(rows) == 3
    assert rows["Bidder shall hold ISO 9001."].status == "MET"
    assert rows["Bidder shall hold ISO 9001."].evidence is valid
    assert rows["Bidder shall hold ISO 14001."].status == "GAP"
    assert rows["Bidder shall hold ISO 14001."].evidence is None
    assert rows["Bidder shall deliver in 30 days."].status == "NEEDS_EVIDENCE"


def test_compliance_marks_rows_stale_when_clause_changed_after_approval():
    old_version, new_version = uuid4(), uuid4()
    facts = _facts(clauses=(_clause("Deliver in 30 days.", version_id=new_version), _clause("Test report.", version_id=old_version)))
    rows = compliance_matrix(facts, TODAY, approved_version_id=old_version)
    stale = {r.requirement: r.stale for r in rows}
    assert stale == {"Deliver in 30 days.": True, "Test report.": False}


def test_input_hash_is_stable_and_changes_with_each_input():
    facts = _facts(open_items=(OpenItem(key="x", label_key="y"),))
    base = input_hash(facts_payload(facts, [], [], TODAY))
    assert base == input_hash(facts_payload(facts, [], [], TODAY))
    assert base != input_hash(facts_payload(_facts(open_items=()), [], [], TODAY))
    hidden = [{"code": "WEAKNESS_OPEN_ITEM", "ref_id": str(VERSION), "reason": "Covered by a letter", "by": "u", "at": "t"}]
    assert base != input_hash(facts_payload(facts, hidden, [], TODAY))
    added = [{"quadrant": "THREAT", "text": "Buyer is slow", "citation_ref": str(VERSION), "by": "u", "at": "t"}]
    assert base != input_hash(facts_payload(facts, [], added, TODAY))


def test_input_hash_ignores_who_and_when_a_hide_was_recorded():
    facts = _facts()
    a = [{"code": "C", "ref_id": "r", "reason": "why", "by": "u1", "at": "t1"}]
    b = [{"code": "C", "ref_id": "r", "reason": "why", "by": "u2", "at": "t2"}]
    assert input_hash(facts_payload(facts, a, [], TODAY)) == input_hash(facts_payload(facts, b, [], TODAY))


def test_input_hash_moves_when_a_certificate_lapses_without_a_closing_date():
    cert = CertFact(id=uuid4(), code="ISO 9001", expires_on=date(2026, 12, 10))
    facts = _facts(closing_on=None, certs=(cert,))
    before = input_hash(facts_payload(facts, [], [], date(2026, 12, 4)))
    after = input_hash(facts_payload(facts, [], [], date(2026, 12, 11)))
    assert before != after


def test_hide_needs_a_reason_and_add_needs_a_source_and_a_known_quadrant():
    import pytest
    from pydantic import ValidationError

    from app.modules.exec_brief.schemas import AddRequest, HideRequest

    with pytest.raises(ValidationError):
        HideRequest(code="WEAKNESS_OPEN_ITEM", ref_id=str(VERSION), reason="no")
    with pytest.raises(ValidationError):
        AddRequest(quadrant="THREAT", text="Buyer is slow to pay", citation_ref="")
    with pytest.raises(ValidationError):
        AddRequest(quadrant="OTHER", text="Buyer is slow to pay", citation_ref=str(VERSION))
    assert AddRequest(quadrant="THREAT", text="Buyer is slow to pay", citation_ref=str(VERSION)).quadrant == "THREAT"


def _awards(bidders):
    from app.modules.exec_brief.rules import AwardFact

    return tuple(AwardFact(id=uuid4(), notice_ref=f"N-{i}", bidders=b) for i, b in enumerate(bidders))


def _of(code, bullets):
    return [b for b in bullets if b["code"] == code]


def test_repeat_buyer_fires_with_enough_awards_and_a_thin_field():
    facts = _facts(similar_awards=_awards([2, 3, 2]), similar_award_division="45")
    hits = _of("OPPORTUNITY_REPEAT_BUYER", build_swot(facts, TODAY))
    assert len(hits) == 1
    assert hits[0]["params"]["count"] == 3
    assert hits[0]["citation"]["kind"] == "AWARD"


def test_repeat_buyer_does_not_fire_on_too_few_awards_a_wide_field_or_no_bidder_counts():
    assert _of("OPPORTUNITY_REPEAT_BUYER", build_swot(_facts(similar_awards=_awards([2, 2])), TODAY)) == []
    assert _of("OPPORTUNITY_REPEAT_BUYER", build_swot(_facts(similar_awards=_awards([8, 9, 7])), TODAY)) == []
    assert _of("OPPORTUNITY_REPEAT_BUYER", build_swot(_facts(similar_awards=_awards([None, None, None])), TODAY)) == []


def test_signal_in_the_same_country_fires_and_cites_the_review():
    from app.modules.exec_brief.rules import SignalFact

    review = uuid4()
    same = _facts(buyer_country="SN", signals=(SignalFact(review_id=review, signal_id="P123", country="SN"),))
    hits = _of("OPPORTUNITY_SIGNAL_SAME_COUNTRY", build_swot(same, TODAY))
    assert len(hits) == 1
    assert hits[0]["citation"] == {"kind": "SIGNAL", "ref_id": str(review), "label": "P123", "page": None, "quote": None}
    other = _facts(buyer_country="SN", signals=(SignalFact(review_id=review, signal_id="P123", country="KE"),))
    assert _of("OPPORTUNITY_SIGNAL_SAME_COUNTRY", build_swot(other, TODAY)) == []


def test_deadline_extended_fires_only_when_the_closing_moved_later():
    from app.modules.exec_brief.rules import ClosingMoved

    version = uuid4()
    later = ClosingMoved(version_id=version, original_utc=datetime(2027, 1, 15, tzinfo=UTC), current_utc=datetime(2027, 1, 29, tzinfo=UTC))
    hits = _of("OPPORTUNITY_DEADLINE_EXTENDED", build_swot(_facts(closing_moved=later), TODAY))
    assert len(hits) == 1 and hits[0]["params"] == {"days": 14}
    earlier = ClosingMoved(version_id=version, original_utc=datetime(2027, 1, 29, tzinfo=UTC), current_utc=datetime(2027, 1, 15, tzinfo=UTC))
    assert _of("OPPORTUNITY_DEADLINE_EXTENDED", build_swot(_facts(closing_moved=earlier), TODAY)) == []


def _option(**overrides):
    from app.modules.exec_brief.rules import OptionFact

    base = {
        "option_id": uuid4(),
        "label": "Route A",
        "origin_status": "ELIGIBLE",
        "rank": 1,
        "landed": Decimal("1000"),
        "currency": "EUR",
        "duty": Decimal("0"),
        "door_to_door_days": 30,
    }
    base.update(overrides)
    return OptionFact(**base)


def test_duty_share_fires_only_above_the_limit_on_the_best_option():
    best_id = uuid4()

    def best(duty):
        return _facts(options=(_option(option_id=best_id, duty=Decimal(duty)),))

    hits = _of("THREAT_DUTY_SHARE", build_swot(best("200"), TODAY))
    assert len(hits) == 1
    assert hits[0]["params"]["share"] == "20.0"
    assert hits[0]["citation"] == {"kind": "OPTION", "ref_id": str(best_id), "label": "Route A", "page": None, "quote": None}
    assert _of("THREAT_DUTY_SHARE", build_swot(best("150"), TODAY)) == []  # exactly at the limit
    assert _of("THREAT_DUTY_SHARE", build_swot(best("100"), TODAY)) == []


def test_source_not_connected_fires_only_when_no_source_connects_and_a_source_is_named():
    from app.modules.exec_brief.rules import CoverageFact

    none = CoverageFact(country="KE", coverage="NONE", sources=("PPIP",))
    hits = _of("THREAT_SOURCE_NOT_CONNECTED", build_swot(_facts(coverage=none), TODAY))
    assert len(hits) == 1
    assert hits[0]["params"] == {"country": "KE", "sources": "PPIP"}
    assert hits[0]["citation"]["ref_id"] == "registry:KE"
    partial = CoverageFact(country="KE", coverage="PARTIAL", sources=("PPIP",))
    assert _of("THREAT_SOURCE_NOT_CONNECTED", build_swot(_facts(coverage=partial), TODAY)) == []
    unnamed = CoverageFact(country="KE", coverage="NONE", sources=())
    assert _of("THREAT_SOURCE_NOT_CONNECTED", build_swot(_facts(coverage=unnamed), TODAY)) == []


def test_stored_inputs_move_the_input_hash():
    review = uuid4()
    base = input_hash(facts_payload(_facts(), [], [], TODAY))
    assert base != input_hash(facts_payload(_facts(similar_awards=_awards([2, 2, 2])), [], [], TODAY))
    assert base != input_hash(facts_payload(_facts(confirmed_signals=((review, "P123"),)), [], [], TODAY))
    assert base != input_hash(facts_payload(_facts(options=(_option(),)), [], [], TODAY))


def test_browser_context_shapes_bullets_but_never_the_input_hash():
    from app.modules.exec_brief.rules import CoverageFact, SignalFact

    from dataclasses import replace

    review = uuid4()
    without_browser = _facts(confirmed_signals=((review, "P123"),))
    # Same stored facts; the browser knows the registry coverage and the signal's country.
    with_browser = replace(
        without_browser, coverage=CoverageFact("KE", "NONE", ("PPIP",)), signals=(SignalFact(review, "P123", "KE"),)
    )
    assert "THREAT_SOURCE_NOT_CONNECTED" in _codes(build_swot(with_browser, TODAY))
    assert "THREAT_SOURCE_NOT_CONNECTED" not in _codes(build_swot(without_browser, TODAY))
    assert input_hash(facts_payload(with_browser, [], [], TODAY)) == input_hash(facts_payload(without_browser, [], [], TODAY))


def test_context_rejects_a_malformed_country_and_an_overlong_source_name():
    import pytest
    from pydantic import ValidationError

    from app.modules.exec_brief.schemas import ExecContext

    with pytest.raises(ValidationError):
        ExecContext.model_validate({"signal_countries": [{"signal_id": "P1", "country": "sn"}]})
    with pytest.raises(ValidationError):
        ExecContext.model_validate({"registry": {"coverage": "NONE", "sources": ["x" * 121]}})
    assert ExecContext().registry.coverage is None


def test_strength_won_before_fires_on_a_confirmed_win_for_the_buyer_or_the_cpv_division():
    from app.modules.exec_brief.rules import WinFact

    win = WinFact(id=uuid4(), buyer_match=True)
    hits = _of("STRENGTH_WON_BEFORE", build_swot(_facts(wins=(win,)), TODAY))
    assert len(hits) == 1
    assert hits[0]["params"] == {"count": 1, "match": "BUYER"}
    assert hits[0]["citation"] == {"kind": "OUTCOME", "ref_id": str(win.id), "label": "won", "page": None, "quote": None}
    cpv = _facts(wins=(WinFact(id=uuid4(), buyer_match=False),))
    assert _of("STRENGTH_WON_BEFORE", build_swot(cpv, TODAY))[0]["params"]["match"] == "CPV"
    assert _of("STRENGTH_WON_BEFORE", build_swot(_facts(), TODAY)) == []


def test_strength_eligible_rank1_fires_on_the_first_ranked_option_only():
    first = _option(label="Route A", rank=1)
    second = _option(label="Route B", rank=2)
    hits = _of("STRENGTH_ELIGIBLE_RANK1", build_swot(_facts(options=(first, second)), TODAY))
    assert len(hits) == 1
    assert hits[0]["params"] == {"option": "Route A"}
    assert hits[0]["citation"]["ref_id"] == str(first.option_id)
    unranked = _option(rank=None, origin_status="NOT_ELIGIBLE")
    assert _of("STRENGTH_ELIGIBLE_RANK1", build_swot(_facts(options=(unranked,)), TODAY)) == []


def test_weakness_origin_not_eligible_fires_when_the_cheapest_option_is_not_eligible():
    cheap = _option(label="Route C", origin_status="NOT_ELIGIBLE", rank=None, landed=Decimal("800"))
    dear = _option(label="Route A", rank=1, landed=Decimal("1000"))
    hits = _of("WEAKNESS_ORIGIN_NOT_ELIGIBLE", build_swot(_facts(options=(cheap, dear)), TODAY))
    assert len(hits) == 1
    assert hits[0]["params"] == {"option": "Route C", "currency": "EUR"}
    assert hits[0]["citation"]["ref_id"] == str(cheap.option_id)
    # An origin never recorded (NOT_PUBLISHED) does not fire; nor does a cheapest eligible option beside a dearer ineligible one.
    unknown = _option(label="Route C", origin_status="NOT_PUBLISHED", rank=None, landed=Decimal("800"))
    assert _of("WEAKNESS_ORIGIN_NOT_ELIGIBLE", build_swot(_facts(options=(unknown, dear)), TODAY)) == []
    dear_ineligible = _option(label="Route D", origin_status="NOT_ELIGIBLE", rank=None, landed=Decimal("1200"))
    cheap_eligible = _option(label="Route A", rank=1, landed=Decimal("800"))
    assert _of("WEAKNESS_ORIGIN_NOT_ELIGIBLE", build_swot(_facts(options=(cheap_eligible, dear_ineligible)), TODAY)) == []


def test_weakness_supplier_unverified_fires_when_some_certificates_are_not_verified():
    def supplier(total, unverified):
        return SupplierFact(id=uuid4(), name="Hydroforge", sanctions_status="CLEAR", certs_total=total, certs_unverified=unverified)

    hits = _of("WEAKNESS_SUPPLIER_UNVERIFIED", build_swot(_facts(supplier=supplier(3, 1)), TODAY))
    assert len(hits) == 1
    assert hits[0]["params"] == {"unverified": 1, "total": 3}
    assert hits[0]["status"] == "NEEDS_REVIEW"
    assert _of("WEAKNESS_SUPPLIER_UNVERIFIED", build_swot(_facts(supplier=supplier(3, 0)), TODAY)) == []
    assert _of("WEAKNESS_SUPPLIER_UNVERIFIED", build_swot(_facts(supplier=supplier(0, 0)), TODAY)) == []


def test_threat_lead_time_fires_when_door_to_door_exceeds_days_to_closing():
    # TODAY is 2026-12-04 and CLOSING is 2027-01-15: 42 days to closing.
    hits = _of("THREAT_LEAD_TIME_EXCEEDS_CLOSING", build_swot(_facts(options=(_option(door_to_door_days=60),)), TODAY))
    assert len(hits) == 1
    assert hits[0]["params"] == {"days_left": 42, "lead_days": 60, "option": "Route A"}
    assert hits[0]["citation"]["kind"] == "OPTION"
    assert _of("THREAT_LEAD_TIME_EXCEEDS_CLOSING", build_swot(_facts(options=(_option(door_to_door_days=42),)), TODAY)) == []
    assert _of("THREAT_LEAD_TIME_EXCEEDS_CLOSING", build_swot(_facts(options=(_option(door_to_door_days=30),)), TODAY)) == []
    no_closing = _facts(closing_on=None, options=(_option(door_to_door_days=60),))
    assert _of("THREAT_LEAD_TIME_EXCEEDS_CLOSING", build_swot(no_closing, TODAY)) == []
