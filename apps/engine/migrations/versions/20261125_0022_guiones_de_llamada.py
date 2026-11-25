"""guiones de llamada preparados con Claude

Revision ID: 0022
Revises: 0021
Create Date: 2026-11-25 14:00:00.000000

Cada guion que prepara Claude para una oportunidad se guarda como sugerencia, con la fecha de corte
de los datos. Solo se escribe en la app: Odoo no se toca. Se borra a los 24 meses.
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0022"
down_revision: str | None = "0021"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "crm_call_preps",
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
        sa.Column("oportunidad_id", sa.BigInteger(), nullable=False),
        sa.Column("corte", sa.Date(), nullable=False),
        sa.Column("contenido", postgresql.JSONB(), nullable=False),
        sa.Column("model", sa.String(length=100), nullable=False),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
    )
    op.create_index(
        "ix_crm_call_preps_oportunidad",
        "crm_call_preps",
        ["tenant_id", "oportunidad_id", "created_at"],
    )


def downgrade() -> None:
    op.drop_index("ix_crm_call_preps_oportunidad", table_name="crm_call_preps")
    op.drop_table("crm_call_preps")
