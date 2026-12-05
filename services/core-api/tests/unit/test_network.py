"""Graph caps, exact currency separation and tenant context ordering."""

from decimal import Decimal
from uuid import uuid4
from unittest.mock import AsyncMock, patch
import pytest
from app.modules.network.rules import build_graph, node_detail, name_id
from app.modules.network.schemas import NetworkRecord
from app.modules.network.service import NetworkService


def award(id, value="10.0000", currency="EUR", winner="Supplier"):
    return NetworkRecord(
        id=f"award:{id}",
        kind="AWARD",
        label="Recorded award",
        buyer="Buyer",
        country="FR",
        winner=winner,
        value=value,
        currency=currency,
        date="2026-01-01",
    )


def test_average_keeps_currencies_separate_and_links_every_figure_to_records():
    records = [award(1, "10.0000"), award(2, "20.0000"), award(3, "100.0000", "USD")]
    graph, sources = build_graph(records)
    buyer = next(n for n in graph.nodes if n.kind == "BUYER")
    detail = node_detail(buyer, records, False)
    averages = {
        m.currency: Decimal(m.value)
        for m in detail.metrics
        if m.kind == "average_award"
    }
    assert averages == {"EUR": Decimal("15.0000"), "USD": Decimal("100.0000")}
    assert sources[buyer.id] == {r.id for r in records}
    assert all(set(m.source_ids) <= {r.id for r in records} for m in detail.metrics)


def test_cap_is_300_nodes_and_edges_have_no_missing_endpoints():
    records = [award(i, winner=f"Winner {i}") for i in range(500)]
    graph, _ = build_graph(records)
    ids = {n.id for n in graph.nodes}
    assert len(ids) <= 300 and graph.truncated
    assert all(e.source in ids and e.target in ids for e in graph.edges)
    assert len(ids) > 290


def test_unknown_value_is_not_converted_to_zero_and_name_grouping_is_scoped():
    record = award(1)
    record.value = None
    graph, _ = build_graph([record])
    detail = node_detail(
        next(n for n in graph.nodes if n.kind == "BUYER"), [record], False
    )
    assert not any(m.kind == "average_award" for m in detail.metrics)
    assert name_id("BUYER", "Buyer", "FR") != name_id("BUYER", "Buyer", "US")


def test_unknown_award_year_is_explicit_and_repeat_winner_uses_same_name_grouping():
    records = [award(1, winner="Supplier"), award(2, winner="supplier")]
    records[1].date = None
    graph, _ = build_graph(records)
    buyer = node_detail(
        next(n for n in graph.nodes if n.kind == "BUYER"), records, False
    )
    assert next(m for m in buyer.metrics if m.kind == "repeat_winner").value == "2"
    competitor = node_detail(
        next(n for n in graph.nodes if n.kind == "COMPETITOR"), records, False
    )
    unknown = next(
        m for m in competitor.metrics if m.kind == "wins_year" and m.label is None
    )
    assert unknown.value == "1" and unknown.source_ids == [records[1].id]


@pytest.mark.asyncio
async def test_tenant_context_is_applied_before_repository_read():
    tenant = uuid4()
    session = object()
    events = []

    async def context(s, t):
        assert s is session and t == tenant
        events.append("context")

    async def records(s, t, *filters):
        assert events == ["context"] and t == tenant and s is session
        return [], False

    repository = AsyncMock()
    repository.records.side_effect = records
    with patch("app.modules.network.service.set_tenant_context", context):
        result = await NetworkService(repository).read(
            session, tenant, None, None, None
        )
    assert result.nodes == []


@pytest.mark.asyncio
async def test_country_counts_use_all_records_instead_of_a_list_page():
    repository = AsyncMock()
    repository.country_counts.return_value = (
        [("FR", "OPEN", 70), ("FR", "AWARDED", 2), ("US", "OPEN", 4)],
        3,
    )
    with patch("app.modules.network.service.set_tenant_context", AsyncMock()):
        response = await NetworkService(repository).country_counts(object(), uuid4())
    assert response.record_count == 79
    assert {r.country: r.open_tenders for r in response.countries} == {
        "FR": 70,
        "US": 4,
    }
