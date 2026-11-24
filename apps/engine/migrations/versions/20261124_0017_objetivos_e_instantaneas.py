"""objetivos de contratación e instantáneas semanales de la cartera

Revision ID: 0017
Revises: 0016
Create Date: 2026-11-24 22:00:00.000000

Objetivos: importe de contratación por comercial y mes, sin IVA. El comercial 0 es el
objetivo de toda la empresa.

Instantáneas: una foto por semana de cada oportunidad, para comparar dos cortes y explicar
qué ha cambiado en la previsión. La historia empieza al activarse: no se puede reconstruir.
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0017"
down_revision: str | None = "0016"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

TENANT = dict(ondelete="CASCADE")


def upgrade() -> None:
    op.create_table(
        "sales_targets",
        sa.Column(
            "tenant_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("tenants.id", **TENANT),
            nullable=False,
        ),
        sa.Column("comercial_id", sa.BigInteger(), nullable=False),
        sa.Column("mes", sa.Date(), nullable=False),
        sa.Column("importe", sa.Numeric(24, 2), nullable=False),
        sa.Column(
            "updated_by",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("users.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.Column(
            "updated_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.PrimaryKeyConstraint("tenant_id", "comercial_id", "mes"),
        sa.CheckConstraint("importe >= 0", name="ck_sales_targets_importe"),
        sa.CheckConstraint("extract(day FROM mes) = 1", name="ck_sales_targets_mes"),
    )
    op.create_table(
        "pipeline_snapshots",
        sa.Column(
            "tenant_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("tenants.id", **TENANT),
            nullable=False,
        ),
        sa.Column("semana", sa.Date(), nullable=False),
        sa.Column("oportunidad_id", sa.BigInteger(), nullable=False),
        sa.Column("captured_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("nombre", sa.Text(), nullable=True),
        sa.Column("empresa_id", sa.BigInteger(), nullable=True),
        sa.Column("comercial_id", sa.BigInteger(), nullable=True),
        sa.Column("comercial", sa.Text(), nullable=True),
        sa.Column("equipo", sa.Text(), nullable=True),
        sa.Column("etapa_id", sa.BigInteger(), nullable=True),
        sa.Column("etapa", sa.Text(), nullable=True),
        sa.Column("importe", sa.Numeric(24, 2), nullable=False),
        sa.Column("probabilidad", sa.Numeric(7, 4), nullable=False),
        sa.Column("fecha_prevista", sa.Date(), nullable=True),
        sa.Column("estado", sa.String(length=10), nullable=False),
        sa.PrimaryKeyConstraint("tenant_id", "semana", "oportunidad_id"),
        sa.CheckConstraint(
            "estado IN ('abierta', 'ganada', 'perdida')", name="ck_pipeline_snapshots_estado"
        ),
    )


def downgrade() -> None:
    op.drop_table("pipeline_snapshots")
    op.drop_table("sales_targets")
