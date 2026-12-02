-- CYRKIL Tenders — PostgreSQL 16 + pgvector Initialization
-- Creates extensions and non-superuser roles for FORCE ROW LEVEL SECURITY.

CREATE EXTENSION IF NOT EXISTS vector;
CREATE EXTENSION IF NOT EXISTS pgcrypto;

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'cyrkil_app') THEN
        CREATE ROLE cyrkil_app
            LOGIN
            NOSUPERUSER
            NOCREATEDB
            NOCREATEROLE
            NOINHERIT
            NOBYPASSRLS
            PASSWORD 'cyrkil_app_dev_password';
    END IF;

    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'cyrkil_readonly') THEN
        CREATE ROLE cyrkil_readonly
            LOGIN
            NOSUPERUSER
            NOCREATEDB
            NOCREATEROLE
            NOINHERIT
            NOBYPASSRLS
            PASSWORD 'cyrkil_ro_dev_password';
    END IF;
END
$$;

GRANT CONNECT ON DATABASE cyrkil_tenders TO cyrkil_app;
GRANT CONNECT ON DATABASE cyrkil_tenders TO cyrkil_readonly;
GRANT USAGE ON SCHEMA public TO cyrkil_app;
GRANT USAGE ON SCHEMA public TO cyrkil_readonly;
