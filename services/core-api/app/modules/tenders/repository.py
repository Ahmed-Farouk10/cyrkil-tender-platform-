"""Data access repository for tender full-text and multi-field search under tenant RLS."""

from dataclasses import dataclass
from datetime import UTC, datetime
import hashlib
import json
from typing import Any
from uuid import UUID, uuid4

from sqlalchemy import ColumnElement, and_, exists, func, or_, select, update
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.db.models import (
    BidSection,
    BoqItem,
    Buyer,
    MarketAwardRecord,
    OutboxEvent,
    Tender,
    TenderClause,
    TenderDocument,
    TenderVersion,
)
from app.db.rls import set_tenant_context
from app.modules.audit.service import AuditService
from app.modules.deadlines.service import reminder_events
from app.modules.items.schemas import DeliveryPlace, OfficialItem, official_item_row, placeholder_item_row
from app.modules.tenders.sectors import cpv_prefixes_for_sector, sector_title_regex

_ALL_TENDERS_SENTINELS = {"all", "**", "tenders"}
_DEFAULT_BID_SECTIONS = (
    "TECHNICAL_OFFER",
    "SUPPLIER_SELECTION",
    "FINANCIAL_OFFER",
    "ADMINISTRATIVE_FILE",
)


def normalize_buyer_name(name: str) -> str:
    """Buyer identity within a country: trimmed, whitespace-collapsed, case-insensitive."""
    return " ".join(name.split()).casefold()


# Stand-in names livePortals.ts uses when a portal publishes no buyer; they identify nobody.
PLACEHOLDER_BUYER_NAMES = frozenset(
    normalize_buyer_name(n)
    for n in (
        "EU Public Contracting Authority",
        "Acheteur Public (France)",
        "World Bank Project Authority",
        "U.S. Federal Agency",
    )
)


def _notice_record_sha256(record: dict[str, Any]) -> str:
    """SHA-256 of the canonical JSON of an imported notice: changes whenever any recorded field changes."""
    canonical = json.dumps(record, sort_keys=True, separators=(",", ":"), default=str)
    return hashlib.sha256(canonical.encode("utf-8")).hexdigest()


@dataclass(frozen=True)
class TenderFilters:
    """Optional narrowing of a tender list or search; unset fields filter nothing."""

    sector: str | None = None
    countries: tuple[str, ...] = ()
    buyer: str | None = None
    open_only: bool = False


_FULL_CPV = r"^\d{8}"


def cpv_condition(column: ColumnElement[str], sector: str) -> ColumnElement[bool]:
    return and_(column.op("~")(_FULL_CPV), or_(*(column.like(f"{p}%") for p in cpv_prefixes_for_sector(sector))))


def filter_conditions(filters: TenderFilters) -> list[ColumnElement[bool]]:
    """SQL conditions on `Tender`; BoQ lines and deadlines are read from the active version."""
    conditions: list[ColumnElement[bool]] = []
    if filters.sector:
        boq_cpv = exists().where(
            BoqItem.tender_version_id == Tender.current_version_id,
            cpv_condition(BoqItem.cpv_code, filters.sector),
        )
        # Notices without a CPV code (BOAMP, World Bank, SAM.gov) are matched on the sector's words.
        no_cpv_words = and_(
            Tender.sector_code.op("!~")(_FULL_CPV),
            Tender.title.op("~*")(sector_title_regex(filters.sector)),
        )
        conditions.append(or_(cpv_condition(Tender.sector_code, filters.sector), boq_cpv, no_cpv_words))
    if filters.countries:
        conditions.append(Tender.buyer_country.in_(filters.countries))
    if filters.buyer:
        name = func.lower(func.regexp_replace(Tender.buyer_name, r"\s+", " ", "g"))
        conditions.append(name.contains(" ".join(filters.buyer.split()).lower(), autoescape=True))
    if filters.open_only:
        conditions.append(Tender.notice_status == "OPEN")
        conditions.append(
            exists().where(TenderVersion.id == Tender.current_version_id, TenderVersion.closing_at_utc > func.now())
        )
    return conditions


class TenderRepository:
    """Repository for querying tenders, versions, and clauses."""

    async def find_or_create_buyer(
        self, session: AsyncSession, tenant_id: UUID, legal_name: str, country_code: str, external_ref: str
    ) -> Buyer:
        """One buyer per normalized name and country; call under the tenant's RLS context."""
        key = normalize_buyer_name(legal_name)
        if key in PLACEHOLDER_BUYER_NAMES:
            # An unnamed buyer is never merged with another tender's unnamed buyer.
            key = f"{key}|{external_ref}"
        # shortcut: compares in Python; add a normalized column once a tenant has thousands of buyers per country.
        stmt = (
            select(Buyer)
            .where(Buyer.tenant_id == tenant_id, Buyer.country_code == country_code)
            .order_by(Buyer.vat_or_siret.is_(None), Buyer.canonical_buyer_id)
        )
        for buyer in (await session.execute(stmt)).scalars():
            if "|" not in key and normalize_buyer_name(buyer.legal_name) == key:
                return buyer
        canonical_id = f"{country_code}-NAME-{hashlib.sha256(key.encode('utf-8')).hexdigest()[:32]}"
        # The unique canonical id makes concurrent imports of a new buyer converge on one row.
        await session.execute(
            pg_insert(Buyer)
            .values(
                id=uuid4(),
                tenant_id=tenant_id,
                canonical_buyer_id=canonical_id,
                legal_name=legal_name,
                country_code=country_code,
            )
            .on_conflict_do_nothing(index_elements=[Buyer.tenant_id, Buyer.canonical_buyer_id])
        )
        created = select(Buyer).where(Buyer.tenant_id == tenant_id, Buyer.canonical_buyer_id == canonical_id)
        return (await session.execute(created)).scalar_one()

    async def search_tenders(
        self,
        session: AsyncSession,
        tenant_id: UUID,
        query: str,
        limit: int = 20,
        filters: TenderFilters = TenderFilters(),
    ) -> list[dict[str, Any]]:
        """Search tenders, clauses, and BOQ items via FTS + multi-field ILIKE under RLS."""
        await set_tenant_context(session, tenant_id)

        clean = query.strip()
        tokens = [tok for tok in clean.split() if tok][:6]
        is_all = clean.lower() in _ALL_TENDERS_SENTINELS

        stmt = (
            select(Tender)
            .join(TenderVersion, TenderVersion.tender_id == Tender.id)
            .outerjoin(TenderClause, TenderClause.tender_version_id == TenderVersion.id)
            .outerjoin(BoqItem, BoqItem.tender_version_id == TenderVersion.id)
            .where(Tender.tenant_id == tenant_id)
        )
        conditions = filter_conditions(filters)
        if conditions:
            # `exists` correlates on the outer tender, not on the joined versions and BoQ lines.
            stmt = stmt.where(Tender.id.in_(select(Tender.id).where(Tender.tenant_id == tenant_id, *conditions)))

        if not is_all:
            ts_query = func.plainto_tsquery("simple", clean)
            title_tsv = func.to_tsvector("simple", Tender.title)
            clause_tsv = getattr(
                TenderClause,
                "search_tsv",
                func.to_tsvector("simple", TenderClause.requirement_text),
            )
            fts_match = or_(
                title_tsv.op("@@")(ts_query),
                clause_tsv.op("@@")(ts_query),
            )

            token_conditions = []
            for tok in tokens:
                pattern = f"%{tok}%"
                token_conditions.append(
                    or_(
                        Tender.title.ilike(pattern),
                        Tender.external_ref.ilike(pattern),
                        Tender.source_portal.ilike(pattern),
                        Tender.buyer_name.ilike(pattern),
                        Tender.buyer_country.ilike(pattern),
                        Tender.sector_code.ilike(pattern),
                        TenderClause.clause_ref.ilike(pattern),
                        TenderClause.category.ilike(pattern),
                        TenderClause.requirement_text.ilike(pattern),
                        TenderClause.verbatim_quote.ilike(pattern),
                        BoqItem.description.ilike(pattern),
                        BoqItem.hs_code.ilike(pattern),
                        BoqItem.cpv_code.ilike(pattern),
                        BoqItem.item_code.ilike(pattern),
                    )
                )

            token_ilike_match = and_(*token_conditions) if token_conditions else fts_match
            stmt = stmt.where(or_(fts_match, token_ilike_match))

        stmt = stmt.distinct().limit(limit)

        if hasattr(Tender, "versions"):
            versions_opt = selectinload(getattr(Tender, "versions"))
            if hasattr(TenderVersion, "clauses"):
                versions_opt = versions_opt.selectinload(getattr(TenderVersion, "clauses"))
            stmt = stmt.options(versions_opt)

        tenders = (await session.execute(stmt)).scalars().all()
        lower_tokens = [tok.lower() for tok in tokens]
        results: list[dict[str, Any]] = []
        for tender in tenders:
            versions = sorted(
                getattr(tender, "versions", []),
                key=lambda v: getattr(v, "version_number", 0),
                reverse=True,
            )
            seen_clause_ids: set[UUID] = set()
            matched_clauses: list[dict[str, Any]] = []
            other_clauses: list[dict[str, Any]] = []
            for ver in versions:
                for clause in getattr(ver, "clauses", []):
                    if clause.id in seen_clause_ids:
                        continue
                    seen_clause_ids.add(clause.id)
                    clause_dict = {
                        "id": clause.id,
                        "clause_ref": clause.clause_ref,
                        "page_number": clause.page_number,
                        "category": clause.category,
                        "requirement_text": clause.requirement_text,
                        "verification_status": clause.verification_status,
                    }
                    haystack = (
                        f"{clause.clause_ref} {clause.category} {clause.requirement_text} "
                        f"{getattr(clause, 'verbatim_quote', '')}"
                    ).lower()
                    if not is_all and any(tok in haystack for tok in lower_tokens):
                        matched_clauses.append(clause_dict)
                    else:
                        other_clauses.append(clause_dict)

            results.append(
                {
                    "id": tender.id,
                    "external_ref": tender.external_ref,
                    "source_portal": tender.source_portal,
                    "title": tender.title,
                    "buyer_name": tender.buyer_name,
                    "buyer_country": tender.buyer_country,
                    "sector_code": tender.sector_code,
                    "status": tender.status,
                    "is_simulated_seed": tender.is_simulated_seed,
                    "seed_badge": tender.seed_badge,
                    "matching_clauses": matched_clauses + other_clauses,
                }
            )
        return results

    async def list_tenders(
        self,
        session: AsyncSession,
        tenant_id: UUID,
        limit: int = 50,
        tender_id: UUID | None = None,
        archived: bool = False,
        filters: TenderFilters = TenderFilters(),
    ) -> list[tuple[Tender, datetime | None, bool, str | None, str | None, MarketAwardRecord | None]]:
        """Listed (or only the `archived`) tenders of the tenant, live imports first; or only `tender_id`.

        Each row: tender, active-version deadline fields and source URL, linked award record.
        """
        await set_tenant_context(session, tenant_id)
        stmt = (
            select(
                Tender,
                TenderVersion.closing_at_utc,
                TenderVersion.closing_time_published,
                TenderVersion.buyer_timezone,
                TenderVersion.official_source_url,
                MarketAwardRecord,
            )
            .outerjoin(TenderVersion, Tender.current_version_id == TenderVersion.id)
            .outerjoin(MarketAwardRecord, MarketAwardRecord.tender_id == Tender.id)
            .where(Tender.tenant_id == tenant_id)
            .where(Tender.id.in_(select(Tender.id).where(Tender.tenant_id == tenant_id, *filter_conditions(filters))))
            .order_by(Tender.is_simulated_seed.asc(), Tender.updated_at.desc())
            .limit(limit)
        )
        if tender_id is not None:
            stmt = stmt.where(Tender.id == tender_id)
        else:
            stmt = stmt.where(Tender.archived_at.is_not(None) if archived else Tender.archived_at.is_(None))
        rows = (await session.execute(stmt)).all()
        return [
            (tender, closing_at_utc, bool(time_published), buyer_timezone, source_url, award)
            for tender, closing_at_utc, time_published, buyer_timezone, source_url, award in rows
        ]

    async def lock_tender(self, session: AsyncSession, tenant_id: UUID, tender_id: UUID) -> Tender | None:
        """Lock the tender row, so concurrent archive/restore calls cannot both record the change."""
        await set_tenant_context(session, tenant_id)
        stmt = select(Tender).where(Tender.tenant_id == tenant_id, Tender.id == tender_id).with_for_update()
        return (await session.execute(stmt)).scalar_one_or_none()

    async def set_archived(
        self, session: AsyncSession, tender_id: UUID, archived_at: datetime | None, archived_by: UUID | None
    ) -> None:
        """Set or clear the archive mark without moving updated_at, which orders the workspace list."""
        await session.execute(
            update(Tender)
            .where(Tender.id == tender_id)
            .values(archived_at=archived_at, archived_by=archived_by, updated_at=Tender.updated_at)
            .execution_options(synchronize_session=False)
        )

    async def get_tender(self, session: AsyncSession, tenant_id: UUID, tender_id: UUID) -> Tender | None:
        await set_tenant_context(session, tenant_id)
        stmt = select(Tender).where(Tender.tenant_id == tenant_id, Tender.id == tender_id)
        return (await session.execute(stmt)).scalar_one_or_none()

    async def get_current_version(self, session: AsyncSession, tender: Tender) -> TenderVersion | None:
        if tender.current_version_id is None:
            return None
        return await session.get(TenderVersion, tender.current_version_id)

    async def list_pending_reminders(self, session: AsyncSession, tenant_id: UUID, tender_id: UUID) -> list[OutboxEvent]:
        stmt = (
            select(OutboxEvent)
            .where(
                OutboxEvent.tenant_id == tenant_id,
                OutboxEvent.tender_id == tender_id,
                OutboxEvent.status == "PENDING",
                OutboxEvent.event_type.like("DEADLINE_REMINDER%"),
            )
            .order_by(OutboxEvent.scheduled_for_utc)
        )
        return list((await session.execute(stmt)).scalars())

    async def get_delivery_place(self, session: AsyncSession, tender: Tender) -> list[dict[str, Any]] | None:
        """Delivery places of the active version; call under the tenant's RLS context."""
        stmt = select(TenderVersion.delivery_place).where(TenderVersion.id == tender.current_version_id)
        return (await session.execute(stmt)).scalar_one_or_none()

    async def get_award_notice_url(self, session: AsyncSession, tender_id: UUID) -> str | None:
        """Official URL of the newest observed award notice; call under the tenant's RLS context."""
        stmt = (
            select(OutboxEvent.payload_json["official_url"].astext)
            .where(
                OutboxEvent.tender_id == tender_id,
                OutboxEvent.event_type.in_(("TENDER_NOTICE_AWARDED", "TENDER_AWARD_UPDATED")),
            )
            .order_by(OutboxEvent.created_at.desc())
            .limit(1)
        )
        return (await session.execute(stmt)).scalar_one_or_none()

    async def import_live_tender(
        self,
        session: AsyncSession,
        tenant_id: UUID,
        actor_id: UUID,
        *,
        external_ref: str,
        source_portal: str,
        title: str,
        description: str,
        buyer_name: str,
        buyer_country: str,
        sector_code: str,
        hs_code: str | None,
        hs_verification_status: str,
        closing_at_utc: datetime | None,
        buyer_timezone: str | None,
        closing_time_published: bool,
        timezone_published: bool,
        official_source_url: str,
        clauses: list[dict[str, Any]],
        items: list[OfficialItem],
        delivery_place: list[DeliveryPlace],
    ) -> tuple[Tender, bool, int]:
        """Persist a live portal tender idempotently under tenant RLS."""
        await set_tenant_context(session, tenant_id)
        notice_sha256 = _notice_record_sha256(
            {
                "external_ref": external_ref,
                "source_portal": source_portal,
                "title": title,
                "description": description,
                "buyer_name": buyer_name,
                "buyer_country": buyer_country,
                "sector_code": sector_code,
                "hs_code": hs_code,
                "closing_at_utc": closing_at_utc.isoformat() if closing_at_utc else None,
                "buyer_timezone": buyer_timezone,
                "closing_time_published": closing_time_published,
                "timezone_published": timezone_published,
                "official_source_url": official_source_url,
                "clauses": clauses,
                "items": [item.model_dump(mode="json") for item in items],
                "delivery_place": [place.model_dump(mode="json") for place in delivery_place],
            }
        )

        existing_stmt = select(Tender).where(
            Tender.tenant_id == tenant_id,
            Tender.external_ref == external_ref,
        )
        existing = (await session.execute(existing_stmt)).scalar_one_or_none()
        if existing is not None:
            return existing, False, 0

        buyer = await self.find_or_create_buyer(
            session, tenant_id, buyer_name, buyer_country[:2].upper(), external_ref
        )

        tender_id = uuid4()
        version_id = uuid4()
        tender = Tender(
            id=tender_id,
            tenant_id=tenant_id,
            buyer_id=buyer.id,
            external_ref=external_ref,
            source_portal=source_portal,
            title=title,
            buyer_name=buyer_name,
            buyer_country=buyer_country[:2].upper(),
            sector_code=sector_code or "UNCLASSIFIED",
            current_version_id=version_id,
            status="DRAFT",
            is_simulated_seed=False,
            seed_badge=None,
            version=1,
            reminder_lead_days=[7, 1],
        )
        session.add(tender)
        await session.flush()

        version = TenderVersion(
            id=version_id,
            tenant_id=tenant_id,
            tender_id=tender_id,
            version_number=1,
            change_type="INITIAL_NOTICE",
            closing_at_utc=closing_at_utc,
            buyer_timezone=buyer_timezone,
            closing_time_published=closing_time_published,
            timezone_published=timezone_published,
            enquiry_deadline_utc=None,
            bid_validity_days=120,
            deadline_status="ACTIVE",
            official_source_url=official_source_url,
            delivery_place=[p.model_dump() for p in delivery_place] or None,
        )
        session.add(version)
        await session.flush()
        session.add_all(reminder_events(tender, version, tender.reminder_lead_days, datetime.now(UTC)))

        doc = TenderDocument(
            id=uuid4(),
            tenant_id=tenant_id,
            tender_version_id=version_id,
            filename=f"{external_ref}_official_notice.html",
            doc_kind="OFFICIAL_NOTICE",
            # Hash of the notice record as recorded, not of the buyer's original file, which is not stored.
            sha256_hash=notice_sha256,
            is_restricted=False,
            storage_uri=official_source_url,
        )
        session.add(doc)

        clause_rows = clauses or [
            {
                "clause_ref": "Clause 1.1",
                "page_number": 1,
                "category": "TECHNICAL",
                "requirement_text": (description or title)[:500],
                "verbatim_quote": (description or title)[:300],
                "verification_status": "NEEDS_REVIEW",
            }
        ]
        for cl in clause_rows:
            session.add(
                TenderClause(
                    id=uuid4(),
                    tenant_id=tenant_id,
                    tender_version_id=version_id,
                    clause_ref=str(cl.get("clause_ref") or "Clause 1.1")[:64],
                    page_number=max(1, int(cl.get("page_number") or 1)),
                    category=str(cl.get("category") or "COMPLIANCE")[:32],
                    requirement_text=str(cl.get("requirement_text") or title),
                    verbatim_quote=str(cl.get("verbatim_quote") or title),
                    verification_status=str(cl.get("verification_status") or "NEEDS_REVIEW"),
                    ai_disclosure="AI SYSTEM — NOT A HUMAN",
                )
            )

        # One row per published lot; a repeated code keeps its first row, as codes identify lots.
        for item in {i.item_code: i for i in reversed(items)}.values():
            session.add(official_item_row(tenant_id, version_id, item))
        if not items:
            # The title-level HS proposal belongs to the stand-in only; it describes no particular lot.
            session.add(
                placeholder_item_row(tenant_id, version_id, title, hs_code=hs_code, cpv_code=sector_code or None)
            )

        section_checklists = {
            "TECHNICAL_OFFER": ["Verify technical specs against official notice"],
            "SUPPLIER_SELECTION": ["Qualify at least one compliant supplier / factory"],
            "FINANCIAL_OFFER": ["Complete Incoterms 2020 landed cost & pricing"],
            "ADMINISTRATIVE_FILE": ["Verify eligibility, bid bond & buyer forms"],
        }
        for section_key in _DEFAULT_BID_SECTIONS:
            session.add(
                BidSection(
                    id=uuid4(),
                    tenant_id=tenant_id,
                    tender_id=tender_id,
                    section_key=section_key,
                    status="DRAFT",
                    approved_tender_version_id=None,
                    assigned_reviewer_id=None,
                    missing_items_json=section_checklists.get(
                        section_key, ["Review imported official notice requirements"]
                    ),
                )
            )

        session.add(
            OutboxEvent(
                id=uuid4(),
                tenant_id=tenant_id,
                tender_id=tender_id,
                event_type="TENDER_IMPORTED_LIVE",
                status="PENDING",
                payload_json={
                    "external_ref": external_ref,
                    "source_portal": source_portal,
                    "official_source_url": official_source_url,
                },
            )
        )

        await AuditService().append_audit_event(
            session=session,
            tenant_id=tenant_id,
            tender_id=tender_id,
            actor_id=actor_id,
            action="TENDER_IMPORTED_LIVE",
            entity_type="tender",
            entity_id=tender_id,
            payload={
                "external_ref": external_ref,
                "source_portal": source_portal,
                "clauses_imported": len(clause_rows),
                "items_imported": len(items),
            },
        )

        await session.commit()
        return tender, True, len(clause_rows)

    async def list_active_clauses(
        self,
        session: AsyncSession,
        tenant_id: UUID,
        tender_id: UUID,
    ) -> list[TenderClause] | None:
        """List clauses for the tender's active version under tenant RLS."""
        await set_tenant_context(session, tenant_id)

        tender_stmt = select(Tender).where(Tender.tenant_id == tenant_id, Tender.id == tender_id)
        tender = (await session.execute(tender_stmt)).scalar_one_or_none()
        if tender is None:
            return None
        if tender.current_version_id is None:
            return []

        clause_stmt = (
            select(TenderClause)
            .where(
                TenderClause.tenant_id == tenant_id,
                TenderClause.tender_version_id == tender.current_version_id,
            )
            .order_by(
                TenderClause.page_number.asc(),
                TenderClause.clause_ref.asc(),
                TenderClause.id.asc(),
            )
        )
        return list((await session.execute(clause_stmt)).scalars().all())
