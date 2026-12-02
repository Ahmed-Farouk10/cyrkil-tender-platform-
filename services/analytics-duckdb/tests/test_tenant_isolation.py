"""Tenant isolation: analytics runs without tenant context, so no tenant-owned row can reach a response."""

from collections.abc import Iterator

import duckdb
from fastapi.testclient import TestClient
import pytest

from app.engine import PG_DSN, get_cursor
from app.main import app

client = TestClient(app)

TENANT_A = "11111111-1111-4111-8111-111111111101"
TENANT_B = "22222222-2222-4222-8222-222222222202"


def _tenant_tables(cur: duckdb.DuckDBPyConnection) -> list[tuple[str, str]]:
    """Every attached table owned by a tenant, with its owner column, discovered from the catalog."""
    rows = cur.execute(
        "SELECT table_name, column_name FROM duckdb_columns() "
        "WHERE database_name = 'pg' AND schema_name = 'public' "
        "AND (column_name = 'tenant_id' OR (table_name = 'tenants' AND column_name = 'id'))"
    ).fetchall()
    tables = sorted(rows)
    assert {"tenants", "tenders", "boq_items", "supplier_evaluations"} <= {t for t, _ in tables}
    return tables


@pytest.fixture
def as_tenant() -> Iterator:
    """Positive control: a separate attach with a tenant context set, which analytics itself never does."""
    opened: list[duckdb.DuckDBPyConnection] = []

    def connect(tenant_id: str) -> duckdb.DuckDBPyConnection:
        conn = duckdb.connect(":memory:")
        opened.append(conn)
        conn.execute("LOAD postgres")
        dsn = f"{PG_DSN.strip()} options=-capp.current_tenant_id={tenant_id}".replace("'", "''")
        conn.execute(f"ATTACH '{dsn}' AS pg (TYPE postgres, READ_ONLY)")
        return conn

    yield connect
    for conn in opened:
        conn.close()


def test_analytics_connection_sees_no_tenant_rows() -> None:
    with get_cursor() as cur:
        visible = {t: cur.execute(f'SELECT count(*) FROM pg.public."{t}"').fetchone()[0] for t, _ in _tenant_tables(cur)}
    assert visible == dict.fromkeys(visible, 0)


def test_tenant_a_never_sees_tenant_b_rows(as_tenant) -> None:
    for own, other in ((TENANT_A, TENANT_B), (TENANT_B, TENANT_A)):
        cur = as_tenant(own)
        for table, owner in _tenant_tables(cur):
            sql = f'SELECT count(*) FROM pg.public."{table}" WHERE CAST({owner} AS VARCHAR) = ?'
            assert cur.execute(sql, [other]).fetchone()[0] == 0, (own, table)
        # Both tenants really own rows, so the zeros above are isolation and not an empty table.
        assert cur.execute("SELECT count(*) FROM pg.public.tenders").fetchone()[0] > 0, own


@pytest.mark.parametrize("path", ["/analytics/demand", "/analytics/awards"])
def test_responses_are_global_reference_data_for_every_caller(path: str) -> None:
    anonymous = client.get(path)
    assert anonymous.status_code == 200
    for tenant_id in (TENANT_A, TENANT_B):
        scoped = client.get(path, headers={"X-Tenant-ID": tenant_id})
        assert scoped.json() == anonymous.json()
        assert TENANT_A not in scoped.text and TENANT_B not in scoped.text
