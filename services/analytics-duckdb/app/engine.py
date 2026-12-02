"""DuckDB engine with the Postgres extension attached strictly READ_ONLY as cyrkil_readonly."""

import os
import threading

import duckdb

PG_DSN = os.environ.get(
    "ANALYTICS_PG_DSN",
    "host=localhost port=5432 dbname=cyrkil_tenders user=cyrkil_readonly password=cyrkil_ro_dev_password",
)

_lock = threading.Lock()
_conn: duckdb.DuckDBPyConnection | None = None


def get_cursor() -> duckdb.DuckDBPyConnection:
    """Return a per-request cursor on a shared in-memory DuckDB with `pg` attached READ_ONLY."""
    global _conn
    with _lock:
        if _conn is None:
            # On Vercel only /tmp is writable; DuckDB downloads the postgres extension under its home.
            config = {"home_directory": "/tmp"} if os.environ.get("VERCEL") else {}
            conn = duckdb.connect(":memory:", config=config)
            conn.execute("INSTALL postgres")
            conn.execute("LOAD postgres")
            # lstrip/strip: pasted env values (PowerShell 5.1) can carry a BOM or stray whitespace.
            dsn = PG_DSN.lstrip("\ufeff").strip().replace("'", "''")
            conn.execute(f"ATTACH '{dsn}' AS pg (TYPE postgres, READ_ONLY)")
            _conn = conn
        return _conn.cursor()
