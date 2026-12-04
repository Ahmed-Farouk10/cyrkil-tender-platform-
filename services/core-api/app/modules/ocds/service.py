"""OCDS export of one tender: loads its versions, items and linked award, then maps them with the pure rules."""

from datetime import UTC, datetime
from typing import Any
from uuid import UUID

from fastapi import HTTPException
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.rls import set_tenant_context
from app.modules.ocds.repository import OcdsRepository
from app.modules.ocds.rules import OcdsAward, OcdsItem, OcdsTender, OcdsVersion, build_package


class OcdsService:
    def __init__(self, repository: OcdsRepository | None = None) -> None:
        self._repository = repository or OcdsRepository()

    async def package(self, session: AsyncSession, tenant_id: UUID, tender_id: UUID) -> dict[str, Any]:
        await set_tenant_context(session, tenant_id)
        tender = await self._repository.tender(session, tenant_id, tender_id)
        if tender is None:
            raise HTTPException(status_code=404, detail="Tender not found.")
        version_rows = list(await self._repository.versions(session, tender.id))
        if not version_rows:
            raise HTTPException(status_code=404, detail={"code": "NO_VERSION", "message": "No version of this tender is recorded."})
        item_rows = await self._repository.items(session, [v.id for v in version_rows])
        items_by_version: dict[UUID, list[OcdsItem]] = {}
        for row in item_rows:
            items_by_version.setdefault(row.tender_version_id, []).append(
                OcdsItem(
                    item_code=row.item_code,
                    description=row.description,
                    quantity=row.quantity,
                    unit=row.unit_of_measure,
                    cpv_code=row.cpv_code,
                    hs_code=row.hs_code,
                    hs_source=row.hs_source,
                )
            )
        versions = [
            OcdsVersion(
                version_number=v.version_number,
                change_type=v.change_type,
                published_at=v.published_at,
                closing_at_utc=v.closing_at_utc,
                closing_time_published=v.closing_time_published,
                official_source_url=v.official_source_url,
                items=items_by_version.get(v.id, []),
            )
            for v in version_rows
        ]
        award_row = await self._repository.award(session, tender.id)
        award = (
            None
            if award_row is None
            else OcdsAward(
                notice_ref=award_row.notice_ref,
                winner_name=award_row.winner_name,
                winner_country=award_row.winner_country,
                awarded_value=award_row.awarded_value,
                currency=award_row.currency,
                awarded_on=award_row.awarded_on,
            )
        )
        return build_package(
            OcdsTender(
                id=tender.id,
                external_ref=tender.external_ref,
                source_portal=tender.source_portal,
                title=tender.title,
                buyer_name=tender.buyer_name,
                buyer_country=tender.buyer_country,
                notice_status=tender.notice_status,
                is_simulated_seed=tender.is_simulated_seed,
            ),
            versions,
            award,
            datetime.now(UTC),
        )
