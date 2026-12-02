"""Session 3 End-to-End Integration Tests (Scenarios S1-S6) against live cyrkil-postgres."""

import hashlib
from uuid import uuid4

from fastapi.testclient import TestClient
import pytest
from sqlalchemy import create_engine, text

from app.config import settings
from app.core.ai_client import AiWorkerClient
from app.core.resilience import CircuitBreaker, CircuitOpenError
from app.main import app
from app.seed.trial_seed import (
    CLAUSE_V1_CERT_ID,
    SECTION_ADMIN_ID,
    SECTION_FIN_ID,
    SECTION_SUPPLIER_ID,
    SECTION_TECH_ID,
    TENANT_CYRKIL_ID,
    TENDER_SEED_ID,
    TENDER_V1_ID,
    USER_CLAIRE_ID,
    USER_JEANLUC_ID,
    USER_KARIM_ID,
    seed_all,
)


def _reset_trial_tender_to_v1_baseline() -> None:
    """Reset TED-2026-418920 to clean v1 seeded baseline for repeatable E2E runs."""
    admin_engine = create_engine(settings.database_admin_url)
    with admin_engine.begin() as conn:
        tid = str(TENDER_SEED_ID)
        v1 = str(TENDER_V1_ID)
        tenant = str(TENANT_CYRKIL_ID)

        # Delete any post-v1 records created by prior test runs
        conn.execute(text("DELETE FROM approval_records WHERE bid_section_id IN (SELECT id FROM bid_sections WHERE tender_id = :tid)"), {"tid": tid})
        conn.execute(text("DELETE FROM bid_enquiries WHERE tender_id = :tid"), {"tid": tid})
        conn.execute(text("DELETE FROM landed_cost_quotes WHERE supplier_evaluation_id IN (SELECT id FROM supplier_evaluations WHERE tender_version_id != :v1 AND tenant_id = :t)"), {"v1": v1, "t": tenant})
        conn.execute(text("DELETE FROM supplier_evaluations WHERE tender_version_id != :v1 AND tenant_id = :t"), {"v1": v1, "t": tenant})
        conn.execute(text("DELETE FROM boq_items WHERE tender_version_id != :v1 AND tenant_id = :t"), {"v1": v1, "t": tenant})
        conn.execute(text("DELETE FROM tender_clauses WHERE tender_version_id != :v1 AND tenant_id = :t"), {"v1": v1, "t": tenant})
        conn.execute(text("DELETE FROM tender_documents WHERE tender_version_id != :v1 AND tenant_id = :t"), {"v1": v1, "t": tenant})
        conn.execute(text("DELETE FROM outbox_events WHERE tender_id = :tid"), {"tid": tid})
        conn.execute(text("DELETE FROM idempotency_keys WHERE tenant_id = :t"), {"t": tenant})

        # Point tender back to v1 and delete v2+ versions
        conn.execute(
            text("UPDATE tenders SET current_version_id = :v1, status = 'IN_REVIEW', version = 1 WHERE id = :tid"),
            {"v1": v1, "tid": tid},
        )
        conn.execute(text("DELETE FROM tender_versions WHERE tender_id = :tid AND version_number > 1"), {"tid": tid})

        # Reset bid_sections to v1 baseline
        conn.execute(text("DELETE FROM bid_sections WHERE tender_id = :tid"), {"tid": tid})
        # Reset audit_log for this tender using session_replication_role = replica only in test reset
        conn.execute(text("ALTER TABLE audit_log DISABLE TRIGGER trg_audit_log_immutable"))
        conn.execute(text("DELETE FROM audit_log WHERE tender_id = :tid"), {"tid": tid})
        conn.execute(text("ALTER TABLE audit_log ENABLE TRIGGER trg_audit_log_immutable"))

    seed_all()


@pytest.fixture(scope="module", autouse=True)
def clean_trial_baseline() -> None:
    _reset_trial_tender_to_v1_baseline()
    yield
    _reset_trial_tender_to_v1_baseline()


def _headers(actor_id=USER_CLAIRE_ID, idempotency_key: str | None = None) -> dict[str, str]:
    h = {
        "X-Tenant-ID": str(TENANT_CYRKIL_ID),
        "X-Actor-ID": str(actor_id),
    }
    if idempotency_key:
        h["Idempotency-Key"] = idempotency_key
    return h


def test_session3_full_s1_to_s6_and_lane2_endpoints() -> None:
    with TestClient(app) as client:
        # Lane 2 pre-addendum checks: suppliers/compare, partners/score, costing, bid-readiness, enquiries
        cmp_v1 = client.get(
            f"/api/v1/tenders/{TENDER_SEED_ID}/suppliers/compare",
            headers=_headers(),
        )
        assert cmp_v1.status_code == 200, cmp_v1.text
        v1_suppliers = {s["legal_name"]: s for s in cmp_v1.json()["items"]}
        assert v1_suppliers["HydroForge Manufacturing GmbH"]["compliance_status"] == "COMPLIANT"
        assert v1_suppliers["HydroForge Manufacturing GmbH"]["supplier_role"] == "FACTORY"
        assert v1_suppliers["HydroForge Manufacturing GmbH"]["landed_cost_quotes"][0]["pricing_basis"] == "INITIAL_ESTIMATE"
        assert v1_suppliers["AquaCore Pumps S.p.A."]["compliance_status"] == "COMPLIANT"
        assert v1_suppliers["AquaCore Pumps S.p.A."]["landed_cost_quotes"][0]["pricing_basis"] == "CONFIRMED_QUOTE"

        partners = client.post(
            f"/api/v1/tenders/{TENDER_SEED_ID}/partners/score",
            headers=_headers(),
            json={},
        )
        assert partners.status_code == 200, partners.text
        p_items = {p["legal_name"]: p for p in partners.json()["items"]}
        assert p_items["Atlas Hydro-Maintenance SAS"]["eligible"] is True
        assert p_items["Atlas Hydro-Maintenance SAS"]["weighted_score"] == "88.5000"
        assert p_items["Delta Industrial Trading Ltd"]["eligible"] is False
        assert p_items["Delta Industrial Trading Ltd"]["weighted_score"] is None

        cost_resp = client.post(
            f"/api/v1/tenders/{TENDER_SEED_ID}/landed-cost/calculate",
            headers=_headers(),
            json={
                "incoterm": "EXW",
                "currency": "EUR",
                "pricing_basis": "INITIAL_ESTIMATE",
                "goods_value": "540000.0000",
                "export_freight": "18500.0000",
                "marine_insurance": "2700.0000",
                "customs_duty_rate": "0.0000",
                "port_handling": "3200.0000",
                "inland_transport": "3600.0000",
                "bank_guarantee_fee": "4500.0000",
                "duty_exempt": False,
                "transit_days": 6,
            },
        )
        assert cost_resp.status_code == 200, cost_resp.text
        assert cost_resp.json()["breakdown"]["total_landed_cost"] == "572500.0000"

        readiness_v1 = client.get(
            f"/api/v1/tenders/{TENDER_SEED_ID}/bid-readiness",
            headers=_headers(),
        )
        assert readiness_v1.status_code == 200, readiness_v1.text
        assert readiness_v1.json()["seed_badge"] == "SIMULATED TRIAL SEED"

        enq = client.post(
            f"/api/v1/tenders/{TENDER_SEED_ID}/enquiries",
            headers=_headers(USER_CLAIRE_ID, f"enq-{uuid4()}"),
            json={
                "clause_id": str(CLAUSE_V1_CERT_ID),
                "draft_question": "Please confirm whether IEC 60034-30-1 IE4 test certificates may be submitted for modular motor assemblies.",
            },
        )
        assert enq.status_code == 201, enq.text
        assert enq.json()["requires_human_approval"] is True
        assert enq.json()["auto_submitted"] is False

        # S1: Full approval of v1 bid sections (FINANCIAL_OFFER & ADMINISTRATIVE_FILE -> APPROVED)
        fin_rev = client.post(
            f"/api/v1/tenders/{TENDER_SEED_ID}/bid-sections/{SECTION_FIN_ID}/transition",
            headers=_headers(USER_KARIM_ID, f"s1-fin-{uuid4()}"),
            json={
                "target_status": "APPROVED",
                "expected_version": 1,
                "rationale": "Confirmed v1 pricing and bank guarantee fee.",
                "clear_missing_items": True,
            },
        )
        assert fin_rev.status_code == 200, fin_rev.text
        assert fin_rev.json()["status"] == "APPROVED"

        adm_rev = client.post(
            f"/api/v1/tenders/{TENDER_SEED_ID}/bid-sections/{SECTION_ADMIN_ID}/transition",
            headers=_headers(USER_JEANLUC_ID, f"s1-adm1-{uuid4()}"),
            json={
                "target_status": "IN_REVIEW",
                "expected_version": 1,
                "rationale": "Submitting administrative file for review.",
            },
        )
        assert adm_rev.status_code == 200, adm_rev.text

        adm_app = client.post(
            f"/api/v1/tenders/{TENDER_SEED_ID}/bid-sections/{SECTION_ADMIN_ID}/transition",
            headers=_headers(USER_JEANLUC_ID, f"s1-adm2-{uuid4()}"),
            json={
                "target_status": "APPROVED",
                "expected_version": 2,
                "rationale": "Signed bid bond and PoA verified for v1.",
                "clear_missing_items": True,
            },
        )
        assert adm_app.status_code == 200, adm_app.text
        assert adm_app.json()["tender_status"] == "APPROVED"

        # S2: Ingest Addendum v2 (TED-2026-418920-COR1)
        cor_sha = hashlib.sha256(b"TED-2026-418920_v2_Corrigendum_COR1.pdf").hexdigest()
        addendum_resp = client.post(
            f"/api/v1/tenders/{TENDER_SEED_ID}/addenda/ingest",
            headers=_headers(USER_CLAIRE_ID, f"add-v2-{uuid4()}"),
            json={
                "version_number": 2,
                "addendum_ref": "TED-2026-418920-COR1",
                "eforms_tags": ["BG-9", "BT-718", "BT-13716", "BT-141"],
                "required_certs": [
                    "ISO 9001:2015",
                    "CE Machinery Directive 2006/42/EC",
                    "IEC 60034-30-1 IE4",
                ],
                "closing_at_utc": "2027-01-01T11:00:00Z",
                "buyer_timezone": "Europe/Paris",
                "closing_time_published": True,
                "timezone_published": True,
                "enquiry_deadline_utc": "2026-12-22T16:00:00Z",
                "bid_validity_days": 120,
                "official_source_url": "https://ted.europa.eu/en/notice/-/detail/418920-2026-COR1",
                "changes_summary": [
                    "Added mandatory IEC 60034-30-1 IE4 Super-Premium Efficiency Motor Certificate.",
                    "Extended closing deadline by +14 days.",
                ],
                "clause_updates": [
                    {
                        "clause_ref": "2.4",
                        "page_number": 1,
                        "category": "CERTIFICATION",
                        "requirement_text": "Factories must hold valid ISO 9001:2015, CE Machinery Directive 2006/42/EC, and IEC 60034-30-1 IE4 certificates.",
                        "verbatim_quote": "Clause 2.4 is amended to require IEC 60034-30-1 IE4 Super-Premium Efficiency Motor Certification.",
                    }
                ],
                "document_filename": "TED-2026-418920_v2_Corrigendum_COR1.pdf",
                "document_sha256": cor_sha,
            },
        )
        assert addendum_resp.status_code == 200, addendum_resp.text
        add_data = addendum_resp.json()
        assert add_data["version_number"] == 2
        assert add_data["tender_status"] == "NEEDS_REAPPROVAL"
        assert add_data["cancelled_reminders"] >= 1
        assert "TECHNICAL_OFFER" in add_data["needs_reapproval_sections"]
        assert "SUPPLIER_SELECTION" in add_data["needs_reapproval_sections"]

        re_eval = {s["legal_name"]: s for s in add_data["re_evaluated_suppliers"]}
        assert re_eval["HydroForge Manufacturing GmbH"]["to_status"] == "NON_COMPLIANT"
        assert re_eval["AquaCore Pumps S.p.A."]["to_status"] == "COMPLIANT"

        # Verify diff endpoint + alerts cancellation
        diff_resp = client.get(
            f"/api/v1/tenders/{TENDER_SEED_ID}/diff?from_version=1&to_version=2",
            headers=_headers(),
        )
        assert diff_resp.status_code == 200, diff_resp.text
        alerts_resp = client.get(
            f"/api/v1/tenders/{TENDER_SEED_ID}/alerts",
            headers=_headers(),
        )
        assert alerts_resp.status_code == 200
        statuses = {a["event_type"]: a["status"] for a in alerts_resp.json()["alerts"]}
        assert statuses.get("DEADLINE_REMINDER_V1") == "CANCELLED"
        assert statuses.get("DEADLINE_REMINDER_V2") == "PENDING"

        # S3: Hard Export Gate returns 409 Conflict (STALE_VERSION_APPROVAL_BLOCKED)
        blocked_export = client.post(
            f"/api/v1/tenders/{TENDER_SEED_ID}/bids/export",
            headers=_headers(USER_JEANLUC_ID, f"exp-blk-{uuid4()}"),
            json={"draft_preview": False},
        )
        assert blocked_export.status_code == 409, blocked_export.text
        detail = blocked_export.json()["detail"]
        assert detail["code"] == "STALE_VERSION_APPROVAL_BLOCKED"
        assert len(detail["blocking_sections"]) >= 2

        # Non-submittable draft preview succeeds with watermark
        preview = client.post(
            f"/api/v1/tenders/{TENDER_SEED_ID}/bids/export",
            headers=_headers(USER_JEANLUC_ID, f"exp-prev-{uuid4()}"),
            json={"draft_preview": True},
        )
        assert preview.status_code == 200
        assert preview.json()["submittable"] is False
        assert preview.json()["watermark"] == "NON-SUBMITTABLE DRAFT PREVIEW"

        # S4: Stale expected_version fails with OPTIMISTIC_LOCK_CONFLICT (409)
        stale_tx = client.post(
            f"/api/v1/tenders/{TENDER_SEED_ID}/bid-sections/{SECTION_TECH_ID}/transition",
            headers=_headers(USER_CLAIRE_ID, f"stale-{uuid4()}"),
            json={
                "target_status": "APPROVED",
                "expected_version": 1,  # current version is 2 after addendum cascade
                "rationale": "Attempt stale-version approval.",
            },
        )
        assert stale_tx.status_code == 409, stale_tx.text
        assert stale_tx.json()["detail"]["code"] == "OPTIMISTIC_LOCK_CONFLICT"

        # S5: Re-approve all NEEDS_REAPPROVAL sections on v2 -> export unlocks (200 OK) + audit chain valid
        sections_resp = client.get(
            f"/api/v1/tenders/{TENDER_SEED_ID}/bid-sections",
            headers=_headers(),
        )
        assert sections_resp.status_code == 200
        for sec in sections_resp.json()["sections"]:
            if sec["status"] != "APPROVED" or sec["approved_tender_version_id"] is None:
                reapp = client.post(
                    f"/api/v1/tenders/{TENDER_SEED_ID}/bid-sections/{sec['id']}/transition",
                    headers=_headers(USER_CLAIRE_ID, f"reapp-{sec['section_key']}-{uuid4()}"),
                    json={
                        "target_status": "APPROVED",
                        "expected_version": sec["version"],
                        "rationale": "Re-approved on Addendum v2 with compliant supplier AquaCore Pumps S.p.A. (IEC 60034-30-1 IE4).",
                        "clear_missing_items": True,
                    },
                )
                assert reapp.status_code == 200, reapp.text

        unlocked_export = client.post(
            f"/api/v1/tenders/{TENDER_SEED_ID}/bids/export",
            headers=_headers(USER_JEANLUC_ID, f"exp-ok-{uuid4()}"),
            json={"draft_preview": False},
        )
        assert unlocked_export.status_code == 200, unlocked_export.text
        assert unlocked_export.json()["submittable"] is True
        assert unlocked_export.json()["tender_version_number"] == 2

        audit_verify = client.get(
            f"/api/v1/tenders/{TENDER_SEED_ID}/audit-log/verify",
            headers=_headers(),
        )
        assert audit_verify.status_code == 200, audit_verify.text
        assert audit_verify.json()["valid"] is True
        assert audit_verify.json()["event_count"] >= 5


@pytest.mark.asyncio
async def test_s6_ai_worker_client_circuit_breaker_trips() -> None:
    """Verify AiWorkerClient trips its CircuitBreaker after repeated failures without touching Gemini."""
    cb = CircuitBreaker(failure_threshold=2, recovery_seconds=60.0)
    client = AiWorkerClient(base_url="http://127.0.0.1:59999", circuit_breaker=cb)

    for _ in range(2):
        with pytest.raises(Exception):
            await client.extract_clauses({"document_version_id": str(uuid4()), "source_pages": {1: "test"}})

    with pytest.raises(CircuitOpenError):
        await client.extract_clauses({"document_version_id": str(uuid4()), "source_pages": {1: "test"}})
