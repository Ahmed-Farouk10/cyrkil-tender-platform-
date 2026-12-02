-- CYRKIL Tenders — PostgreSQL 16 + pgvector Initialization
-- Creates extensions and non-superuser roles for FORCE ROW LEVEL SECURITY.
-- Works as a real superuser (local Docker) and as a managed owner role (Neon's neon_superuser).
-- Role passwords: set cyrkil.app_password / cyrkil.readonly_password in the session first
-- (required on Neon, which rejects weak passwords); otherwise the local dev passwords are used.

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
            NOBYPASSRLS;
        EXECUTE format('ALTER ROLE cyrkil_app PASSWORD %L',
            coalesce(nullif(current_setting('cyrkil.app_password', true), ''), 'cyrkil_app_dev_password'));
    END IF;

    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'cyrkil_readonly') THEN
        CREATE ROLE cyrkil_readonly
            LOGIN
            NOSUPERUSER
            NOCREATEDB
            NOCREATEROLE
            NOINHERIT
            NOBYPASSRLS;
        EXECUTE format('ALTER ROLE cyrkil_readonly PASSWORD %L',
            coalesce(nullif(current_setting('cyrkil.readonly_password', true), ''), 'cyrkil_ro_dev_password'));
    END IF;

    -- current_database(): the database is cyrkil_tenders locally but neondb on Neon.
    EXECUTE format('GRANT CONNECT ON DATABASE %I TO cyrkil_app, cyrkil_readonly', current_database());
END
$$;
GRANT USAGE ON SCHEMA public TO cyrkil_app;
GRANT USAGE ON SCHEMA public TO cyrkil_readonly;
