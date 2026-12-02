"""Normalize Postgres URLs per driver, so provider copy-paste strings (e.g. Neon's) work as-is."""

from sqlalchemy.engine import URL, make_url


def asyncpg_url(raw: str) -> URL:
    """asyncpg spells libpq's `sslmode` as `ssl` and rejects `channel_binding`."""
    url = make_url(raw)
    query = dict(url.query)
    if "sslmode" in query:
        query["ssl"] = query.pop("sslmode")
    query.pop("channel_binding", None)
    return url.set(drivername="postgresql+asyncpg", query=query)


def psycopg_url(raw: str) -> URL:
    """psycopg is libpq-based and accepts `sslmode` / `channel_binding` unchanged."""
    return make_url(raw).set(drivername="postgresql+psycopg")
