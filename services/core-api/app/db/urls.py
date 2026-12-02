"""Normalize Postgres URLs per driver, so provider copy-paste strings (e.g. Neon's) work as-is."""

from sqlalchemy.engine import URL, make_url


def _clean(raw: str) -> str:
    """Drop a byte-order mark / whitespace that pasted env values (e.g. PowerShell 5.1) can carry."""
    return raw.lstrip("\ufeff").strip()


def asyncpg_url(raw: str) -> URL:
    """asyncpg spells libpq's `sslmode` as `ssl` and rejects `channel_binding`."""
    url = make_url(_clean(raw))
    query = dict(url.query)
    if "sslmode" in query:
        query["ssl"] = query.pop("sslmode")
    query.pop("channel_binding", None)
    return url.set(drivername="postgresql+asyncpg", query=query)


def psycopg_url(raw: str) -> URL:
    """psycopg is libpq-based and accepts `sslmode` / `channel_binding` unchanged."""
    return make_url(_clean(raw)).set(drivername="postgresql+psycopg")
