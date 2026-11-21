"""previsiones guardadas

Revision ID: 0007
Revises: 0006
Create Date: 2026-11-21 13:00:00.000000
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0007"
down_revision: str | None = "0006"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "forecasts",
        sa.Column(
            "tenant_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("tenants.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("kind", sa.String(length=20), nullable=False),
        sa.Column("key", sa.String(length=100), nullable=False),
        sa.Column("position", sa.SmallInteger(), server_default="0", nullable=False),
        sa.Column("payload", postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.Column("duration_ms", sa.Integer(), server_default="0", nullable=False),
        sa.Column(
            "computed_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.PrimaryKeyConstraint("tenant_id", "kind", "key"),
        sa.CheckConstraint("kind IN ('serie', 'tesoreria')", name="ck_forecasts_kind"),
    )
    # Para medir el retraso real de cada cliente hay que agrupar los apuntes por conciliación.
    op.create_index(
        "ix_raw_aml_conciliacion",
        "account_move_line",
        ["tenant_id", "full_reconcile_id"],
        schema="raw",
        postgresql_where=sa.text("full_reconcile_id IS NOT NULL"),
    )


def downgrade() -> None:
    op.drop_index("ix_raw_aml_conciliacion", table_name="account_move_line", schema="raw")
    op.drop_table("forecasts")
