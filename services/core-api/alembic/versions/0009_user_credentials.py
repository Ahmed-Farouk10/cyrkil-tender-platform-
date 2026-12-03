"""Add username and password_hash columns to users and backfill demo accounts.

Revision ID: 0009_user_credentials
Revises: 0008_outbox_delivery
"""

from alembic import op
import sqlalchemy as sa

revision = "0009_user_credentials"
down_revision = "0008_outbox_delivery"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("users", sa.Column("username", sa.Text(), nullable=True))
    op.add_column("users", sa.Column("password_hash", sa.Text(), nullable=True))

    op.execute(
        sa.text(
            "UPDATE users SET username = 'ahmed', full_name = 'Ahmed Mansour', "
            "email = 'ahmed@cyrkil-demo.eu' "
            "WHERE id = '11111111-1111-4111-8111-000000000001'"
        )
    )
    op.execute(
        sa.text(
            "UPDATE users SET username = 'karim', full_name = 'Karim Benali', "
            "email = 'karim@cyrkil-demo.eu' "
            "WHERE id = '11111111-1111-4111-8111-000000000002'"
        )
    )
    op.execute(
        sa.text(
            "UPDATE users SET username = 'admin', full_name = 'Admin Signatory', "
            "email = 'admin@cyrkil-demo.eu' "
            "WHERE id = '11111111-1111-4111-8111-000000000003'"
        )
    )

    op.create_index(
        "uq_users_tenant_username",
        "users",
        ["tenant_id", sa.text("lower(username)")],
        unique=True,
        postgresql_where=sa.text("username IS NOT NULL"),
    )


def downgrade() -> None:
    op.drop_index("uq_users_tenant_username", table_name="users")
    op.drop_column("users", "password_hash")
    op.drop_column("users", "username")
