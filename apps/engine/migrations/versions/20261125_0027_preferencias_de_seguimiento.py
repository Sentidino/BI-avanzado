"""preferencias de contacto para el seguimiento

Revision ID: 0027
Revises: 0026
Create Date: 2026-11-25 22:00:00.000000

Para el informe 11: por oportunidad, si el cliente ha pedido que no se le contacte y por qué
canal se le puede escribir. Son datos de la app; Odoo no se toca.
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0027"
down_revision: str | None = "0026"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "crm_followup_prefs",
        sa.Column(
            "tenant_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("tenants.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("oportunidad_id", sa.BigInteger(), nullable=False),
        sa.Column("no_contactar", sa.Boolean(), server_default=sa.text("false"), nullable=False),
        sa.Column("canal", sa.String(length=10), server_default="cualquiera", nullable=False),
        sa.Column(
            "updated_by",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("users.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.Column(
            "updated_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.PrimaryKeyConstraint("tenant_id", "oportunidad_id"),
        sa.CheckConstraint(
            "canal IN ('cualquiera', 'correo', 'telefono')", name="ck_crm_followup_prefs_canal"
        ),
    )


def downgrade() -> None:
    op.drop_table("crm_followup_prefs")
