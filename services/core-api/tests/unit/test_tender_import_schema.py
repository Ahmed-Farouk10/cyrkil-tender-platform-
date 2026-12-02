"""Unit tests for ImportLiveTenderRequest schema validation."""

from datetime import UTC, datetime

from app.modules.tenders.service import ImportLiveTenderRequest


def test_import_live_tender_request_defaults() -> None:
    req = ImportLiveTenderRequest(
        external_ref="836134-2026",
        source_portal="TED_EU",
        title="Supply of electronic instrumentation",
        buyer_name="SOGIN S.p.A.",
        buyer_country="IT",
        official_source_url="https://ted.europa.eu/en/notice/-/detail/836134-2026",
    )
    assert req.closing_time_published is False
    assert req.timezone_published is False
    assert req.clauses == []


def test_import_live_tender_request_with_deadline() -> None:
    req = ImportLiveTenderRequest(
        external_ref="BOAMP-26-115927",
        source_portal="BOAMP_FR",
        title="Fourniture électronique",
        buyer_name="Ville d'Arles",
        buyer_country="FR",
        closing_at_utc=datetime(2027, 1, 7, 15, 0, tzinfo=UTC),
        buyer_timezone="Europe/Paris",
        closing_time_published=True,
        timezone_published=True,
        official_source_url="https://www.boamp.fr/pages/avis/?q=idweb:26-115927",
    )
    assert req.closing_time_published is True
    assert req.buyer_timezone == "Europe/Paris"
