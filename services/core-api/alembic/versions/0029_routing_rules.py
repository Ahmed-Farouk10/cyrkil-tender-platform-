"""Routing rules: send a saved search's new matches to a Slack or Teams webhook named by an env key.

Revision ID: 0029_routing_rules
Revises: 0028_provenance_signals

The webhook URL is never stored here: a rule names an env key (ROUTING_WEBHOOK_*) that the owner sets in Vercel.
The tenant policy and grants follow 0024.
"""

from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

revision = "0029_routing_rules"
down_revision = "0028_provenance_signals"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "routing_rules",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True),
        sa.Column("tenant_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("tenants.id"), nullable=False),
        sa.Column(
            "saved_search_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("saved_searches.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("channel", sa.Text(), nullable=False),
        sa.Column("label", sa.Text(), nullable=False),
        sa.Column("webhook_env_key", sa.Text(), nullable=False),
        sa.Column("active", sa.Boolean(), nullable=False, server_default=sa.true()),
        sa.Column("created_by", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.CheckConstraint("channel IN ('SLACK', 'TEAMS')", name="ck_routing_rules_channel"),
        sa.CheckConstraint("char_length(label) BETWEEN 1 AND 80", name="ck_routing_rules_label_length"),
        sa.CheckConstraint(
            "webhook_env_key ~ '^ROUTING_WEBHOOK_[A-Z0-9_]{1,50}$'", name="ck_routing_rules_env_key"
        ),
    )
    op.create_index("ix_routing_rules_search", "routing_rules", ["tenant_id", "saved_search_id"])

    table = "routing_rules"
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


def downgrade() -> None:
    op.drop_table("routing_rules")
