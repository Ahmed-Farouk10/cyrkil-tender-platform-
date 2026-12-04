"""HTTP routes of the company dossier, GLEIF import, evidence facts and bid outcomes. No logic here: delegates to OrganisationService.

Static paths are declared before /{organisation_id}, so "evidence-documents" and "bid-outcomes" are never read as ids.
"""

from uuid import UUID

from fastapi import APIRouter, Depends, Header, Query
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.session import get_db_session
from app.modules.organisations.schemas import (
    AddFactRequest,
    BidOutcomeItem,
    BidOutcomesResponse,
    ConfirmOutcomeRequest,
    CreateOrganisationRequest,
    EvidenceDocumentListResponse,
    GleifImportRequest,
    GleifSearchResponse,
    OrganisationDossier,
    OrganisationListResponse,
)
from app.modules.organisations.service import OrganisationService

router = APIRouter(tags=["organisations"])
_service = OrganisationService()


@router.get("/api/v1/organisations", response_model=OrganisationListResponse)
async def list_organisations(
    x_tenant_id: UUID = Header(..., alias="X-Tenant-ID"),
    session: AsyncSession = Depends(get_db_session),
) -> OrganisationListResponse:
    """Our company, suppliers, partners, buyers and competitors in one file each."""
    return await _service.list_organisations(session, x_tenant_id)


@router.post("/api/v1/organisations", response_model=OrganisationDossier)
async def create_organisation(
    payload: CreateOrganisationRequest,
    x_tenant_id: UUID = Header(..., alias="X-Tenant-ID"),
    x_actor_id: UUID = Header(..., alias="X-Actor-ID"),
    idempotency_key: str = Header(..., min_length=1, alias="Idempotency-Key"),
    session: AsyncSession = Depends(get_db_session),
) -> OrganisationDossier:
    """Create an organisation. A supplier, partner or buyer links to the row it already has."""
    return await _service.create_organisation(session, x_tenant_id, x_actor_id, idempotency_key, payload)


@router.get("/api/v1/organisations/evidence-documents", response_model=EvidenceDocumentListResponse)
async def list_evidence_documents(
    x_tenant_id: UUID = Header(..., alias="X-Tenant-ID"),
    session: AsyncSession = Depends(get_db_session),
) -> EvidenceDocumentListResponse:
    """Recorded tender document versions a company fact can cite as evidence."""
    return await _service.evidence_documents(session, x_tenant_id)


@router.get("/api/v1/organisations/bid-outcomes", response_model=BidOutcomesResponse)
async def list_bid_outcomes(
    x_tenant_id: UUID = Header(..., alias="X-Tenant-ID"),
    session: AsyncSession = Depends(get_db_session),
) -> BidOutcomesResponse:
    """Awarded tenders with the suggested and confirmed outcome, and win rates per buyer, CPV division and country."""
    return await _service.bid_outcomes(session, x_tenant_id)


@router.post("/api/v1/organisations/bid-outcomes/{tender_id}", response_model=BidOutcomeItem)
async def confirm_bid_outcome(
    tender_id: UUID,
    payload: ConfirmOutcomeRequest,
    x_tenant_id: UUID = Header(..., alias="X-Tenant-ID"),
    x_actor_id: UUID = Header(..., alias="X-Actor-ID"),
    idempotency_key: str = Header(..., min_length=1, alias="Idempotency-Key"),
    session: AsyncSession = Depends(get_db_session),
) -> BidOutcomeItem:
    """A person confirms or changes whether we won, lost or no award was made on this tender."""
    return await _service.confirm_bid_outcome(session, x_tenant_id, x_actor_id, tender_id, idempotency_key, payload)


@router.get("/api/v1/organisations/gleif/search", response_model=GleifSearchResponse)
async def search_gleif(
    q: str = Query(..., min_length=3, max_length=120),
) -> GleifSearchResponse:
    """Legal names and LEIs that GLEIF matches. Reads only; nothing is stored until a person imports one."""
    return await _service.gleif_search(q.strip())


@router.post("/api/v1/organisations/gleif/import", response_model=OrganisationDossier)
async def import_gleif(
    payload: GleifImportRequest,
    x_tenant_id: UUID = Header(..., alias="X-Tenant-ID"),
    x_actor_id: UUID = Header(..., alias="X-Actor-ID"),
    idempotency_key: str = Header(..., min_length=1, alias="Idempotency-Key"),
    session: AsyncSession = Depends(get_db_session),
) -> OrganisationDossier:
    """Store GLEIF's record of a company as VERIFIED facts with the record's address as source."""
    return await _service.import_gleif(session, x_tenant_id, x_actor_id, idempotency_key, payload)


@router.get("/api/v1/organisations/{organisation_id}", response_model=OrganisationDossier)
async def get_organisation_dossier(
    organisation_id: UUID,
    x_tenant_id: UUID = Header(..., alias="X-Tenant-ID"),
    session: AsyncSession = Depends(get_db_session),
) -> OrganisationDossier:
    """The dossier: stored facts with their provenance, then CYRKIL's own derived facts."""
    return await _service.dossier(session, x_tenant_id, organisation_id)


@router.post("/api/v1/organisations/{organisation_id}/facts", response_model=OrganisationDossier)
async def add_organisation_fact(
    organisation_id: UUID,
    payload: AddFactRequest,
    x_tenant_id: UUID = Header(..., alias="X-Tenant-ID"),
    x_actor_id: UUID = Header(..., alias="X-Actor-ID"),
    idempotency_key: str = Header(..., min_length=1, alias="Idempotency-Key"),
    session: AsyncSession = Depends(get_db_session),
) -> OrganisationDossier:
    """A person's entry, or a link to a recorded document version. It needs a second person to confirm it."""
    return await _service.add_fact(session, x_tenant_id, x_actor_id, organisation_id, idempotency_key, payload)


@router.post(
    "/api/v1/organisations/{organisation_id}/facts/{fact_id}/confirm",
    response_model=OrganisationDossier,
)
async def confirm_organisation_fact(
    organisation_id: UUID,
    fact_id: UUID,
    x_tenant_id: UUID = Header(..., alias="X-Tenant-ID"),
    x_actor_id: UUID = Header(..., alias="X-Actor-ID"),
    idempotency_key: str = Header(..., min_length=1, alias="Idempotency-Key"),
    session: AsyncSession = Depends(get_db_session),
) -> OrganisationDossier:
    """A second person confirms a fact. The person who recorded it cannot."""
    return await _service.confirm_fact(session, x_tenant_id, x_actor_id, organisation_id, fact_id, idempotency_key)
