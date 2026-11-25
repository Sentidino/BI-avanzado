"""comentarios de Claude sobre los informes comerciales

Revision ID: 0023
Revises: 0022
Create Date: 2026-11-25 16:00:00.000000

Guarda el comentario que Claude hace de un informe comercial cuando se le pide. Las tablas no se
guardan: las recalcula el motor. Se borra a los 24 meses.
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0023"
down_revision: str | None = "0022"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "crm_ai_reports",
        sa.Column("id", sa.BigInteger(), sa.Identity(always=True), primary_key=True),
        sa.Column(
            "tenant_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("tenants.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column(
            "user_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("users.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.Column("informe", sa.String(length=40), nullable=False),
        sa.Column("parametros", sa.String(length=200), nullable=False),
        sa.Column("corte", sa.Date(), nullable=False),
        sa.Column("contenido", postgresql.JSONB(), nullable=False),
        sa.Column("model", sa.String(length=100), nullable=False),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
    )
    op.create_index(
        "ix_crm_ai_reports_informe",
        "crm_ai_reports",
        ["tenant_id", "informe", "parametros", "created_at"],
    )


def downgrade() -> None:
    op.drop_index("ix_crm_ai_reports_informe", table_name="crm_ai_reports")
    op.drop_table("crm_ai_reports")
