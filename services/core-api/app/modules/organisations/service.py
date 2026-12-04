"""Company dossiers: organisations, facts with provenance, GLEIF imports, CYRKIL's derived facts and confirmed bid outcomes.

Writes are idempotent and audited. Every state change adds an outbox event and an audit entry in the same transaction.
"""

from datetime import UTC, date, datetime
from typing import Any
from uuid import UUID, uuid4

from fastapi import HTTPException
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.idempotency import IdempotencyService
from app.db.models import (
    BidOutcome,
    DocumentVersion,
    MarketAwardRecord,
    Organisation,
    OrganisationFact,
    OutboxEvent,
    Tender,
)
from app.db.rls import set_tenant_context
from app.modules.audit.service import AuditService
from app.modules.governance.repository import GovernanceRepository
from app.modules.organisations.gleif import GleifClient, GleifUnavailable
from app.modules.organisations.repository import LinkedRow, OrganisationRepository
from app.modules.organisations.rules import (
    LINKED_KINDS,
    ConfirmedOutcome,
    RegistryFact,
    best_name_match,
    expiry_state,
    parse_gleif_record,
    GleifRecordError,
    suggest_outcome,
    win_rates,
)
from app.modules.organisations.schemas import (
    AddFactRequest,
    BidOutcomeConfirmed,
    BidOutcomeItem,
    BidOutcomesResponse,
    BidOutcomeSuggestion,
    ConfirmOutcomeRequest,
    CreateOrganisationRequest,
    DerivedFactItem,
    DocumentRef,
    EvidenceDocumentItem,
    EvidenceDocumentListResponse,
    FactItem,
    GleifImportRequest,
    GleifSearchItem,
    GleifSearchResponse,
    OrganisationDossier,
    OrganisationListItem,
    OrganisationListResponse,
    WinRateItem,
)

from app.modules.sanctions.repository import SanctionsRepository
from app.modules.sanctions.schemas import ScreeningRecord, SubjectType


def _today() -> date:
    return datetime.now(UTC).date()


def _name(organisation: Organisation, linked: LinkedRow | None) -> str | None:
    if linked is not None:
        return linked.name
    return organisation.display_name


def _document_ref(version: DocumentVersion, title: str | None) -> DocumentRef:
    return DocumentRef(
        id=version.id,
        document_name=version.document_name,
        version_number=version.version_number,
        sha256=version.sha256,
        tender_id=version.tender_id,
        tender_title=title,
    )


class OrganisationService:
    def __init__(
        self,
        repository: OrganisationRepository | None = None,
        idempotency_service: IdempotencyService | None = None,
        gleif: GleifClient | None = None,
    ) -> None:
        self._repository = repository or OrganisationRepository()
        self._idempotency = idempotency_service or IdempotencyService()
        self._audit = AuditService()
        self._users = GovernanceRepository()
        self._gleif = gleif or GleifClient()

    # ---- organisations -------------------------------------------------------------------------------------------

    async def list_organisations(self, session: AsyncSession, tenant_id: UUID) -> OrganisationListResponse:
        await set_tenant_context(session, tenant_id)
        organisations = await self._repository.list_organisations(session, tenant_id)
        linked = await self._repository.linked_rows(session, tenant_id, organisations)
        items = [
            OrganisationListItem(
                id=o.id,
                kind=o.kind,
                name=_name(o, linked.get(o.id)),
                country=linked[o.id].country if o.id in linked else o.country,
                lei=o.lei,
                linked=o.id in linked,
            )
            for o in organisations
        ]
        items.sort(key=lambda item: (item.kind != "OWN", (item.name or "").casefold()))
        return OrganisationListResponse(items=items)

    async def create_organisation(
        self,
        session: AsyncSession,
        tenant_id: UUID,
        actor_id: UUID,
        idempotency_key: str,
        payload: CreateOrganisationRequest,
    ) -> OrganisationDossier:
        endpoint = "POST:/api/v1/organisations"
        body = payload.model_dump(mode="json")
        request_hash = self._idempotency.compute_request_hash(body)
        await set_tenant_context(session, tenant_id)
        await self._authorize(session, tenant_id, actor_id)
        cached = await self._cached(session, tenant_id, idempotency_key, endpoint, request_hash)
        if cached is not None:
            return OrganisationDossier.model_validate(cached)

        link_column = LINKED_KINDS.get(payload.kind)
        links = {
            "supplier_id": payload.supplier_id,
            "partner_id": payload.partner_id,
            "buyer_id": payload.buyer_id,
        }
        chosen = {column: value for column, value in links.items() if value is not None}
        if link_column is None:
            if chosen:
                raise HTTPException(status_code=422, detail={"code": "LINK_NOT_ALLOWED"})
            if not payload.display_name or not payload.display_name.strip():
                raise HTTPException(status_code=422, detail={"code": "NAME_REQUIRED"})
        else:
            if set(chosen) != {link_column}:
                raise HTTPException(status_code=422, detail={"code": "LINK_REQUIRED"})
            row_id = chosen[link_column]
            if not await self._repository.link_exists(session, tenant_id, payload.kind, row_id):
                raise HTTPException(status_code=404, detail={"code": "LINKED_ROW_NOT_FOUND"})
            if await self._repository.link_taken(session, tenant_id, link_column, row_id):
                raise HTTPException(status_code=409, detail={"code": "ALREADY_IN_FILE"})
        if payload.kind == "OWN" and await self._repository.own_organisation(session, tenant_id) is not None:
            raise HTTPException(status_code=409, detail={"code": "OWN_COMPANY_EXISTS"})

        organisation = await self._repository.add_organisation(
            session,
            Organisation(
                id=uuid4(),
                tenant_id=tenant_id,
                kind=payload.kind,
                display_name=None if link_column else payload.display_name.strip(),
                country=None if link_column else payload.country,
                lei=payload.lei,
                created_by=actor_id,
                **chosen,
            ),
        )
        await self._record(session, tenant_id, actor_id, "ORGANISATION_CREATED", organisation.id, {"kind": payload.kind})
        result = await self._dossier(session, tenant_id, organisation)
        await self._save_response(session, tenant_id, idempotency_key, endpoint, request_hash, result.model_dump(mode="json"))
        await session.commit()
        return result

    async def dossier(self, session: AsyncSession, tenant_id: UUID, organisation_id: UUID) -> OrganisationDossier:
        await set_tenant_context(session, tenant_id)
        organisation = await self._require(session, tenant_id, organisation_id)
        return await self._dossier(session, tenant_id, organisation)

    # ---- facts ---------------------------------------------------------------------------------------------------

    async def add_fact(
        self,
        session: AsyncSession,
        tenant_id: UUID,
        actor_id: UUID,
        organisation_id: UUID,
        idempotency_key: str,
        payload: AddFactRequest,
    ) -> OrganisationDossier:
        """A person's entry. It stays NEEDS_REVIEW until a different user confirms it."""
        endpoint = f"POST:/api/v1/organisations/{organisation_id}/facts"
        body = payload.model_dump(mode="json")
        request_hash = self._idempotency.compute_request_hash(body)
        await set_tenant_context(session, tenant_id)
        await self._authorize(session, tenant_id, actor_id)
        cached = await self._cached(session, tenant_id, idempotency_key, endpoint, request_hash)
        if cached is not None:
            return OrganisationDossier.model_validate(cached)

        organisation = await self._require(session, tenant_id, organisation_id)
        source_ref = None
        if payload.document_version_id is not None:
            found = await self._repository.documents_by_ids(session, tenant_id, [payload.document_version_id])
            if payload.document_version_id not in found:
                raise HTTPException(status_code=404, detail={"code": "DOCUMENT_NOT_FOUND"})
            source_ref = str(payload.document_version_id)
        fact = OrganisationFact(
            id=uuid4(),
            tenant_id=tenant_id,
            organisation_id=organisation.id,
            kind=payload.kind,
            value=payload.value.strip(),
            source=payload.source,
            source_ref=source_ref,
            source_url=payload.source_url,
            checked_on=payload.checked_on or _today(),
            status="NEEDS_REVIEW",
            recorded_by=actor_id,
        )
        await self._repository.add_fact(session, fact)
        await self._record(
            session, tenant_id, actor_id, "ORGANISATION_FACT_ADDED", organisation.id,
            {"fact_id": str(fact.id), "kind": fact.kind, "source": fact.source},
        )
        result = await self._dossier(session, tenant_id, organisation)
        await self._save_response(session, tenant_id, idempotency_key, endpoint, request_hash, result.model_dump(mode="json"))
        await session.commit()
        return result

    async def confirm_fact(
        self,
        session: AsyncSession,
        tenant_id: UUID,
        actor_id: UUID,
        organisation_id: UUID,
        fact_id: UUID,
        idempotency_key: str,
    ) -> OrganisationDossier:
        endpoint = f"POST:/api/v1/organisations/{organisation_id}/facts/{fact_id}/confirm"
        request_hash = self._idempotency.compute_request_hash({})
        await set_tenant_context(session, tenant_id)
        await self._authorize(session, tenant_id, actor_id)
        cached = await self._cached(session, tenant_id, idempotency_key, endpoint, request_hash)
        if cached is not None:
            return OrganisationDossier.model_validate(cached)

        organisation = await self._require(session, tenant_id, organisation_id)
        fact = await self._repository.get_fact(session, tenant_id, organisation.id, fact_id)
        if fact is None:
            raise HTTPException(status_code=404, detail={"code": "FACT_NOT_FOUND"})
        if fact.status == "VERIFIED":
            raise HTTPException(status_code=409, detail={"code": "ALREADY_VERIFIED"})
        if fact.recorded_by == actor_id:
            raise HTTPException(status_code=403, detail={"code": "SAME_PERSON_CANNOT_CONFIRM"})
        fact.status = "VERIFIED"
        fact.confirmed_by = actor_id
        fact.confirmed_at = datetime.now(UTC)
        await self._record(
            session, tenant_id, actor_id, "ORGANISATION_FACT_CONFIRMED", organisation.id,
            {"fact_id": str(fact.id), "kind": fact.kind},
        )
        result = await self._dossier(session, tenant_id, organisation)
        await self._save_response(session, tenant_id, idempotency_key, endpoint, request_hash, result.model_dump(mode="json"))
        await session.commit()
        return result

    # ---- GLEIF ---------------------------------------------------------------------------------------------------

    async def gleif_search(self, name: str) -> GleifSearchResponse:
        try:
            candidates = await self._gleif.search(name)
        except GleifUnavailable as exc:
            raise HTTPException(status_code=503, detail={"code": "GLEIF_UNAVAILABLE"}) from exc
        return GleifSearchResponse(items=[GleifSearchItem(lei=c.lei, name=c.name) for c in candidates])

    async def import_gleif(
        self,
        session: AsyncSession,
        tenant_id: UUID,
        actor_id: UUID,
        idempotency_key: str,
        payload: GleifImportRequest,
    ) -> OrganisationDossier:
        """Store GLEIF's record as VERIFIED facts. A new organisation is OWN or COMPETITOR; linked kinds are chosen from their own list."""
        endpoint = "POST:/api/v1/organisations/gleif/import"
        body = payload.model_dump(mode="json")
        request_hash = self._idempotency.compute_request_hash(body)
        await set_tenant_context(session, tenant_id)
        await self._authorize(session, tenant_id, actor_id)
        cached = await self._cached(session, tenant_id, idempotency_key, endpoint, request_hash)
        if cached is not None:
            return OrganisationDossier.model_validate(cached)

        organisation = None
        if payload.organisation_id is not None:
            organisation = await self._require(session, tenant_id, payload.organisation_id)
        elif payload.kind not in ("OWN", "COMPETITOR"):
            raise HTTPException(status_code=422, detail={"code": "KIND_NEEDS_LINK"})
        elif payload.kind == "OWN" and await self._repository.own_organisation(session, tenant_id) is not None:
            raise HTTPException(status_code=409, detail={"code": "OWN_COMPANY_EXISTS"})

        try:
            record = await self._gleif.record(payload.lei)
        except GleifUnavailable as exc:
            raise HTTPException(status_code=503, detail={"code": "GLEIF_UNAVAILABLE"}) from exc
        if record is None:
            raise HTTPException(status_code=404, detail={"code": "LEI_NOT_FOUND"})
        try:
            registry_facts = parse_gleif_record(record)
        except GleifRecordError as exc:
            raise HTTPException(status_code=502, detail={"code": "GLEIF_RECORD_UNREADABLE"}) from exc
        legal_name = next((f.value for f in registry_facts if f.kind == "LEGAL_NAME"), None)
        if legal_name is None:
            raise HTTPException(status_code=502, detail={"code": "GLEIF_RECORD_UNREADABLE"})

        if organisation is None:
            organisation = await self._repository.add_organisation(
                session,
                Organisation(
                    id=uuid4(),
                    tenant_id=tenant_id,
                    kind=payload.kind,
                    display_name=legal_name,
                    country=next((f.value for f in registry_facts if f.kind == "COUNTRY" and len(f.value) == 2), None),
                    lei=payload.lei,
                    created_by=actor_id,
                ),
            )
        elif organisation.lei and organisation.lei != payload.lei:
            raise HTTPException(status_code=409, detail={"code": "LEI_MISMATCH"})
        else:
            organisation.lei = payload.lei

        existing = {(f.kind, f.value) for f in await self._repository.list_facts(session, tenant_id, organisation.id)}
        added = 0
        for registry_fact in registry_facts:
            if (registry_fact.kind, registry_fact.value) in existing:
                continue
            await self._repository.add_fact(session, self._gleif_fact(tenant_id, organisation.id, actor_id, registry_fact, payload.lei))
            existing.add((registry_fact.kind, registry_fact.value))
            added += 1
        await self._record(
            session, tenant_id, actor_id, "ORGANISATION_GLEIF_IMPORTED", organisation.id,
            {"lei": payload.lei, "facts_added": added},
        )
        result = await self._dossier(session, tenant_id, organisation)
        await self._save_response(session, tenant_id, idempotency_key, endpoint, request_hash, result.model_dump(mode="json"))
        await session.commit()
        return result

    @staticmethod
    def _gleif_fact(tenant_id: UUID, organisation_id: UUID, actor_id: UUID, fact: RegistryFact, lei: str) -> OrganisationFact:
        return OrganisationFact(
            id=uuid4(),
            tenant_id=tenant_id,
            organisation_id=organisation_id,
            kind=fact.kind,
            value=fact.value,
            source="GLEIF",
            source_ref=lei,
            source_url=fact.source_url,
            checked_on=_today(),
            status="VERIFIED",
            recorded_by=actor_id,
        )

    # ---- evidence ------------------------------------------------------------------------------------------------

    async def evidence_documents(self, session: AsyncSession, tenant_id: UUID) -> EvidenceDocumentListResponse:
        await set_tenant_context(session, tenant_id)
        rows = await self._repository.list_document_versions(session, tenant_id)
        return EvidenceDocumentListResponse(
            items=[
                EvidenceDocumentItem(
                    id=version.id,
                    document_name=version.document_name,
                    version_number=version.version_number,
                    sha256=version.sha256,
                    tender_id=version.tender_id,
                    tender_title=title,
                    is_current=version.is_current,
                    recorded_at=version.recorded_at,
                )
                for version, title in rows
            ]
        )

    # ---- bid outcomes --------------------------------------------------------------------------------------------

    async def bid_outcomes(self, session: AsyncSession, tenant_id: UUID) -> BidOutcomesResponse:
        await set_tenant_context(session, tenant_id)
        own = await self._repository.own_organisation(session, tenant_id)
        own_names = await self._own_names(session, tenant_id, own) if own is not None else []
        rows = await self._repository.awarded_tenders(session, tenant_id)
        names = await self._repository.user_names(
            session, tenant_id, [outcome.confirmed_by for _, _, outcome in rows if outcome and outcome.confirmed_by]
        )
        items = [
            self._outcome_item(tender, award, outcome, own_names if own else None, names)
            for tender, award, outcome in rows
        ]
        confirmed = [
            ConfirmedOutcome(
                buyer=tender.buyer_name,
                cpv_division=tender.sector_code[:2],
                country=tender.buyer_country,
                outcome=outcome.outcome,
            )
            for tender, _, outcome in rows
            if outcome is not None
        ]
        return BidOutcomesResponse(
            items=items,
            own_company=own is not None,
            win_rates={
                dimension: [
                    WinRateItem(key=row.key, wins=row.wins, confirmed=row.confirmed, rate=row.rate, enough=row.rate is not None)
                    for row in win_rates(confirmed, dimension)
                ]
                for dimension in ("buyer", "cpv_division", "country")
            },
        )

    async def confirm_bid_outcome(
        self,
        session: AsyncSession,
        tenant_id: UUID,
        actor_id: UUID,
        tender_id: UUID,
        idempotency_key: str,
        payload: ConfirmOutcomeRequest,
    ) -> BidOutcomeItem:
        endpoint = f"POST:/api/v1/organisations/bid-outcomes/{tender_id}"
        body = payload.model_dump(mode="json")
        request_hash = self._idempotency.compute_request_hash(body)
        await set_tenant_context(session, tenant_id)
        await self._authorize(session, tenant_id, actor_id)
        cached = await self._cached(session, tenant_id, idempotency_key, endpoint, request_hash)
        if cached is not None:
            return BidOutcomeItem.model_validate(cached)

        tender = await self._repository.get_tender(session, tenant_id, tender_id)
        if tender is None:
            raise HTTPException(status_code=404, detail={"code": "TENDER_NOT_FOUND"})
        award = await self._repository.award_for_tender(session, tenant_id, tender_id)
        if award is None:
            raise HTTPException(status_code=409, detail={"code": "NO_AWARD_RECORD"})
        own = await self._repository.own_organisation(session, tenant_id)
        own_names = await self._own_names(session, tenant_id, own) if own is not None else None
        suggestion = suggest_outcome(award.winner_name, own_names) if own_names is not None else None

        now = datetime.now(UTC)
        outcome = await self._repository.get_outcome(session, tenant_id, tender_id)
        previous = outcome.outcome if outcome is not None else None
        suggested = suggestion is not None and suggestion.outcome == payload.outcome
        if outcome is None:
            outcome = await self._repository.add_outcome(
                session,
                BidOutcome(
                    id=uuid4(),
                    tenant_id=tenant_id,
                    tender_id=tender_id,
                    outcome=payload.outcome,
                    award_record_id=award.id,
                    suggested=suggested,
                    confirmed_by=actor_id,
                    confirmed_at=now,
                ),
            )
        else:
            outcome.outcome = payload.outcome
            outcome.award_record_id = award.id
            outcome.suggested = suggested
            outcome.confirmed_by = actor_id
            outcome.confirmed_at = now
        await self._record(
            session, tenant_id, actor_id, "BID_OUTCOME_CONFIRMED", tender_id,
            {
                "outcome": payload.outcome,
                "previous_outcome": previous,
                "suggested": suggested,
                "award_record_id": str(award.id),
            },
            tender_id=tender_id,
        )
        names = await self._repository.user_names(session, tenant_id, [actor_id])
        result = self._outcome_item(tender, award, outcome, own_names, names)
        await self._save_response(session, tenant_id, idempotency_key, endpoint, request_hash, result.model_dump(mode="json"))
        await session.commit()
        return result

    # ---- helpers -------------------------------------------------------------------------------------------------

    async def _require(self, session: AsyncSession, tenant_id: UUID, organisation_id: UUID) -> Organisation:
        organisation = await self._repository.get_organisation(session, tenant_id, organisation_id)
        if organisation is None:
            raise HTTPException(status_code=404, detail={"code": "ORGANISATION_NOT_FOUND"})
        return organisation

    async def _own_names(self, session: AsyncSession, tenant_id: UUID, own: Organisation) -> list[str]:
        """Our names for matching: the display name and the legal names GLEIF or a second user has verified."""
        names = [own.display_name] if own.display_name else []
        for fact in await self._repository.list_facts(session, tenant_id, own.id):
            if fact.kind == "LEGAL_NAME" and fact.status == "VERIFIED":
                names.append(fact.value)
        return names

    def _outcome_item(
        self,
        tender: Tender,
        award: MarketAwardRecord,
        outcome: BidOutcome | None,
        own_names: list[str] | None,
        names: dict[UUID, str],
    ) -> BidOutcomeItem:
        suggestion = suggest_outcome(award.winner_name, own_names) if own_names else None
        return BidOutcomeItem(
            tender_id=tender.id,
            title=tender.title,
            buyer_name=tender.buyer_name,
            buyer_country=tender.buyer_country,
            cpv_code=tender.sector_code,
            award_record_id=award.id,
            winner_name=award.winner_name,
            awarded_on=award.awarded_on,
            suggestion=BidOutcomeSuggestion(
                outcome=suggestion.outcome, match_kind=suggestion.match_kind, matched_name=suggestion.matched_name
            )
            if suggestion
            else None,
            confirmed=BidOutcomeConfirmed(
                outcome=outcome.outcome,
                suggested=outcome.suggested,
                confirmed_by_name=names.get(outcome.confirmed_by) if outcome.confirmed_by else None,
                confirmed_at=outcome.confirmed_at,
            )
            if outcome is not None
            else None,
        )

    async def _dossier(self, session: AsyncSession, tenant_id: UUID, organisation: Organisation) -> OrganisationDossier:
        linked = (await self._repository.linked_rows(session, tenant_id, [organisation])).get(organisation.id)
        facts = await self._repository.list_facts(session, tenant_id, organisation.id)
        user_ids = [f.recorded_by for f in facts] + [f.confirmed_by for f in facts if f.confirmed_by]
        names = await self._repository.user_names(session, tenant_id, user_ids)
        version_ids = [UUID(f.source_ref) for f in facts if f.source == "UPLOAD" and f.source_ref]
        documents = await self._repository.documents_by_ids(session, tenant_id, version_ids)
        fact_items = [
            FactItem(
                id=f.id,
                kind=f.kind,
                value=f.value,
                source=f.source,
                source_ref=f.source_ref,
                source_url=f.source_url,
                checked_on=f.checked_on,
                status=f.status,
                recorded_by_name=names.get(f.recorded_by),
                recorded_at=f.recorded_at,
                confirmed_by_name=names.get(f.confirmed_by) if f.confirmed_by else None,
                confirmed_at=f.confirmed_at,
                document=_document_ref(*documents[UUID(f.source_ref)])
                if f.source == "UPLOAD" and f.source_ref and UUID(f.source_ref) in documents
                else None,
            )
            for f in facts
        ]
        verified_names = [f.value for f in facts if f.kind == "LEGAL_NAME" and f.status == "VERIFIED"]
        names_for_match = [n for n in [organisation.display_name, linked.name if linked else None, *verified_names] if n]
        derived = await self._derived(session, tenant_id, organisation, linked, names_for_match)
        return OrganisationDossier(
            id=organisation.id,
            kind=organisation.kind,
            name=_name(organisation, linked),
            country=linked.country if linked else organisation.country,
            lei=organisation.lei,
            linked=linked is not None,
            facts=fact_items,
            derived=derived,
        )

    async def _derived(
        self,
        session: AsyncSession,
        tenant_id: UUID,
        organisation: Organisation,
        linked: LinkedRow | None,
        names: list[str],
    ) -> list[DerivedFactItem]:
        """Facts CYRKIL works out on each read: awards, certificates, sanctions, and our own confirmed outcomes."""
        today = _today()
        derived: list[DerivedFactItem] = []
        if names:
            for award in await self._repository.real_awards(session, tenant_id):
                if organisation.kind == "BUYER":
                    hit = best_name_match(names, award.buyer_name)
                    kind, value = "BUYER_AWARD", award.winner_name
                else:
                    hit = best_name_match(names, award.winner_name) if award.winner_name else None
                    kind, value = "PAST_AWARD", award.title
                if hit is None:
                    continue
                derived.append(
                    DerivedFactItem(
                        kind=kind,
                        value=value,
                        source_ref=str(award.id),
                        checked_on=award.awarded_on,
                        status="VERIFIED" if hit[1].kind == "EXACT" else "NEEDS_REVIEW",
                        match=hit[1].kind,
                        details=_award_details(award, hit[0]),
                    )
                )

        if organisation.kind == "OWN":
            for tender, award, outcome in await self._repository.awarded_tenders(session, tenant_id):
                if outcome is None:
                    continue
                derived.append(
                    DerivedFactItem(
                        kind="BID_OUTCOME",
                        value=outcome.outcome,
                        source_ref=str(tender.id),
                        checked_on=outcome.confirmed_at.date() if outcome.confirmed_at else None,
                        status="VERIFIED",
                        match=None,
                        details={"title": tender.title, "buyer": tender.buyer_name, "award_ref": award.notice_ref},
                    )
                )

        supplier_id = organisation.supplier_id
        if supplier_id is not None:
            certs, docs = await self._repository.certificates(session, tenant_id, supplier_id)
            for cert in certs:
                derived.append(
                    DerivedFactItem(
                        kind="CERTIFICATE",
                        value=cert.cert_code,
                        source_ref=str(cert.id),
                        checked_on=None,
                        status="VERIFIED" if cert.verification_status == "VERIFIED" else "NEEDS_REVIEW",
                        match=None,
                        details={
                            "scope": cert.cert_scope,
                            "expires_on": cert.expires_at.isoformat(),
                            "expiry_state": expiry_state(cert.expires_at, today),
                        },
                    )
                )
            for doc in docs:
                derived.append(
                    DerivedFactItem(
                        kind="CERTIFICATE",
                        value=doc.doc_type,
                        source_ref=str(doc.id),
                        checked_on=doc.verified_at.date() if doc.verified_at else None,
                        status="VERIFIED" if doc.verified_at is not None else "NEEDS_REVIEW",
                        match=None,
                        details={
                            "issuer": doc.issuer,
                            "factory": doc.factory_scope,
                            "product": doc.product_scope,
                            "expires_on": doc.expires_on.isoformat(),
                            "expiry_state": expiry_state(doc.expires_on, today),
                        },
                    )
                )

        subject_type: SubjectType = "organisation"
        subject_id = organisation.id
        if organisation.supplier_id is not None:
            subject_type, subject_id = "supplier", organisation.supplier_id
        elif organisation.partner_id is not None:
            subject_type, subject_id = "partner", organisation.partner_id
        screening_row = await SanctionsRepository().latest(session, tenant_id, subject_type, subject_id)
        if screening_row is not None:
            screening = ScreeningRecord.model_validate(screening_row.result)
            derived.append(
                DerivedFactItem(
                    kind="SANCTIONS_STATUS",
                    value=screening.decision or screening.status,
                    source_ref=str(screening.id),
                    checked_on=screening.checked_at.date(),
                    status="VERIFIED" if screening.decision else "NEEDS_REVIEW",
                    match=None,
                    details={"source": "OFFICIAL_SANCTIONS_LISTS"},
                )
            )
        elif linked is not None and linked.sanctions_status is not None:
            derived.append(
                DerivedFactItem(
                    kind="SANCTIONS_STATUS",
                    value=linked.sanctions_status,
                    source_ref=str(organisation.supplier_id or organisation.partner_id or ""),
                    checked_on=linked.sanctions_checked_at.date() if linked.sanctions_checked_at else None,
                    status="VERIFIED" if linked.sanctions_status == "CLEAR" else "NEEDS_REVIEW",
                    match=None,
                    details={"source": linked.sanctions_source},
                )
            )
        return derived

    async def _authorize(self, session: AsyncSession, tenant_id: UUID, actor_id: UUID) -> None:
        # Checked before a replay: cached responses are not keyed by actor.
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
        event_type: str,
        entity_id: UUID,
        payload: dict[str, Any],
        tender_id: UUID | None = None,
    ) -> None:
        """Outbox event and hash-chained audit entry in the caller's transaction."""
        entity_type = "tender" if tender_id is not None else "organisation"
        session.add(
            OutboxEvent(
                id=uuid4(),
                tenant_id=tenant_id,
                tender_id=tender_id,
                event_type=event_type,
                payload_json={"entity_id": str(entity_id), **payload},
                status="PENDING",
            )
        )
        await self._audit.append_audit_event(
            session=session,
            tenant_id=tenant_id,
            tender_id=tender_id,
            actor_id=actor_id,
            action=event_type,
            entity_type=entity_type,
            entity_id=entity_id,
            payload=payload,
        )


def _award_details(award: MarketAwardRecord, matched_name: str) -> dict[str, str | None]:
    amount = f"{award.awarded_value} {award.currency}" if award.awarded_value is not None else None
    return {
        "buyer": award.buyer_name,
        "winner": award.winner_name,
        "matched_name": matched_name,
        "amount": amount,
        "bidders": str(award.bidders_count) if award.bidders_count is not None else None,
        "tender_id": str(award.tender_id) if award.tender_id is not None else None,
    }
