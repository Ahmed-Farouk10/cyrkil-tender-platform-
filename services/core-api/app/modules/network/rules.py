"""Pure graph construction: recorded names are grouped, never resolved to guessed legal entities."""

from collections import defaultdict
from decimal import Decimal, ROUND_HALF_UP
from uuid import NAMESPACE_URL, uuid5
from app.modules.network.schemas import (
    NetworkDetail,
    NetworkEdge,
    NetworkMetric,
    NetworkNode,
    NetworkRecord,
    NetworkResponse,
)

MAX_NODES = 300


def name_id(kind: str, name: str, country: str = "") -> str:
    return f"{kind.lower()}:{uuid5(NAMESPACE_URL, kind + ':' + country + ':' + name.strip().casefold())}"


def relationships(
    record: NetworkRecord,
) -> tuple[list[NetworkNode], list[tuple[str, str, str]]]:
    nodes: dict[str, NetworkNode] = {}
    links: list[tuple[str, str, str]] = []

    def node(id: str, kind: str, label: str) -> str:
        nodes[id] = NetworkNode(id=id, kind=kind, label=label, count=0)
        return id

    tender = (
        node(f"tender:{record.tender_id}", "TENDER", record.label)
        if record.tender_id
        else None
    )
    if record.kind == "TENDER":
        if record.buyer:
            buyer = node(
                name_id("BUYER", record.buyer, record.country or ""),
                "BUYER",
                record.buyer,
            )
            links.append((tender, buyer, "BOUGHT_BY"))
    elif record.kind == "AWARD":
        award = node(record.id, "AWARD", record.label)
        if tender:
            links.append((award, tender, "AWARD_OF"))
        if record.buyer:
            buyer = node(
                name_id("BUYER", record.buyer, record.country or ""),
                "BUYER",
                record.buyer,
            )
            links.append((award, buyer, "BOUGHT_BY"))
        if record.winner:
            winner = node(
                name_id("COMPETITOR", record.winner), "COMPETITOR", record.winner
            )
            links.append((award, winner, "WON_BY"))
    elif record.party_id and record.party_name and tender:
        kind = "PARTNER" if record.kind == "PARTNER_EVALUATION" else "SUPPLIER"
        party = node(f"{kind.lower()}:{record.party_id}", kind, record.party_name)
        links.append((party, tender, record.kind))
    return list(nodes.values()), links


def build_graph(
    records: list[NetworkRecord], input_truncated: bool = False
) -> tuple[NetworkResponse, dict[str, set[str]]]:
    nodes: dict[str, NetworkNode] = {}
    edges: dict[tuple[str, str, str], set[str]] = defaultdict(set)
    sources: dict[str, set[str]] = defaultdict(set)
    truncated = input_truncated
    for record in records:
        candidates, links = relationships(record)
        if len(set(nodes) | {n.id for n in candidates}) > MAX_NODES:
            truncated = True
            continue
        for n in candidates:
            # Tender records are first, so an RFQ never renames the tender.
            nodes.setdefault(n.id, n)
            sources[n.id].add(record.id)
        for link in links:
            edges[link].add(record.id)
    for id, n in nodes.items():
        n.count = len(sources[id])
    return NetworkResponse(
        nodes=list(nodes.values()),
        edges=[
            NetworkEdge(id=f"edge:{i}", source=s, target=t, kind=k, count=len(ids))
            for i, ((s, t, k), ids) in enumerate(edges.items())
        ],
        record_count=len(records),
        truncated=truncated,
    ), sources


def node_detail(
    node: NetworkNode, records: list[NetworkRecord], truncated: bool
) -> NetworkDetail:
    awards = [r for r in records if r.kind == "AWARD"]
    metrics = [
        NetworkMetric(
            kind="records", value=str(len(records)), source_ids=[r.id for r in records]
        )
    ]
    if node.kind == "BUYER":
        winners = [r for r in awards if r.winner]
        metrics.append(
            NetworkMetric(
                kind="distinct_winners",
                value=str(len({r.winner.strip().casefold() for r in winners})),
                source_ids=[r.id for r in winners],
            )
        )
        currencies: dict[str, list[NetworkRecord]] = defaultdict(list)
        for r in awards:
            if r.currency and r.value is not None:
                currencies[r.currency].append(r)
        for currency, rows in sorted(currencies.items()):
            average = (
                sum((Decimal(r.value) for r in rows), Decimal(0)) / len(rows)
            ).quantize(Decimal("0.0001"), rounding=ROUND_HALF_UP)
            metrics.append(
                NetworkMetric(
                    kind="average_award",
                    value=str(average),
                    currency=currency,
                    source_ids=[r.id for r in rows],
                )
            )
        for winner in sorted({r.winner.strip().casefold() for r in winners}):
            rows = [r for r in winners if r.winner.strip().casefold() == winner]
            if len(rows) > 1:
                metrics.append(
                    NetworkMetric(
                        kind="repeat_winner",
                        label=rows[0].winner,
                        value=str(len(rows)),
                        source_ids=[r.id for r in rows],
                    )
                )
    if node.kind == "COMPETITOR":
        for buyer in sorted({r.buyer for r in awards if r.buyer}):
            rows = [r for r in awards if r.buyer == buyer]
            metrics.append(
                NetworkMetric(
                    kind="buyer_wins",
                    label=buyer,
                    value=str(len(rows)),
                    source_ids=[r.id for r in rows],
                )
            )
        for year in sorted({r.date[:4] for r in awards if r.date}) + (
            [None] if any(not r.date for r in awards) else []
        ):
            rows = [r for r in awards if (r.date[:4] if r.date else None) == year]
            metrics.append(
                NetworkMetric(
                    kind="wins_year",
                    label=year,
                    value=str(len(rows)),
                    source_ids=[r.id for r in rows],
                )
            )
    return NetworkDetail(
        node=node, metrics=metrics, records=records, truncated=truncated
    )
