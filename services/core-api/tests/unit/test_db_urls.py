"""Provider connection strings (Neon copy-paste form) must work for every driver."""

from app.db.urls import asyncpg_url, psycopg_url

NEON = "postgresql://cyrkil_app:p%40ss@ep-x-pooler.eu-central-1.aws.neon.tech/neondb?sslmode=require&channel_binding=require"


def test_asyncpg_url_translates_libpq_ssl_options() -> None:
    url = asyncpg_url(NEON)
    assert url.drivername == "postgresql+asyncpg"
    assert dict(url.query) == {"ssl": "require"}
    assert url.password == "p@ss" and url.database == "neondb"


def test_psycopg_url_keeps_libpq_options() -> None:
    url = psycopg_url(NEON)
    assert url.drivername == "postgresql+psycopg"
    assert dict(url.query) == {"sslmode": "require", "channel_binding": "require"}


def test_local_urls_are_unchanged() -> None:
    local = "postgresql+asyncpg://cyrkil_app:pw@localhost:5432/cyrkil_tenders"
    assert asyncpg_url(local).render_as_string(hide_password=False) == local


def test_bom_and_whitespace_from_pasted_env_values_are_ignored() -> None:
    pasted = "﻿" + NEON + "\n"
    assert asyncpg_url(pasted).host == "ep-x-pooler.eu-central-1.aws.neon.tech"
    assert psycopg_url(pasted).database == "neondb"
