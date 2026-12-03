"""Idempotent Phase A Trial Seed Script for CYRKIL Tenders."""

from datetime import UTC, date, datetime
from decimal import Decimal
import hashlib
import json
from uuid import UUID

from sqlalchemy import create_engine, select
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.orm import Session

from app.config import settings
from app.db.urls import psycopg_url
from app.db.models import (
    ApprovalRecord,
    AuditLog,
    BidSection,
    BoqItem,
    Buyer,
    HsTariffCatalog,
    LandedCostQuote,
    LocalPartner,
    OutboxEvent,
    PartnerEvaluation,
    Supplier,
    SupplierCertificate,
    SupplierEvaluation,
    Tender,
    TenderClause,
    TenderDocument,
    TenderVersion,
    Tenant,
    User,
)
from app.db.rls import set_tenant_context_sync

# Deterministic UUIDs for idempotency
TENANT_CYRKIL_ID = UUID("11111111-1111-4111-8111-111111111101")
TENANT_RIVAL_ID = UUID("22222222-2222-4222-8222-222222222202")

USER_CLAIRE_ID = UUID("11111111-1111-4111-8111-000000000001")
USER_KARIM_ID = UUID("11111111-1111-4111-8111-000000000002")
USER_JEANLUC_ID = UUID("11111111-1111-4111-8111-000000000003")

TENDER_SEED_ID = UUID("33333333-3333-4333-8333-333333333301")
BUYER_LYON_ID = UUID("33333333-3333-4333-8333-333333333201")
TENDER_V1_ID = UUID("33333333-3333-4333-8333-333333333401")
TENDER_RIVAL_ID = UUID("44444444-4444-4444-8444-444444444401")
BUYER_MARSEILLE_ID = UUID("44444444-4444-4444-8444-444444444201")
TENDER_RIVAL_V1_ID = UUID("44444444-4444-4444-8444-444444444501")

DOC_V1_ID = UUID("55555555-5555-4555-8555-555555555501")
CLAUSE_V1_SCOPE_ID = UUID("66666666-6666-4666-8666-666666666601")
CLAUSE_V1_CERT_ID = UUID("66666666-6666-4666-8666-666666666602")
BOQ_PUMP_ID = UUID("77777777-7777-4777-8777-777777777701")

SUPPLIER_HYDROFORGE_ID = UUID("88888888-8888-4888-8888-888888888801")
SUPPLIER_AQUACORE_ID = UUID("88888888-8888-4888-8888-888888888802")
EVAL_HYDROFORGE_V1_ID = UUID("88888888-8888-4888-8888-888888889001")
EVAL_AQUACORE_V1_ID = UUID("88888888-8888-4888-8888-888888889002")

PARTNER_ATLAS_ID = UUID("99999999-9999-4999-8999-999999999901")
PARTNER_EUROGRID_ID = UUID("99999999-9999-4999-8999-999999999902")
PARTNER_DELTA_ID = UUID("99999999-9999-4999-8999-999999999903")

SECTION_TECH_ID = UUID("aaaa1111-1111-4111-8111-111111111101")
SECTION_SUPPLIER_ID = UUID("aaaa1111-1111-4111-8111-111111111102")
SECTION_FIN_ID = UUID("aaaa1111-1111-4111-8111-111111111103")
SECTION_ADMIN_ID = UUID("aaaa1111-1111-4111-8111-111111111104")


def compute_audit_hash(
    prev_hash: str,
    tenant_id: UUID,
    actor_id: UUID,
    action: str,
    entity_type: str,
    entity_id: UUID,
    payload: dict,
    created_at_iso: str,
) -> str:
    canonical_payload = json.dumps(payload, sort_keys=True, separators=(",", ":"))
    raw = "|".join(
        [
            prev_hash,
            str(tenant_id),
            str(actor_id),
            action,
            entity_type,
            str(entity_id),
            canonical_payload,
            created_at_iso,
        ]
    )
    return hashlib.sha256(raw.encode("utf-8")).hexdigest()


def _upsert_ignore(session: Session, model: type, values: dict) -> None:
    stmt = pg_insert(model).values(**values).on_conflict_do_nothing()
    session.execute(stmt)


def seed_all() -> None:
    """Seed CYRKIL Demo Bidder SAS + Acme Rival SARL idempotently under cyrkil_app + RLS."""
    admin_engine = create_engine(psycopg_url(settings.database_admin_url))
    app_engine = create_engine(psycopg_url(settings.database_app_sync_url))

    # 1. Global reference catalog (HS 8413.70) via admin role
    with Session(admin_engine) as admin_session:
        _upsert_ignore(
            admin_session,
            HsTariffCatalog,
            {
                "id": UUID("00000000-0000-4000-8000-000000841370"),
                "hs_code": "8413.70",
                "description": "Other centrifugal pumps (including municipal submersible / dry-pit sewage pumping units)",
                "default_cpv": "42122220-8",
            },
        )
        admin_session.commit()

    # 2. Tenant 1: CYRKIL Demo Bidder SAS (using non-superuser cyrkil_app + SET LOCAL)
    with Session(app_engine) as session:
        set_tenant_context_sync(session, TENANT_CYRKIL_ID)

        _upsert_ignore(
            session,
            Tenant,
            {
                "id": TENANT_CYRKIL_ID,
                "name": "CYRKIL Demo Bidder SAS",
                "default_timezone": "Europe/Paris",
                "home_country": "FR",
            },
        )

        for uid, username, name, email, role in [
            (USER_CLAIRE_ID, "ahmed", "Ahmed Mansour", "ahmed@cyrkil-demo.eu", "TECHNICAL_BID_LEAD"),
            (USER_KARIM_ID, "karim", "Karim Benali", "karim@cyrkil-demo.eu", "COMMERCIAL_LEAD"),
            (USER_JEANLUC_ID, "admin", "Admin Signatory", "admin@cyrkil-demo.eu", "AUTHORIZED_SIGNATORY"),
        ]:
            _upsert_ignore(
                session,
                User,
                {
                    "id": uid,
                    "tenant_id": TENANT_CYRKIL_ID,
                    "username": username,
                    "full_name": name,
                    "email": email,
                    "role": role,
                },
            )

        _upsert_ignore(
            session,
            Buyer,
            {
                "id": BUYER_LYON_ID,
                "tenant_id": TENANT_CYRKIL_ID,
                "canonical_buyer_id": "FR-SIRET-20004697700019",
                "legal_name": "Régie des Eaux Métropolitaine (Lyon, France)",
                "vat_or_siret": "20004697700019",
                "country_code": "FR",
            },
        )

        _upsert_ignore(
            session,
            Tender,
            {
                "id": TENDER_SEED_ID,
                "tenant_id": TENANT_CYRKIL_ID,
                "buyer_id": BUYER_LYON_ID,
                "external_ref": "TED-2026-418920",
                "source_portal": "TED_EU",
                "title": "Supply of 45 Municipal Submersible / Dry-Pit Sewage Pumping Units, 75 kW separately testable motor assemblies (Lot 1)",
                "buyer_name": "Régie des Eaux Métropolitaine (Lyon, France)",
                "buyer_country": "FR",
                "sector_code": "42122220-8",
                "current_version_id": TENDER_V1_ID,
                "status": "IN_REVIEW",
                "is_simulated_seed": True,
                "seed_badge": "SIMULATED TRIAL SEED",
                "version": 1,
            },
        )

        _upsert_ignore(
            session,
            TenderVersion,
            {
                "id": TENDER_V1_ID,
                "tenant_id": TENANT_CYRKIL_ID,
                "tender_id": TENDER_SEED_ID,
                "version_number": 1,
                "change_type": "INITIAL_NOTICE",
                "closing_at_utc": datetime(2026, 12, 18, 11, 0, 0, tzinfo=UTC),
                "buyer_timezone": "Europe/Paris",
                "closing_time_published": True,
                "timezone_published": True,
                "enquiry_deadline_utc": datetime(2026, 12, 8, 16, 0, 0, tzinfo=UTC),
                "bid_validity_days": 120,
                "deadline_status": "ACTIVE",
                "official_source_url": "https://ted.europa.eu/en/notice/-/detail/418920-2026",
            },
        )

        doc_hash = hashlib.sha256(b"TED-2026-418920_v1_Tender_Specifications.pdf").hexdigest()
        _upsert_ignore(
            session,
            TenderDocument,
            {
                "id": DOC_V1_ID,
                "tenant_id": TENANT_CYRKIL_ID,
                "tender_version_id": TENDER_V1_ID,
                "filename": "TED-2026-418920_v1_Tender_Specifications.pdf",
                "doc_kind": "SPECIFICATION",
                "sha256_hash": doc_hash,
                "is_restricted": False,
                "storage_uri": "mcp://ted-2026-418920/v1/spec.pdf",
            },
        )

        _upsert_ignore(
            session,
            TenderClause,
            {
                "id": CLAUSE_V1_SCOPE_ID,
                "tenant_id": TENANT_CYRKIL_ID,
                "tender_version_id": TENDER_V1_ID,
                "clause_ref": "1.1",
                "page_number": 1,
                "category": "TECHNICAL",
                "requirement_text": "Supply 45 Municipal Submersible / Dry-Pit Sewage Pumping Units, 75 kW separately testable motor assemblies (Lot 1).",
                "verbatim_quote": "45 Municipal Submersible / Dry-Pit Sewage Pumping Units, 75 kW separately testable motor assemblies (Lot 1, CPV 42122220-8, HS 8413.70).",
                "verification_status": "VERIFIED",
                "ai_disclosure": "AI SYSTEM — NOT A HUMAN",
            },
        )
        _upsert_ignore(
            session,
            TenderClause,
            {
                "id": CLAUSE_V1_CERT_ID,
                "tenant_id": TENANT_CYRKIL_ID,
                "tender_version_id": TENDER_V1_ID,
                "clause_ref": "2.4",
                "page_number": 2,
                "category": "CERTIFICATION",
                "requirement_text": "Factories must hold valid ISO 9001:2015 and CE Machinery Directive 2006/42/EC certificates; 120-day bid validity.",
                "verbatim_quote": "Bidders and supplying factories must hold valid ISO 9001:2015 and CE Machinery Directive 2006/42/EC certificates. Bid validity shall be 120 calendar days from closing.",
                "verification_status": "VERIFIED",
                "ai_disclosure": "AI SYSTEM — NOT A HUMAN",
            },
        )

        _upsert_ignore(
            session,
            BoqItem,
            {
                "id": BOQ_PUMP_ID,
                "tenant_id": TENANT_CYRKIL_ID,
                "tender_version_id": TENDER_V1_ID,
                "item_code": "LOT1-ITEM-01",
                "description": "Municipal Submersible / Dry-Pit Sewage Pumping Units, 75 kW separately testable motor assemblies",
                "quantity": Decimal("45.0000"),
                "unit_of_measure": "UNIT",
                "hs_code": "8413.70",
                "cpv_code": "42122220-8",
                "unspsc_code": "40151510",
                "naics_code": "333914",
                "required_certs_json": ["ISO 9001:2015", "CE Machinery Directive 2006/42/EC"],
                "match_status": "VERIFIED",
            },
        )

        # Suppliers
        _upsert_ignore(
            session,
            Supplier,
            {
                "id": SUPPLIER_HYDROFORGE_ID,
                "tenant_id": TENANT_CYRKIL_ID,
                "legal_name": "HydroForge Manufacturing GmbH",
                "supplier_role": "FACTORY",
                "origin_country": "DE",
                "lei_or_reg_number": "529900HYDROFORGE0001",
                "sanctions_screening_status": "CLEAR",
                "sanctions_checked_at": datetime(2026, 12, 1, 9, 0, 0, tzinfo=UTC),
                "sanctions_source": "EU_CONSOLIDATED;UN_1267;OFAC_SDN;WB_DEBARRED",
            },
        )
        _upsert_ignore(
            session,
            Supplier,
            {
                "id": SUPPLIER_AQUACORE_ID,
                "tenant_id": TENANT_CYRKIL_ID,
                "legal_name": "AquaCore Pumps S.p.A.",
                "supplier_role": "FACTORY",
                "origin_country": "IT",
                "lei_or_reg_number": "815600AQUACORE000002",
                "sanctions_screening_status": "CLEAR",
                "sanctions_checked_at": datetime(2026, 12, 1, 9, 0, 0, tzinfo=UTC),
                "sanctions_source": "EU_CONSOLIDATED;UN_1267;OFAC_SDN;WB_DEBARRED",
            },
        )

        for cid, sid, code, scope, exp in [
            (UUID("88888888-8888-4888-8888-888888880101"), SUPPLIER_HYDROFORGE_ID, "ISO 9001:2015", "Pump Manufacturing", date(2028, 6, 30)),
            (UUID("88888888-8888-4888-8888-888888880102"), SUPPLIER_HYDROFORGE_ID, "CE Machinery Directive 2006/42/EC", "75 kW Sewage Pumps", date(2028, 6, 30)),
            (UUID("88888888-8888-4888-8888-888888880103"), SUPPLIER_HYDROFORGE_ID, "IEC 60034-30-1 IE3", "75 kW IE3 Motor Only", date(2027, 12, 31)),
            (UUID("88888888-8888-4888-8888-888888880201"), SUPPLIER_AQUACORE_ID, "ISO 9001:2015", "Pump Manufacturing", date(2028, 9, 30)),
            (UUID("88888888-8888-4888-8888-888888880202"), SUPPLIER_AQUACORE_ID, "CE Machinery Directive 2006/42/EC", "75 kW Sewage Pumps", date(2028, 9, 30)),
            (UUID("88888888-8888-4888-8888-888888880203"), SUPPLIER_AQUACORE_ID, "IEC 60034-30-1 IE4", "75 kW Separately Testable IE4 Motor", date(2028, 6, 30)),
        ]:
            _upsert_ignore(
                session,
                SupplierCertificate,
                {
                    "id": cid,
                    "tenant_id": TENANT_CYRKIL_ID,
                    "supplier_id": sid,
                    "cert_code": code,
                    "cert_scope": scope,
                    "issued_at": date(2025, 1, 15),
                    "expires_at": exp,
                    "verification_status": "VERIFIED",
                },
            )

        _upsert_ignore(
            session,
            SupplierEvaluation,
            {
                "id": EVAL_HYDROFORGE_V1_ID,
                "tenant_id": TENANT_CYRKIL_ID,
                "boq_item_id": BOQ_PUMP_ID,
                "supplier_id": SUPPLIER_HYDROFORGE_ID,
                "tender_version_id": TENDER_V1_ID,
                "compliance_status": "COMPLIANT",
                "gap_reasons_json": [],
                "version": 1,
            },
        )
        _upsert_ignore(
            session,
            SupplierEvaluation,
            {
                "id": EVAL_AQUACORE_V1_ID,
                "tenant_id": TENANT_CYRKIL_ID,
                "boq_item_id": BOQ_PUMP_ID,
                "supplier_id": SUPPLIER_AQUACORE_ID,
                "tender_version_id": TENDER_V1_ID,
                "compliance_status": "COMPLIANT",
                "gap_reasons_json": [],
                "version": 1,
            },
        )

        # Landed Cost Quotes (exact Decimal math)
        _upsert_ignore(
            session,
            LandedCostQuote,
            {
                "id": UUID("88888888-8888-4888-8888-888888889101"),
                "tenant_id": TENANT_CYRKIL_ID,
                "supplier_evaluation_id": EVAL_HYDROFORGE_V1_ID,
                "incoterm": "EXW",
                "currency": "EUR",
                "pricing_basis": "INITIAL_ESTIMATE",
                "goods_value": Decimal("540000.0000"),
                "freight_cost": Decimal("18500.0000"),
                "insurance_cost": Decimal("2700.0000"),
                "customs_duty": Decimal("0.0000"),
                "handling_inland_cost": Decimal("6800.0000"),
                "bank_guarantee_fee": Decimal("4500.0000"),
                "total_landed_cost": Decimal("572500.0000"),
                "transit_days": 6,
                "duty_exempt": False,
                "version": 1,
            },
        )
        _upsert_ignore(
            session,
            LandedCostQuote,
            {
                "id": UUID("88888888-8888-4888-8888-888888889102"),
                "tenant_id": TENANT_CYRKIL_ID,
                "supplier_evaluation_id": EVAL_AQUACORE_V1_ID,
                "incoterm": "DAP",
                "currency": "EUR",
                "pricing_basis": "CONFIRMED_QUOTE",
                "goods_value": Decimal("585000.0000"),
                "freight_cost": Decimal("14000.0000"),
                "insurance_cost": Decimal("2900.0000"),
                "customs_duty": Decimal("0.0000"),
                "handling_inland_cost": Decimal("4200.0000"),
                "bank_guarantee_fee": Decimal("4800.0000"),
                "total_landed_cost": Decimal("610900.0000"),
                "transit_days": 5,
                "duty_exempt": False,
                "version": 1,
            },
        )

        # 3 Local Partner Candidates
        _upsert_ignore(
            session,
            LocalPartner,
            {
                "id": PARTNER_ATLAS_ID,
                "tenant_id": TENANT_CYRKIL_ID,
                "legal_name": "Atlas Hydro-Maintenance SAS",
                "country": "FR",
                "lei_or_reg_number": "FR-RCS-LYON-812345678",
                "active_registration": True,
                "sanctions_screening_status": "CLEAR",
                "sanctions_checked_at": datetime(2026, 12, 1, 9, 0, 0, tzinfo=UTC),
                "sanctions_source": "EU_CONSOLIDATED;UN_1267;OFAC_SDN;WB_DEBARRED",
                "has_required_license": True,
                "tax_clearance_expires_at": date(2027, 12, 31),
            },
        )
        _upsert_ignore(
            session,
            LocalPartner,
            {
                "id": PARTNER_EUROGRID_ID,
                "tenant_id": TENANT_CYRKIL_ID,
                "legal_name": "EuroGrid Field Services SARL",
                "country": "FR",
                "lei_or_reg_number": "FR-RCS-PARIS-923456789",
                "active_registration": True,
                "sanctions_screening_status": "CLEAR",
                "sanctions_checked_at": datetime(2026, 12, 1, 9, 0, 0, tzinfo=UTC),
                "sanctions_source": "EU_CONSOLIDATED;UN_1267;OFAC_SDN;WB_DEBARRED",
                "has_required_license": True,
                "tax_clearance_expires_at": date(2027, 9, 30),
            },
        )
        _upsert_ignore(
            session,
            LocalPartner,
            {
                "id": PARTNER_DELTA_ID,
                "tenant_id": TENANT_CYRKIL_ID,
                "legal_name": "Delta Industrial Trading Ltd",
                "country": "GB",
                "lei_or_reg_number": "GB-CH-09876543",
                "active_registration": True,
                "sanctions_screening_status": "NEEDS_REVIEW",
                "sanctions_checked_at": None,
                "sanctions_source": None,
                "has_required_license": False,
                "tax_clearance_expires_at": date(2026, 10, 15),
            },
        )

        for peid, pid, elig, score, covers, gaps in [
            (
                UUID("99999999-9999-4999-8999-999999990101"),
                PARTNER_ATLAS_ID,
                True,
                Decimal("88.5000"),
                ["On-site pump installation", "Lyon 24/7 hydraulic maintenance"],
                [],
            ),
            (
                UUID("99999999-9999-4999-8999-999999990102"),
                PARTNER_EUROGRID_ID,
                True,
                Decimal("76.2500"),
                ["Electrical switchgear commissioning"],
                ["Limited submersible pump overhaul capacity"],
            ),
            (
                UUID("99999999-9999-4999-8999-999999990103"),
                PARTNER_DELTA_ID,
                False,
                None,
                [],
                ["Missing required local installation license", "Tax clearance expired", "Sanctions screening NEEDS_REVIEW"],
            ),
        ]:
            _upsert_ignore(
                session,
                PartnerEvaluation,
                {
                    "id": peid,
                    "tenant_id": TENANT_CYRKIL_ID,
                    "tender_id": TENDER_SEED_ID,
                    "partner_id": pid,
                    "tender_version_id": TENDER_V1_ID,
                    "eligible": elig,
                    "weighted_score": score,
                    "covers_json": covers,
                    "missing_gaps_json": gaps,
                },
            )

        # Bid Sections (v1 Technical & Supplier pre-approved by Claire Moreau for Addendum v2 testing)
        for sec_id, key, status, app_ver, rev_id, missing in [
            (SECTION_TECH_ID, "TECHNICAL_OFFER", "APPROVED", TENDER_V1_ID, USER_CLAIRE_ID, []),
            (SECTION_SUPPLIER_ID, "SUPPLIER_SELECTION", "APPROVED", TENDER_V1_ID, USER_CLAIRE_ID, []),
            (SECTION_FIN_ID, "FINANCIAL_OFFER", "IN_REVIEW", None, USER_KARIM_ID, ["Confirmed freight quote for EXW option"]),
            (SECTION_ADMIN_ID, "ADMINISTRATIVE_FILE", "DRAFT", None, USER_JEANLUC_ID, ["Signed Bid Bond (2%)", "Notarized Power of Attorney"]),
        ]:
            _upsert_ignore(
                session,
                BidSection,
                {
                    "id": sec_id,
                    "tenant_id": TENANT_CYRKIL_ID,
                    "tender_id": TENDER_SEED_ID,
                    "section_key": key,
                    "status": status,
                    "approved_tender_version_id": app_ver,
                    "assigned_reviewer_id": rev_id,
                    "missing_items_json": missing,
                    "version": 1,
                },
            )

        _upsert_ignore(
            session,
            ApprovalRecord,
            {
                "id": UUID("bbbb1111-1111-4111-8111-111111111101"),
                "tenant_id": TENANT_CYRKIL_ID,
                "bid_section_id": SECTION_TECH_ID,
                "tender_version_id": TENDER_V1_ID,
                "reviewer_id": USER_CLAIRE_ID,
                "decision": "APPROVED",
                "rationale": "v1 technical specifications verified against ISO 9001:2015 and CE Machinery Directive.",
            },
        )

        # Hash-chained initial audit_log entry (only insert if none exist for this tender)
        existing_audit = session.execute(
            select(AuditLog.id).where(AuditLog.tender_id == TENDER_SEED_ID).limit(1)
        ).first()
        if not existing_audit:
            ts_iso = "2026-11-10T09:05:00+00:00"
            payload = {"external_ref": "TED-2026-418920", "version": 1, "seed_badge": "SIMULATED TRIAL SEED"}
            rec_hash = compute_audit_hash(
                "GENESIS",
                TENANT_CYRKIL_ID,
                USER_CLAIRE_ID,
                "TENDER_INGESTED",
                "TENDER",
                TENDER_SEED_ID,
                payload,
                ts_iso,
            )
            session.add(
                AuditLog(
                    id=UUID("cccc1111-1111-4111-8111-111111111101"),
                    tenant_id=TENANT_CYRKIL_ID,
                    tender_id=TENDER_SEED_ID,
                    actor_id=USER_CLAIRE_ID,
                    action="TENDER_INGESTED",
                    entity_type="TENDER",
                    entity_id=TENDER_SEED_ID,
                    payload_json=payload,
                    prev_hash="GENESIS",
                    record_hash=rec_hash,
                    created_at=datetime.fromisoformat(ts_iso),
                )
            )

        _upsert_ignore(
            session,
            OutboxEvent,
            {
                "id": UUID("dddd1111-1111-4111-8111-111111111101"),
                "tenant_id": TENANT_CYRKIL_ID,
                "tender_id": TENDER_SEED_ID,
                "event_type": "DEADLINE_REMINDER_V1",
                "payload_json": {"version_number": 1, "closing_at_utc": "2026-12-18T11:00:00Z"},
                "status": "PENDING",
                "scheduled_for_utc": datetime(2026, 12, 11, 11, 0, 0, tzinfo=UTC),
            },
        )

        session.commit()

    # 3. Tenant 2: Acme Rival SARL (RLS isolation verification)
    with Session(app_engine) as session:
        set_tenant_context_sync(session, TENANT_RIVAL_ID)

        _upsert_ignore(
            session,
            Tenant,
            {
                "id": TENANT_RIVAL_ID,
                "name": "Acme Rival SARL",
                "default_timezone": "Europe/Paris",
                "home_country": "FR",
            },
        )
        _upsert_ignore(
            session,
            Buyer,
            {
                "id": BUYER_MARSEILLE_ID,
                "tenant_id": TENANT_RIVAL_ID,
                "canonical_buyer_id": "FR-SIRET-21130055300016",
                "legal_name": "Ville de Marseille",
                "vat_or_siret": "21130055300016",
                "country_code": "FR",
            },
        )
        _upsert_ignore(
            session,
            Tender,
            {
                "id": TENDER_RIVAL_ID,
                "tenant_id": TENANT_RIVAL_ID,
                "buyer_id": BUYER_MARSEILLE_ID,
                "external_ref": "BOAMP-2026-999001",
                "source_portal": "BOAMP_FR",
                "title": "Confidential Rival Tender — Must Never Leak to CYRKIL Demo Bidder SAS",
                "buyer_name": "Ville de Marseille",
                "buyer_country": "FR",
                "sector_code": "45232150-8",
                "current_version_id": TENDER_RIVAL_V1_ID,
                "status": "DRAFT",
                "is_simulated_seed": True,
                "seed_badge": "RLS_ISOLATION_FIXTURE",
                "version": 1,
            },
        )
        _upsert_ignore(
            session,
            TenderVersion,
            {
                "id": TENDER_RIVAL_V1_ID,
                "tenant_id": TENANT_RIVAL_ID,
                "tender_id": TENDER_RIVAL_ID,
                "version_number": 1,
                "change_type": "INITIAL_NOTICE",
                "closing_at_utc": None,
                "buyer_timezone": None,
                "closing_time_published": False,
                "timezone_published": False,
                "bid_validity_days": 90,
                "deadline_status": "ACTIVE",
                "official_source_url": "https://www.boamp.fr/avis/detail/26-999001",
            },
        )
        session.commit()


if __name__ == "__main__":
    seed_all()
    print("Seed completed successfully.")
