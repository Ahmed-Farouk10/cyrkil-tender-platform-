"""Apply tenant context before every graph read; figures cite only the selected stored records."""

from uuid import UUID
from fastapi import HTTPException
from sqlalchemy.ext.asyncio import AsyncSession
from app.db.rls import set_tenant_context
from app.modules.network.repository import NetworkRepository
from app.modules.network.rules import build_graph, node_detail
from app.modules.network.schemas import (
    CountryCount,
    CountryCountsResponse,
    NetworkDetail,
    NetworkResponse,
)


class NetworkService:
    def __init__(self, repository: NetworkRepository | None = None):
        self.repository = repository or NetworkRepository()

    async def country_counts(
        self, session: AsyncSession, tenant: UUID
    ) -> CountryCountsResponse:
        await set_tenant_context(session, tenant)
        rows, awards = await self.repository.country_counts(session, tenant)
        counts: dict[str, int] = {}
        for country, status, count in rows:
            counts.setdefault(country, 0)
            if status == "OPEN":
                counts[country] += count
        return CountryCountsResponse(
            countries=[
                CountryCount(country=c, open_tenders=n)
                for c, n in sorted(counts.items())
            ],
            record_count=sum(r[2] for r in rows) + awards,
        )

    async def read(
        self,
        session: AsyncSession,
        tenant: UUID,
        buyer: str | None,
        country: str | None,
        cpv: str | None,
        node_id: str | None = None,
    ) -> NetworkResponse | NetworkDetail:
        await set_tenant_context(session, tenant)
        records, truncated = await self.repository.records(
            session, tenant, buyer, country, cpv
        )
        graph, sources = build_graph(records, truncated)
        if node_id is None:
            return graph
        node = next((n for n in graph.nodes if n.id == node_id), None)
        if node is None:
            raise HTTPException(status_code=404, detail="Node not found in this scope")
        return node_detail(
            node, [r for r in records if r.id in sources[node_id]], graph.truncated
        )
