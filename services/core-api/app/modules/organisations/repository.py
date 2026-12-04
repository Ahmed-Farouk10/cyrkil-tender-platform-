"""SQL for organisations, their facts, evidence documents, CYRKIL's own records about them, and bid outcomes."""

from collections.abc import Sequence
from dataclasses import dataclass
from datetime import datetime
from uuid import UUID

from sqlalchemy import or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.models import (
    BidOutcome,
    Buyer,
    DocumentVersion,
    LocalPartner,
    MarketAwardRecord,
    Organisation,
    OrganisationFact,
    Supplier,
    SupplierCertificate,
    SupplierDocument,
    Tender,
    User,
)

_LINK_MODELS = {"SUPPLIER": Supplier, "PARTNER": LocalPartner, "BUYER": Buyer}


@dataclass(frozen=True)
class LinkedRow:
    """What a linked supplier, partner or buyer already says. Read through the link, never copied."""

    name: str
    country: str | None
    registry: str | None
    sanctions_status: str | None
    sanctions_checked_at: datetime | None
    sanctions_source: str | None


class OrganisationRepository:
    async def list_organisations(self, session: AsyncSession, tenant_id: UUID) -> list[Organisation]:
        stmt = select(Organisation).where(Organisation.tenant_id == tenant_id)
        return list((await session.execute(stmt)).scalars())

    async def get_organisation(self, session: AsyncSession, tenant_id: UUID, organisation_id: UUID) -> Organisation | None:
        stmt = select(Organisation).where(Organisation.tenant_id == tenant_id, Organisation.id == organisation_id)
        return (await session.execute(stmt)).scalar_one_or_none()

    async def own_organisation(self, session: AsyncSession, tenant_id: UUID) -> Organisation | None:
        stmt = select(Organisation).where(Organisation.tenant_id == tenant_id, Organisation.kind == "OWN")
        return (await session.execute(stmt)).scalar_one_or_none()

    async def link_exists(self, session: AsyncSession, tenant_id: UUID, kind: str, row_id: UUID) -> bool:
        model = _LINK_MODELS[kind]
        stmt = select(model.id).where(model.tenant_id == tenant_id, model.id == row_id)
        return (await session.execute(stmt)).scalar_one_or_none() is not None

    async def link_taken(self, session: AsyncSession, tenant_id: UUID, column: str, row_id: UUID) -> bool:
        stmt = select(Organisation.id).where(
            Organisation.tenant_id == tenant_id, getattr(Organisation, column) == row_id
        )
        return (await session.execute(stmt)).scalar_one_or_none() is not None

    async def add_organisation(self, session: AsyncSession, organisation: Organisation) -> Organisation:
        session.add(organisation)
        await session.flush()
        return organisation

    async def linked_rows(
        self, session: AsyncSession, tenant_id: UUID, organisations: Sequence[Organisation]
    ) -> dict[UUID, LinkedRow]:
        rows: dict[UUID, LinkedRow] = {}
        supplier_ids = {o.supplier_id: o.id for o in organisations if o.supplier_id}
        partner_ids = {o.partner_id: o.id for o in organisations if o.partner_id}
        buyer_ids = {o.buyer_id: o.id for o in organisations if o.buyer_id}
        if supplier_ids:
            stmt = select(Supplier).where(Supplier.tenant_id == tenant_id, Supplier.id.in_(supplier_ids))
            for s in (await session.execute(stmt)).scalars():
                rows[supplier_ids[s.id]] = LinkedRow(
                    s.legal_name, s.origin_country, s.lei_or_reg_number, s.sanctions_screening_status,
                    s.sanctions_checked_at, s.sanctions_source,
                )
        if partner_ids:
            stmt = select(LocalPartner).where(LocalPartner.tenant_id == tenant_id, LocalPartner.id.in_(partner_ids))
            for p in (await session.execute(stmt)).scalars():
                rows[partner_ids[p.id]] = LinkedRow(
                    p.legal_name, p.country, p.lei_or_reg_number, p.sanctions_screening_status,
                    p.sanctions_checked_at, p.sanctions_source,
                )
        if buyer_ids:
            stmt = select(Buyer).where(Buyer.tenant_id == tenant_id, Buyer.id.in_(buyer_ids))
            for b in (await session.execute(stmt)).scalars():
                rows[buyer_ids[b.id]] = LinkedRow(b.legal_name, b.country_code, b.vat_or_siret, None, None, None)
        return rows

    async def list_facts(
        self, session: AsyncSession, tenant_id: UUID, organisation_id: UUID
    ) -> list[OrganisationFact]:
        stmt = (
            select(OrganisationFact)
            .where(OrganisationFact.tenant_id == tenant_id, OrganisationFact.organisation_id == organisation_id)
            .order_by(OrganisationFact.kind, OrganisationFact.recorded_at)
        )
        return list((await session.execute(stmt)).scalars())

    async def get_fact(
        self, session: AsyncSession, tenant_id: UUID, organisation_id: UUID, fact_id: UUID
    ) -> OrganisationFact | None:
        stmt = select(OrganisationFact).where(
            OrganisationFact.tenant_id == tenant_id,
            OrganisationFact.organisation_id == organisation_id,
            OrganisationFact.id == fact_id,
        )
        return (await session.execute(stmt)).scalar_one_or_none()

    async def add_fact(self, session: AsyncSession, fact: OrganisationFact) -> OrganisationFact:
        session.add(fact)
        await session.flush()
        return fact

    async def user_names(self, session: AsyncSession, tenant_id: UUID, user_ids: Sequence[UUID]) -> dict[UUID, str]:
        if not user_ids:
            return {}
        stmt = select(User.id, User.full_name).where(User.tenant_id == tenant_id, User.id.in_(set(user_ids)))
        return {row.id: row.full_name for row in await session.execute(stmt)}

    async def list_document_versions(
        self, session: AsyncSession, tenant_id: UUID, limit: int = 200
    ) -> list[tuple[DocumentVersion, str]]:
        """Recorded versions of this tenant's tender documents, newest first: the evidence a fact can cite."""
        stmt = (
            select(DocumentVersion, Tender.title)
            .join(Tender, Tender.id == DocumentVersion.tender_id)
            .where(DocumentVersion.tenant_id == tenant_id)
            .order_by(DocumentVersion.recorded_at.desc())
            .limit(limit)
        )
        return [(row[0], row[1]) for row in await session.execute(stmt)]

    async def documents_by_ids(
        self, session: AsyncSession, tenant_id: UUID, version_ids: Sequence[UUID]
    ) -> dict[UUID, tuple[DocumentVersion, str]]:
        if not version_ids:
            return {}
        stmt = (
            select(DocumentVersion, Tender.title)
            .join(Tender, Tender.id == DocumentVersion.tender_id)
            .where(DocumentVersion.tenant_id == tenant_id, DocumentVersion.id.in_(set(version_ids)))
        )
        return {row[0].id: (row[0], row[1]) for row in await session.execute(stmt)}

    async def real_awards(self, session: AsyncSession, tenant_id: UUID) -> list[MarketAwardRecord]:
        """Award notices that are not simulated seed data: public ones, and this tenant's own linked tenders.

        shortcut: loads every such row and matches names in Python, fine into the low thousands, then filter winners in SQL.
        """
        stmt = (
            select(MarketAwardRecord)
            .outerjoin(Tender, Tender.id == MarketAwardRecord.tender_id)
            .where(
                MarketAwardRecord.is_simulated_seed.is_(False),
                or_(MarketAwardRecord.tender_id.is_(None), Tender.tenant_id == tenant_id),
            )
        )
        return list((await session.execute(stmt)).scalars())

    async def certificates(
        self, session: AsyncSession, tenant_id: UUID, supplier_id: UUID
    ) -> tuple[list[SupplierCertificate], list[SupplierDocument]]:
        certs = await session.execute(
            select(SupplierCertificate).where(
                SupplierCertificate.tenant_id == tenant_id, SupplierCertificate.supplier_id == supplier_id
            )
        )
        docs = await session.execute(
            select(SupplierDocument).where(
                SupplierDocument.tenant_id == tenant_id, SupplierDocument.supplier_id == supplier_id
            )
        )
        return list(certs.scalars()), list(docs.scalars())

    async def awarded_tenders(
        self, session: AsyncSession, tenant_id: UUID
    ) -> list[tuple[Tender, MarketAwardRecord, BidOutcome | None]]:
        """Tenders of this tenant that have an award notice and are not simulated, with their outcome if confirmed."""
        stmt = (
            select(Tender, MarketAwardRecord, BidOutcome)
            .join(MarketAwardRecord, MarketAwardRecord.tender_id == Tender.id)
            .outerjoin(BidOutcome, BidOutcome.tender_id == Tender.id)
            .where(
                Tender.tenant_id == tenant_id,
                Tender.is_simulated_seed.is_(False),
                MarketAwardRecord.is_simulated_seed.is_(False),
            )
            .order_by(Tender.title)
        )
        return [(row[0], row[1], row[2]) for row in await session.execute(stmt)]

    async def get_tender(self, session: AsyncSession, tenant_id: UUID, tender_id: UUID) -> Tender | None:
        stmt = select(Tender).where(Tender.tenant_id == tenant_id, Tender.id == tender_id)
        return (await session.execute(stmt)).scalar_one_or_none()

    async def award_for_tender(self, session: AsyncSession, tenant_id: UUID, tender_id: UUID) -> MarketAwardRecord | None:
        stmt = (
            select(MarketAwardRecord)
            .join(Tender, Tender.id == MarketAwardRecord.tender_id)
            .where(Tender.tenant_id == tenant_id, MarketAwardRecord.tender_id == tender_id)
        )
        return (await session.execute(stmt)).scalars().first()

    async def get_outcome(self, session: AsyncSession, tenant_id: UUID, tender_id: UUID) -> BidOutcome | None:
        stmt = select(BidOutcome).where(BidOutcome.tenant_id == tenant_id, BidOutcome.tender_id == tender_id)
        return (await session.execute(stmt)).scalar_one_or_none()

    async def add_outcome(self, session: AsyncSession, outcome: BidOutcome) -> BidOutcome:
        session.add(outcome)
        await session.flush()
        return outcome
