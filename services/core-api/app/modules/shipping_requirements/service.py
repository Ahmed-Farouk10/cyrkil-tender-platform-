"""Supply options and their ranking, origin eligibility, and the requirements checklist.

Writes are idempotent and audited. Every figure is one a person entered, and nothing here calls a model.
"""

from datetime import UTC, date, datetime
from decimal import Decimal
from typing import Any
from uuid import UUID, uuid4

from fastapi import HTTPException
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.idempotency import IdempotencyService
from app.db.models import OriginEligibility, OutboxEvent, SupplyCostLine, SupplyOption, SupplyRouteLeg, Tender, TenderRequirement
from app.db.rls import set_tenant_context
from app.modules.alerts.rules import OptionRef, RouteChange, affected_option_ids
from app.modules.audit.service import AuditService
from app.modules.governance.repository import GovernanceRepository
from app.modules.shipping_requirements.repository import ShippingRequirementsRepository
from app.modules.shipping_requirements.rules import CostLineFacts, LegFacts, OptionFacts, needs_review, rank_options
from app.modules.shipping_requirements.schemas import (
    CheckRequirementRequest,
    CostLineItem,
    CreateRequirementRequest,
    CreateSupplyOptionRequest,
    OriginEligibilityItem,
    OriginEligibilityRequest,
    RankedSupplyOptionItem,
    RequirementItem,
    RequirementsResponse,
    RouteLegItem,
    SupplyOptionItem,
    SupplyOptionsResponse,
    UpdateRouteRequest,
)


def _cost_item(kind: str, amount: Decimal, note: str | None, source: str) -> CostLineItem:
    return CostLineItem(kind=kind, amount=str(amount), note=note, source=source)


def _line_source(basis: str) -> str:
    """A cost line on a confirmed option rests on the supplier's written quote; any other line was entered by a person."""
    return "QUOTE" if basis == "CONFIRMED" else "ENTERED"


def _leg_item(row: SupplyRouteLeg) -> RouteLegItem:
    return RouteLegItem(
        seq=row.seq,
        from_point=row.from_point,
        to_point=row.to_point,
        mode=row.mode,
        transit_days=row.transit_days,
        clearance_days=row.clearance_days,
        storage_days=row.storage_days,
        distance_km=str(row.distance_km) if row.distance_km is not None else None,
        note=row.note,
    )


def _option_item(row: SupplyOption, lines: list[CostLineItem], legs: list[RouteLegItem] | None = None) -> SupplyOptionItem:
    return SupplyOptionItem(
        id=row.id,
        label=row.label,
        origin_country=row.origin_country,
        currency=row.currency,
        basis=row.basis,
        quote_ref=row.quote_ref,
        ship_on=row.ship_on,
        transit_days=row.transit_days,
        arrival_on=row.arrival_on,
        cost_lines=lines,
        created_at=row.created_at,
        customs_treatment=row.customs_treatment,
        treatment_source=row.treatment_source,
        route_legs=legs or [],
    )


def _requirement_item(row: TenderRequirement, today: date) -> RequirementItem:
    return RequirementItem(
        id=row.id,
        label=row.label,
        status=row.status,
        official_url=row.official_url,
        last_checked_on=row.last_checked_on,
        needs_review=needs_review(row.last_checked_on, today),
    )


def _eligibility_item(row: OriginEligibility) -> OriginEligibilityItem:
    return OriginEligibilityItem(country=row.country, eligible=row.eligible, source_note=row.source_note, recorded_at=row.recorded_at)


class ShippingRequirementsService:
    def __init__(
        self,
        repository: ShippingRequirementsRepository | None = None,
        idempotency_service: IdempotencyService | None = None,
    ) -> None:
        self._repository = repository or ShippingRequirementsRepository()
        self._idempotency = idempotency_service or IdempotencyService()
        self._audit = AuditService()
        self._users = GovernanceRepository()

    async def create_option(
        self,
        session: AsyncSession,
        tenant_id: UUID,
        actor_id: UUID,
        tender_id: UUID,
        idempotency_key: str,
        payload: CreateSupplyOptionRequest,
    ) -> SupplyOptionItem:
        endpoint = f"POST:/api/v1/tenders/{tender_id}/supply-options"
        body = payload.model_dump(mode="json")
        request_hash = self._idempotency.compute_request_hash(body)
        await set_tenant_context(session, tenant_id)
        await self._authorize(session, tenant_id, actor_id)
        cached = await self._cached(session, tenant_id, idempotency_key, endpoint, request_hash)
        if cached is not None:
            return SupplyOptionItem.model_validate(cached)

        await self._require_tender(session, tenant_id, tender_id)
        row = await self._repository.add_option(
            session,
            tenant_id,
            tender_id,
            actor_id,
            {
                "label": payload.label,
                "origin_country": payload.origin_country,
                "currency": payload.currency,
                "basis": payload.basis,
                "quote_ref": payload.quote_ref,
                "ship_on": payload.ship_on,
                "transit_days": payload.transit_days,
                "arrival_on": payload.arrival_on,
                "customs_treatment": "UNKNOWN",
                "treatment_source": None,
            },
        )
        lines: list[CostLineItem] = []
        for line in payload.cost_lines:
            source = _line_source(payload.basis)
            await self._repository.add_cost_line(session, tenant_id, row.id, line.kind, line.amount, line.note, source)
            lines.append(_cost_item(line.kind, line.amount, line.note, source))
        result = _option_item(row, lines)
        await self._record(session, tenant_id, actor_id, tender_id, "SUPPLY_OPTION_RECORDED", "supply_option", row.id, body)
        if any(line.kind == "DUTY" for line in payload.cost_lines):
            await self._route_affected(session, tenant_id, tender_id, "duty", "Import duty", [OptionRef(str(row.id), row.origin_country)], option_id=str(row.id))
        await self._save_response(session, tenant_id, idempotency_key, endpoint, request_hash, result.model_dump(mode="json"))
        await session.commit()
        return result

    async def list_options(
        self, session: AsyncSession, tenant_id: UUID, tender_id: UUID, required_by: date | None
    ) -> SupplyOptionsResponse:
        """Read-only. Ranks eligible options by landed total and flags arrival against the required date."""
        await set_tenant_context(session, tenant_id)
        await self._require_tender(session, tenant_id, tender_id)
        options = list(await self._repository.list_options(session, tenant_id, tender_id))
        lines = await self._repository.cost_lines_for(session, tenant_id, [o.id for o in options])
        eligibility = {
            row.country: row.eligible for row in await self._repository.list_eligibility(session, tenant_id, tender_id)
        }
        lines_by_option: dict[UUID, list[SupplyCostLine]] = {}
        for line in lines:
            lines_by_option.setdefault(line.option_id, []).append(line)
        legs_by_option: dict[UUID, list[SupplyRouteLeg]] = {}
        for leg in await self._repository.legs_for(session, tenant_id, [o.id for o in options]):
            legs_by_option.setdefault(leg.option_id, []).append(leg)

        facts = [
            OptionFacts(
                option_id=str(option.id),
                origin_country=option.origin_country,
                basis=option.basis,
                lines=tuple(
                    CostLineFacts(kind=line.kind, amount=line.amount, currency=option.currency)
                    for line in lines_by_option.get(option.id, [])
                ),
                ship_on=option.ship_on,
                transit_days=option.transit_days,
                arrival_on=option.arrival_on,
                currency=option.currency,
                legs=tuple(
                    LegFacts(
                        seq=leg.seq,
                        from_point=leg.from_point,
                        to_point=leg.to_point,
                        mode=leg.mode,
                        transit_days=leg.transit_days,
                        clearance_days=leg.clearance_days,
                        storage_days=leg.storage_days,
                        distance_km=leg.distance_km,
                    )
                    for leg in legs_by_option.get(option.id, [])
                ),
                customs_treatment=option.customs_treatment,
            )
            for option in options
        ]
        ranked = {r.option_id: r for r in rank_options(facts, eligibility, required_by)}
        items = []
        for option in options:
            row = ranked[str(option.id)]
            option_lines = [_cost_item(line.kind, line.amount, line.note, line.source) for line in lines_by_option.get(option.id, [])]
            option_legs = [_leg_item(leg) for leg in legs_by_option.get(option.id, [])]
            items.append(
                RankedSupplyOptionItem(
                    option=_option_item(option, option_lines, option_legs),
                    landed_total=str(row.landed_total) if row.landed_total is not None else None,
                    landed_total_currency=row.landed_total_currency,
                    landed_total_reason=row.landed_total_reason,
                    origin_status=row.origin_status,
                    arrival_on=row.arrival_on,
                    arrives_before_required=row.arrives_before_required,
                    rank=row.rank,
                    door_to_door_days=row.door_to_door_days,
                    exit_point=row.exit_point,
                    entry_point=row.entry_point,
                    customs_treatment=row.customs_treatment,
                    total_distance_km=str(row.total_distance_km) if row.total_distance_km is not None else None,
                    reasons=row.reasons,
                )
            )
        items.sort(key=lambda item: (item.rank is None, item.rank or 0, str(item.option.id)))
        return SupplyOptionsResponse(tender_id=tender_id, required_by=required_by, options=items)

    async def record_origin(
        self,
        session: AsyncSession,
        tenant_id: UUID,
        actor_id: UUID,
        tender_id: UUID,
        country: str,
        idempotency_key: str,
        payload: OriginEligibilityRequest,
    ) -> OriginEligibilityItem:
        """Record or change whether goods from one country are eligible, with the note it came from."""
        endpoint = f"PUT:/api/v1/tenders/{tender_id}/origin-eligibility/{country}"
        body = payload.model_dump(mode="json")
        request_hash = self._idempotency.compute_request_hash(body)
        await set_tenant_context(session, tenant_id)
        await self._authorize(session, tenant_id, actor_id)
        cached = await self._cached(session, tenant_id, idempotency_key, endpoint, request_hash)
        if cached is not None:
            return OriginEligibilityItem.model_validate(cached)

        await self._require_tender(session, tenant_id, tender_id)
        row = await self._repository.get_eligibility(session, tenant_id, tender_id, country)
        previous_eligible = row.eligible if row is not None else None
        if row is None:
            row = await self._repository.add_eligibility(
                session, tenant_id, tender_id, actor_id, country, payload.eligible, payload.source_note
            )
        else:
            row.eligible = payload.eligible
            row.source_note = payload.source_note
            row.recorded_by = actor_id
            row.recorded_at = datetime.now(UTC)
            await session.flush()
        result = _eligibility_item(row)
        await self._record(session, tenant_id, actor_id, tender_id, "ORIGIN_ELIGIBILITY_RECORDED", "origin_eligibility", row.id, {"country": country, **body})
        if previous_eligible != payload.eligible:
            await self._route_affected(session, tenant_id, tender_id, "origin_eligibility", country, await self._option_refs(session, tenant_id, tender_id), origin_country=country)
        await self._save_response(session, tenant_id, idempotency_key, endpoint, request_hash, result.model_dump(mode="json"))
        await session.commit()
        return result

    async def list_origin(self, session: AsyncSession, tenant_id: UUID, tender_id: UUID) -> list[OriginEligibilityItem]:
        await set_tenant_context(session, tenant_id)
        await self._require_tender(session, tenant_id, tender_id)
        return [_eligibility_item(row) for row in await self._repository.list_eligibility(session, tenant_id, tender_id)]

    async def create_requirement(
        self,
        session: AsyncSession,
        tenant_id: UUID,
        actor_id: UUID,
        tender_id: UUID,
        idempotency_key: str,
        payload: CreateRequirementRequest,
    ) -> RequirementItem:
        endpoint = f"POST:/api/v1/tenders/{tender_id}/requirements"
        body = payload.model_dump(mode="json")
        request_hash = self._idempotency.compute_request_hash(body)
        await set_tenant_context(session, tenant_id)
        await self._authorize(session, tenant_id, actor_id)
        cached = await self._cached(session, tenant_id, idempotency_key, endpoint, request_hash)
        if cached is not None:
            return RequirementItem.model_validate(cached)

        await self._require_tender(session, tenant_id, tender_id)
        row = await self._repository.add_requirement(session, tenant_id, tender_id, actor_id, payload.label, payload.official_url)
        result = _requirement_item(row, datetime.now(UTC).date())
        await self._record(session, tenant_id, actor_id, tender_id, "REQUIREMENT_ADDED", "tender_requirement", row.id, body)
        await self._save_response(session, tenant_id, idempotency_key, endpoint, request_hash, result.model_dump(mode="json"))
        await session.commit()
        return result

    async def check_requirement(
        self,
        session: AsyncSession,
        tenant_id: UUID,
        actor_id: UUID,
        tender_id: UUID,
        requirement_id: UUID,
        idempotency_key: str,
        payload: CheckRequirementRequest,
    ) -> RequirementItem:
        """Record a manual check of a requirement against its official page. A check cannot be in the future."""
        endpoint = f"POST:/api/v1/tenders/{tender_id}/requirements/{requirement_id}/check"
        body = payload.model_dump(mode="json")
        request_hash = self._idempotency.compute_request_hash(body)
        await set_tenant_context(session, tenant_id)
        await self._authorize(session, tenant_id, actor_id)
        cached = await self._cached(session, tenant_id, idempotency_key, endpoint, request_hash)
        if cached is not None:
            return RequirementItem.model_validate(cached)

        today = datetime.now(UTC).date()
        if payload.last_checked_on > today:
            raise HTTPException(status_code=422, detail="last_checked_on cannot be in the future.")
        row = await self._repository.get_requirement(session, tenant_id, tender_id, requirement_id)
        if row is None:
            raise HTTPException(status_code=404, detail="Requirement not found on this tender.")
        previous_status = row.status
        row.status = payload.status
        row.official_url = payload.official_url
        row.last_checked_on = payload.last_checked_on
        await session.flush()
        result = _requirement_item(row, today)
        await self._record(session, tenant_id, actor_id, tender_id, "REQUIREMENT_CHECKED", "tender_requirement", row.id, body)
        if previous_status != payload.status:
            await self._route_affected(session, tenant_id, tender_id, "requirement", row.label, await self._option_refs(session, tenant_id, tender_id))
        await self._save_response(session, tenant_id, idempotency_key, endpoint, request_hash, result.model_dump(mode="json"))
        await session.commit()
        return result

    async def list_requirements(self, session: AsyncSession, tenant_id: UUID, tender_id: UUID) -> RequirementsResponse:
        await set_tenant_context(session, tenant_id)
        await self._require_tender(session, tenant_id, tender_id)
        today = datetime.now(UTC).date()
        rows = await self._repository.list_requirements(session, tenant_id, tender_id)
        return RequirementsResponse(tender_id=tender_id, items=[_requirement_item(row, today) for row in rows])

    async def _option_refs(self, session: AsyncSession, tenant_id: UUID, tender_id: UUID) -> list[OptionRef]:
        options = await self._repository.list_options(session, tenant_id, tender_id)
        return [OptionRef(str(option.id), option.origin_country) for option in options]

    async def _route_affected(
        self,
        session: AsyncSession,
        tenant_id: UUID,
        tender_id: UUID,
        change: RouteChange,
        what: str,
        options: list[OptionRef],
        *,
        origin_country: str | None = None,
        option_id: str | None = None,
    ) -> None:
        """Outbox event for the supply options a change affects; nothing is written when no option is affected."""
        option_ids = affected_option_ids(change, options, origin_country=origin_country, option_id=option_id)
        if not option_ids:
            return
        session.add(
            OutboxEvent(
                id=uuid4(),
                tenant_id=tenant_id,
                tender_id=tender_id,
                event_type="SUPPLY_ROUTE_AFFECTED",
                payload_json={
                    "tender_id": str(tender_id),
                    "change": change,
                    "what": what,
                    "option_ids": option_ids,
                },
                status="PENDING",
            )
        )
        await session.flush()

    async def _require_tender(self, session: AsyncSession, tenant_id: UUID, tender_id: UUID) -> Tender:
        tender = await self._repository.get_tender(session, tenant_id, tender_id)
        if tender is None:
            raise HTTPException(status_code=404, detail="Tender not found.")
        return tender

    async def _authorize(self, session: AsyncSession, tenant_id: UUID, actor_id: UUID) -> None:
        """Known user only. Checked before a replay, since cached responses are not keyed by actor."""
        if await self._users.get_user_role(session, tenant_id, actor_id) is None:
            raise HTTPException(status_code=403, detail={"code": "UNKNOWN_ACTOR"})

    async def _cached(
        self, session: AsyncSession, tenant_id: UUID, idempotency_key: str, endpoint: str, request_hash: str
    ) -> dict[str, Any] | None:
        cached = await self._idempotency.get_cached_response(
            session=session,
            tenant_id=tenant_id,
            idempotency_key=idempotency_key,
            endpoint=endpoint,
            request_hash=request_hash,
        )
        return cached["body"] if cached is not None else None

    async def _save_response(
        self,
        session: AsyncSession,
        tenant_id: UUID,
        idempotency_key: str,
        endpoint: str,
        request_hash: str,
        body: dict[str, Any],
    ) -> None:
        await self._idempotency.save_response(
            session=session,
            tenant_id=tenant_id,
            idempotency_key=idempotency_key,
            endpoint=endpoint,
            request_hash=request_hash,
            response_status=200,
            response_body_json=body,
        )

    async def _record(
        self,
        session: AsyncSession,
        tenant_id: UUID,
        actor_id: UUID,
        tender_id: UUID,
        action: str,
        entity_type: str,
        entity_id: UUID,
        payload: dict[str, Any],
    ) -> None:
        await self._audit.append_audit_event(
            session=session,
            tenant_id=tenant_id,
            tender_id=tender_id,
            actor_id=actor_id,
            action=action,
            entity_type=entity_type,
            entity_id=entity_id,
            payload={"entity_id": str(entity_id), **payload},
        )

    async def replace_route(
        self,
        session: AsyncSession,
        tenant_id: UUID,
        actor_id: UUID,
        tender_id: UUID,
        option_id: UUID,
        idempotency_key: str,
        payload: UpdateRouteRequest,
    ) -> SupplyOptionItem:
        """Replace the whole route of one option and record how its customs treatment was read. Audit and outbox in one transaction."""
        endpoint = f"PUT:/api/v1/tenders/{tender_id}/supply-options/{option_id}/route"
        body = payload.model_dump(mode="json")
        request_hash = self._idempotency.compute_request_hash(body)
        await set_tenant_context(session, tenant_id)
        await self._authorize(session, tenant_id, actor_id)
        cached = await self._cached(session, tenant_id, idempotency_key, endpoint, request_hash)
        if cached is not None:
            return SupplyOptionItem.model_validate(cached)

        option = await self._repository.get_option(session, tenant_id, tender_id, option_id)
        if option is None:
            raise HTTPException(status_code=404, detail="Supply option not found on this tender.")
        option.customs_treatment = payload.customs_treatment
        option.treatment_source = payload.treatment_source
        await session.flush()
        await self._repository.replace_legs(
            session,
            tenant_id,
            option.id,
            [
                {
                    "from_point": leg.from_point,
                    "to_point": leg.to_point,
                    "mode": leg.mode,
                    "transit_days": leg.transit_days,
                    "clearance_days": leg.clearance_days,
                    "storage_days": leg.storage_days,
                    "distance_km": leg.distance_km,
                    "note": leg.note,
                }
                for leg in payload.legs
            ],
        )
        legs = await self._repository.legs_for(session, tenant_id, [option.id])
        lines = await self._repository.cost_lines_for(session, tenant_id, [option.id])
        result = _option_item(
            option,
            [_cost_item(line.kind, line.amount, line.note, line.source) for line in lines],
            [_leg_item(leg) for leg in legs],
        )
        session.add(
            OutboxEvent(
                id=uuid4(),
                tenant_id=tenant_id,
                tender_id=tender_id,
                event_type="SUPPLY_ROUTE_UPDATED",
                status="PENDING",
                payload_json={"option_id": str(option.id), "leg_count": len(payload.legs), "customs_treatment": payload.customs_treatment},
            )
        )
        await self._record(session, tenant_id, actor_id, tender_id, "SUPPLY_ROUTE_UPDATED", "supply_option", option.id, body)
        await self._save_response(session, tenant_id, idempotency_key, endpoint, request_hash, result.model_dump(mode="json"))
        await session.commit()
        return result
