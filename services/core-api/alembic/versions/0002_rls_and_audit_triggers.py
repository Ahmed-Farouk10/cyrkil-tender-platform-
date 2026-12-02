"""Enforce FORCE ROW LEVEL SECURITY on all tenant tables and audit_log immutability trigger.

Revision ID: 0002_rls_and_audit_triggers
Revises: 0001_initial_schema
Create Date: 2026-12-02
"""

from alembic import op

revision = "0002_rls_and_audit_triggers"
down_revision = "0001_initial_schema"
branch_labels = None
depends_on = None

TENANT_TABLES = [
    "users",
    "tenders",
    "tender_versions",
    "tender_documents",
    "tender_clauses",
    "boq_items",
    "suppliers",
    "supplier_certificates",
    "supplier_evaluations",
    "local_partners",
    "partner_evaluations",
    "landed_cost_quotes",
    "bid_sections",
    "bid_enquiries",
    "approval_records",
    "audit_log",
    "outbox_events",
]


def upgrade() -> None:
    # Grants for non-superuser cyrkil_app and cyrkil_readonly
    op.execute("GRANT SELECT, INSERT, UPDATE, DELETE ON tenants TO cyrkil_app")
    op.execute("GRANT SELECT ON hs_tariff_catalog TO cyrkil_app")
    op.execute("GRANT SELECT ON tenants, hs_tariff_catalog TO cyrkil_readonly")

    # Self-scoped RLS on tenants
    op.execute("ALTER TABLE tenants ENABLE ROW LEVEL SECURITY")
    op.execute("ALTER TABLE tenants FORCE ROW LEVEL SECURITY")
    op.execute(
        """
        CREATE POLICY tenants_self_isolation ON tenants
            USING (id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid)
            WITH CHECK (id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid)
        """
    )

    for table in TENANT_TABLES:
        if table == "audit_log":
            op.execute("GRANT SELECT, INSERT ON audit_log TO cyrkil_app")
        else:
            op.execute(f"GRANT SELECT, INSERT, UPDATE, DELETE ON {table} TO cyrkil_app")
        op.execute(f"GRANT SELECT ON {table} TO cyrkil_readonly")

        op.execute(f"ALTER TABLE {table} ENABLE ROW LEVEL SECURITY")
        op.execute(f"ALTER TABLE {table} FORCE ROW LEVEL SECURITY")
        op.execute(
            f"""
            CREATE POLICY tenant_isolation ON {table}
                USING (tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid)
                WITH CHECK (tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid)
            """
        )

    # Append-only trigger on audit_log
    op.execute(
        """
        CREATE OR REPLACE FUNCTION prevent_audit_log_mutation()
        RETURNS TRIGGER AS $$
        BEGIN
            RAISE EXCEPTION 'AUDIT_LOG_IMMUTABLE: UPDATE and DELETE are forbidden on audit_log'
                USING ERRCODE = '42501';
        END;
        $$ LANGUAGE plpgsql;
        """
    )
    op.execute(
        """
        CREATE TRIGGER trg_audit_log_immutable
            BEFORE UPDATE OR DELETE ON audit_log
            FOR EACH ROW
            EXECUTE FUNCTION prevent_audit_log_mutation();
        """
    )


def downgrade() -> None:
    op.execute("DROP TRIGGER IF EXISTS trg_audit_log_immutable ON audit_log")
    op.execute("DROP FUNCTION IF EXISTS prevent_audit_log_mutation()")

    for table in reversed(TENANT_TABLES):
        op.execute(f"DROP POLICY IF EXISTS tenant_isolation ON {table}")
        op.execute(f"ALTER TABLE {table} NO FORCE ROW LEVEL SECURITY")
        op.execute(f"ALTER TABLE {table} DISABLE ROW LEVEL SECURITY")

    op.execute("DROP POLICY IF EXISTS tenants_self_isolation ON tenants")
    op.execute("ALTER TABLE tenants NO FORCE ROW LEVEL SECURITY")
    op.execute("ALTER TABLE tenants DISABLE ROW LEVEL SECURITY")
