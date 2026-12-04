"""Tenant screening history and owner-written reference data."""

from datetime import datetime
from uuid import UUID

from sqlalchemy import delete, func, insert, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.models import Buyer, LocalPartner, Organisation, SanctionsEntry, SanctionsListRun, SanctionsScreening, Supplier
from app.modules.sanctions.feeds import EU_XML, OFAC_EXPORTS, UN_XML
from app.modules.sanctions.rules import Entry
from app.modules.sanctions.schemas import ListName, SourceError, SubjectType

SOURCE_URLS: dict[ListName, str] = {"OFAC_SDN": f"{OFAC_EXPORTS}/SDN.CSV", "UN": UN_XML, "EU": EU_XML}


class SanctionsRepository:
    async def lock(self, session: AsyncSession, key: str) -> None:
        await session.execute(select(func.pg_advisory_xact_lock(func.hashtextextended(key, 0))))

    async def entries(self, session: AsyncSession) -> tuple[list[tuple[ListName, Entry]], dict[ListName, datetime]]:
        rows = (await session.scalars(select(SanctionsEntry))).all()
        entries = []
        dates: dict[ListName, datetime] = {}
        for row in rows:
            dates[row.list_name] = row.fetched_at
            entries.append((row.list_name, Entry(row.entry_id, row.name, tuple(row.aliases), row.kind,
                                           row.country, row.program, row.listed_on)))
        return entries, dates

    async def runs(self, session: AsyncSession, *, successful: bool) -> dict[ListName, SanctionsListRun]:
        # DISTINCT ON keeps only the most recent run for each publisher.
        stmt = select(SanctionsListRun).distinct(SanctionsListRun.list_name).order_by(
            SanctionsListRun.list_name, SanctionsListRun.fetched_at.desc()
        )
        if successful:
            stmt = stmt.where(SanctionsListRun.status == "SUCCEEDED")
        return {run.list_name: run for run in (await session.scalars(stmt)).all()}

    async def save_run(
        self, session: AsyncSession, source: ListName, key: str, fetched_at: datetime,
        entries: list[Entry], digest: str | None, error: SourceError | None,
    ) -> None:
        await self.lock(session, f"sanctions-feed:{source}")
        previous = await session.scalar(select(SanctionsListRun.fetched_at).where(
            SanctionsListRun.list_name == source, SanctionsListRun.idempotency_key == key
        ))
        if previous is not None:
            return

        if error is None:
            newer = await session.scalar(select(SanctionsListRun.fetched_at).where(
                SanctionsListRun.list_name == source, SanctionsListRun.status == "SUCCEEDED",
                SanctionsListRun.fetched_at >= fetched_at,
            ).limit(1))
            if newer is not None:
                return
            await session.execute(delete(SanctionsEntry).where(SanctionsEntry.list_name == source))
            await session.execute(insert(SanctionsEntry), [
                {
                    "list_name": source, "entry_id": entry.entry_id, "name": entry.name,
                    "aliases": list(entry.aliases), "kind": entry.kind, "country": entry.country,
                    "program": entry.program, "listed_on": entry.listed_on,
                    "source_url": SOURCE_URLS[source], "fetched_at": fetched_at,
                }
                for entry in entries
            ])
        session.add(SanctionsListRun(
            list_name=source, fetched_at=fetched_at, idempotency_key=key, rows=len(entries),
            sha256=digest, status="SUCCEEDED" if error is None else "FAILED", error=error,
        ))

    async def subject(
        self, session: AsyncSession, tenant_id: UUID, kind: SubjectType, subject_id: UUID
    ) -> tuple[SubjectType, UUID, str, Supplier | LocalPartner | None] | None:
        if kind == "organisation":
            organisation = await session.get(Organisation, subject_id)
            if organisation is None or organisation.tenant_id != tenant_id:
                return None
            if organisation.supplier_id is not None:
                kind, subject_id = "supplier", organisation.supplier_id
            elif organisation.partner_id is not None:
                kind, subject_id = "partner", organisation.partner_id
            elif organisation.buyer_id is not None:
                buyer = await session.get(Buyer, organisation.buyer_id)
                return (kind, subject_id, buyer.legal_name, None) if buyer and buyer.tenant_id == tenant_id else None
            else:
                return kind, subject_id, organisation.display_name or "", None

        model = Supplier if kind == "supplier" else LocalPartner
        row = await session.get(model, subject_id)
        if row is None or row.tenant_id != tenant_id:
            return None
        return kind, subject_id, row.legal_name, row

    async def latest(
        self, session: AsyncSession, tenant_id: UUID, kind: SubjectType, subject_id: UUID
    ) -> SanctionsScreening | None:
        return await session.scalar(
            select(SanctionsScreening).where(
                SanctionsScreening.tenant_id == tenant_id, SanctionsScreening.subject_type == kind,
                SanctionsScreening.subject_id == subject_id,
            ).order_by(SanctionsScreening.created_at.desc(), SanctionsScreening.id.desc()).limit(1)
        )
