"""Read existing tenant-scoped records; public award rows follow their existing RLS policy."""

from uuid import UUID
from sqlalchemy import exists, func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession
from app.db.models import (
    BoqItem,
    LocalPartner,
    MarketAwardRecord,
    PartnerEvaluation,
    Rfq,
    Supplier,
    SupplierCertificate,
    SupplierEvaluation,
    SupplierQuote,
    Tender,
)
from app.modules.network.schemas import NetworkRecord

RECORD_LIMIT = 2000


class NetworkRepository:
    async def country_counts(self, session: AsyncSession, tenant: UUID):
        tenders = (
            await session.execute(
                select(Tender.buyer_country, Tender.notice_status, func.count())
                .where(
                    Tender.tenant_id == tenant,
                    Tender.is_simulated_seed.is_(False),
                    Tender.archived_at.is_(None),
                )
                .group_by(Tender.buyer_country, Tender.notice_status)
            )
        ).all()
        awards = await session.scalar(
            select(func.count(MarketAwardRecord.id)).where(
                MarketAwardRecord.is_simulated_seed.is_(False),
                or_(
                    MarketAwardRecord.tender_id.is_(None),
                    MarketAwardRecord.tender_id.in_(
                        select(Tender.id).where(
                            Tender.tenant_id == tenant,
                            Tender.is_simulated_seed.is_(False),
                            Tender.archived_at.is_(None),
                        )
                    ),
                ),
            )
        )
        return tenders, awards or 0

    async def records(
        self,
        session: AsyncSession,
        tenant: UUID,
        buyer: str | None,
        country: str | None,
        cpv: str | None,
    ) -> tuple[list[NetworkRecord], bool]:
        query = select(Tender).where(
            Tender.tenant_id == tenant,
            Tender.is_simulated_seed.is_(False),
            Tender.archived_at.is_(None),
        )
        awards = select(MarketAwardRecord).where(
            MarketAwardRecord.is_simulated_seed.is_(False),
            or_(
                MarketAwardRecord.tender_id.is_(None),
                MarketAwardRecord.tender_id.in_(
                    select(Tender.id).where(
                        Tender.tenant_id == tenant,
                        Tender.archived_at.is_(None),
                        Tender.is_simulated_seed.is_(False),
                    )
                ),
            ),
        )
        if buyer:
            query = query.where(
                func.lower(Tender.buyer_name).contains(
                    buyer.casefold(), autoescape=True
                )
            )
            awards = awards.where(
                func.lower(MarketAwardRecord.buyer_name).contains(
                    buyer.casefold(), autoescape=True
                )
            )
        if country:
            query = query.where(Tender.buyer_country == country)
            awards = awards.where(MarketAwardRecord.buyer_country == country)
        if cpv:
            query = query.where(
                exists(
                    select(BoqItem.id).where(
                        BoqItem.tenant_id == tenant,
                        BoqItem.tender_version_id == Tender.current_version_id,
                        BoqItem.cpv_code.startswith(cpv),
                    )
                )
            )
            awards = awards.where(MarketAwardRecord.cpv_code.startswith(cpv))
        tenders = list(
            (
                await session.scalars(query.order_by(Tender.id).limit(RECORD_LIMIT + 1))
            ).all()
        )
        award_rows = list(
            (
                await session.scalars(
                    awards.order_by(MarketAwardRecord.id).limit(RECORD_LIMIT + 1)
                )
            ).all()
        )
        truncated = len(tenders) > RECORD_LIMIT or len(award_rows) > RECORD_LIMIT
        tenders, award_rows = tenders[:RECORD_LIMIT], award_rows[:RECORD_LIMIT]
        result = [
            NetworkRecord(
                id=f"tender:{t.id}",
                kind="TENDER",
                label=t.title,
                tender_id=str(t.id),
                buyer=t.buyer_name,
                country=t.buyer_country,
            )
            for t in tenders
        ]
        result.extend(
            NetworkRecord(
                id=f"award:{a.id}",
                kind="AWARD",
                label=a.title,
                tender_id=str(a.tender_id) if a.tender_id else None,
                buyer=a.buyer_name,
                country=a.buyer_country,
                cpv=a.cpv_code,
                winner=a.winner_name,
                currency=a.currency,
                value=str(a.awarded_value) if a.awarded_value is not None else None,
                date=(a.awarded_on or a.notice_published_on).isoformat()
                if (a.awarded_on or a.notice_published_on)
                else None,
            )
            for a in award_rows
        )
        ids = [t.id for t in tenders]
        if not ids:
            return result, truncated
        titles = {str(t.id): t.title for t in tenders}
        supplier_links = (
            await session.execute(
                select(Rfq, Supplier, SupplierQuote)
                .join(Supplier, Supplier.id == Rfq.supplier_id)
                .outerjoin(
                    SupplierQuote,
                    (SupplierQuote.rfq_id == Rfq.id)
                    & (SupplierQuote.tenant_id == tenant),
                )
                .where(
                    Rfq.tenant_id == tenant,
                    Supplier.tenant_id == tenant,
                    Rfq.tender_id.in_(ids),
                )
                .order_by(Rfq.id)
                .limit(RECORD_LIMIT + 1)
            )
        ).all()
        truncated |= len(supplier_links) > RECORD_LIMIT
        for rfq, supplier, quote in supplier_links[:RECORD_LIMIT]:
            result.append(
                NetworkRecord(
                    id=f"rfq:{rfq.id}",
                    kind="RFQ",
                    tender_id=str(rfq.tender_id),
                    label=titles[str(rfq.tender_id)],
                    party_id=str(supplier.id),
                    party_name=supplier.legal_name,
                    sanctions=supplier.sanctions_screening_status,
                )
            )
            if quote:
                result.append(
                    NetworkRecord(
                        id=f"quote:{quote.id}",
                        kind="QUOTE",
                        tender_id=str(rfq.tender_id),
                        label=titles[str(rfq.tender_id)],
                        party_id=str(supplier.id),
                        party_name=supplier.legal_name,
                        sanctions=supplier.sanctions_screening_status,
                        currency=quote.currency,
                        value=str(quote.unit_price),
                        date=quote.received_at.date().isoformat(),
                    )
                )
        evaluations = (
            await session.execute(
                select(SupplierEvaluation, Supplier, BoqItem, Tender)
                .join(Supplier, Supplier.id == SupplierEvaluation.supplier_id)
                .join(BoqItem, BoqItem.id == SupplierEvaluation.boq_item_id)
                .join(
                    Tender,
                    Tender.current_version_id == SupplierEvaluation.tender_version_id,
                )
                .where(
                    SupplierEvaluation.tenant_id == tenant,
                    Supplier.tenant_id == tenant,
                    BoqItem.tenant_id == tenant,
                    Tender.tenant_id == tenant,
                    Tender.id.in_(ids),
                )
                .order_by(SupplierEvaluation.id)
                .limit(RECORD_LIMIT + 1)
            )
        ).all()
        truncated |= len(evaluations) > RECORD_LIMIT
        supplier_ids = {s.id for _, s, _, _ in evaluations[:RECORD_LIMIT]}
        certificates = (
            (
                await session.scalars(
                    select(SupplierCertificate)
                    .where(
                        SupplierCertificate.tenant_id == tenant,
                        SupplierCertificate.supplier_id.in_(supplier_ids),
                    )
                    .order_by(SupplierCertificate.id)
                )
            ).all()
            if supplier_ids
            else []
        )
        for evaluation, supplier, item, tender in evaluations[:RECORD_LIMIT]:
            result.append(
                NetworkRecord(
                    id=f"evaluation:{evaluation.id}",
                    kind="SUPPLIER_EVALUATION",
                    tender_id=str(tender.id),
                    label=tender.title,
                    party_id=str(supplier.id),
                    party_name=supplier.legal_name,
                    sanctions=supplier.sanctions_screening_status,
                    coverage=[f"{item.item_code}: {item.description}"],
                    certificates=[
                        f"{c.cert_code} · {c.verification_status} · {c.expires_at.isoformat()}"
                        for c in certificates
                        if c.supplier_id == supplier.id
                    ],
                    missing=[str(g) for g in evaluation.gap_reasons_json],
                )
            )
        partners = (
            await session.execute(
                select(PartnerEvaluation, LocalPartner, Tender)
                .join(LocalPartner, LocalPartner.id == PartnerEvaluation.partner_id)
                .join(
                    Tender,
                    (Tender.id == PartnerEvaluation.tender_id)
                    & (
                        Tender.current_version_id == PartnerEvaluation.tender_version_id
                    ),
                )
                .where(
                    PartnerEvaluation.tenant_id == tenant,
                    LocalPartner.tenant_id == tenant,
                    Tender.tenant_id == tenant,
                    Tender.id.in_(ids),
                )
                .order_by(PartnerEvaluation.id)
                .limit(RECORD_LIMIT + 1)
            )
        ).all()
        truncated |= len(partners) > RECORD_LIMIT
        for evaluation, partner, tender in partners[:RECORD_LIMIT]:
            result.append(
                NetworkRecord(
                    id=f"partner-evaluation:{evaluation.id}",
                    kind="PARTNER_EVALUATION",
                    tender_id=str(tender.id),
                    label=tender.title,
                    party_id=str(partner.id),
                    party_name=partner.legal_name,
                    sanctions=partner.sanctions_screening_status,
                    coverage=[str(c) for c in evaluation.covers_json],
                    missing=[str(g) for g in evaluation.missing_gaps_json],
                )
            )
        return list({r.id: r for r in result}.values()), truncated
