"""Unit tests for TenderRepository.search_tenders query generation."""

from uuid import uuid4

import pytest
from sqlalchemy.dialects import postgresql

from app.modules.tenders.repository import TenderRepository


class _FakeScalars:
    def all(self) -> list:
        return []


class _FakeResult:
    def scalars(self) -> _FakeScalars:
        return _FakeScalars()


class _CapturingSession:
    def __init__(self) -> None:
        self.statements: list[str] = []

    def in_transaction(self) -> bool:
        return True

    async def execute(self, stmt, *args, **kwargs) -> _FakeResult:  # type: ignore[no-untyped-def]
        compiled = str(stmt.compile(dialect=postgresql.dialect()))
        self.statements.append(compiled)
        return _FakeResult()


@pytest.mark.asyncio
async def test_search_tenders_includes_multifield_ilike_for_natural_queries() -> None:
    repo = TenderRepository()
    session = _CapturingSession()

    await repo.search_tenders(session=session, tenant_id=uuid4(), query="pump", limit=10)  # type: ignore[arg-type]

    # statement[0] is SET LOCAL app.current_tenant_id; statement[1] is the SELECT
    sql = session.statements[-1]
    assert "tenders.title ILIKE" in sql
    assert "tenders.buyer_country ILIKE" in sql
    assert "boq_items.hs_code ILIKE" in sql
    assert "boq_items.cpv_code ILIKE" in sql
    assert "plainto_tsquery" in sql


@pytest.mark.asyncio
async def test_search_tenders_tokenizes_multiword_queries() -> None:
    repo = TenderRepository()
    session = _CapturingSession()

    await repo.search_tenders(session=session, tenant_id=uuid4(), query="France 8413.70", limit=10)  # type: ignore[arg-type]

    sql = session.statements[-1]
    assert sql.count("tenders.buyer_country ILIKE") >= 2
    assert sql.count("boq_items.hs_code ILIKE") >= 2


@pytest.mark.asyncio
async def test_search_tenders_all_sentinel_omits_text_filter() -> None:
    repo = TenderRepository()
    session = _CapturingSession()

    await repo.search_tenders(session=session, tenant_id=uuid4(), query="all", limit=10)  # type: ignore[arg-type]

    sql = session.statements[-1]
    assert "ILIKE" not in sql
    assert "plainto_tsquery" not in sql
