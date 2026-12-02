"""Data access repository for local partner eligibility and scoring under tenant RLS."""

from typing import Any
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.db.models import LocalPartner, PartnerEvaluation, Tender, TenderVersion
from app.db.rls import set_tenant_context


class PartnerRepository:
    """Repository for loading tender version, local partners, and partner evaluations."""

    async def get_partner_scoring_data(
        self,
        session: AsyncSession,
        tenant_id: UUID,
        tender_id: UUID,
    ) -> dict[str, Any] | None:
        """Load active tender version, tenant local partners, and stored evaluations."""
        await set_tenant_context(session, tenant_id)

        tender_stmt = (
            select(Tender)
            .where(Tender.tenant_id == tenant_id, Tender.id == tender_id)
            .options(selectinload(Tender.versions))
        )
        tender = (await session.execute(tender_stmt)).scalar_one_or_none()
        if tender is None:
            return None

        active_version: TenderVersion | None = None
        if tender.current_version_id is not None:
            for ver in tender.versions:
                if ver.id == tender.current_version_id:
                    active_version = ver
                    break
            if active_version is None:
                ver_stmt = select(TenderVersion).where(
                    TenderVersion.tenant_id == tenant_id,
                    TenderVersion.id == tender.current_version_id,
                )
                active_version = (await session.execute(ver_stmt)).scalar_one_or_none()

        if active_version is None:
            return {
                "tender": tender,
                "active_version": None,
                "partners": [],
                "evaluations_by_partner": {},
            }

        eval_stmt = select(PartnerEvaluation).where(
            PartnerEvaluation.tenant_id == tenant_id,
            PartnerEvaluation.tender_id == tender_id,
            PartnerEvaluation.tender_version_id == active_version.id,
        )
        evaluations = list((await session.execute(eval_stmt)).scalars().all())
        evaluations_by_partner = {ev.partner_id: ev for ev in evaluations}

        if tender.is_simulated_seed:
            partners_stmt = select(LocalPartner).where(LocalPartner.tenant_id == tenant_id)
            partners = list((await session.execute(partners_stmt)).scalars().all())
        else:
            evaluated_ids = list(evaluations_by_partner.keys())
            if evaluated_ids:
                partners_stmt = select(LocalPartner).where(
                    LocalPartner.tenant_id == tenant_id,
                    (LocalPartner.id.in_(evaluated_ids))
                    | (LocalPartner.country == tender.buyer_country),
                )
            else:
                partners_stmt = select(LocalPartner).where(
                    LocalPartner.tenant_id == tenant_id,
                    LocalPartner.country == tender.buyer_country,
                )
            partners = list((await session.execute(partners_stmt)).scalars().all())

        return {
            "tender": tender,
            "active_version": active_version,
            "partners": partners,
            "evaluations_by_partner": evaluations_by_partner,
        }
