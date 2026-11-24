"""avisos del CRM («Acción de hoy»)

Revision ID: 0019
Revises: 0018
Create Date: 2026-11-25 09:00:00.000000

Cada fila es una señal del motor de reglas, identificada por regla, entidad y episodio. Guarda
su estado (pendiente, pospuesto, realizado, descartado o resuelto por cambio de datos) para que
refrescar la pantalla conserve el orden y lo ya atendido no vuelva a salir.
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0019"
down_revision: str | None = "0018"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "crm_alerts",
        sa.Column("id", sa.BigInteger(), sa.Identity(always=True), nullable=False),
        sa.Column(
            "tenant_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("tenants.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("clave", sa.Text(), nullable=False),
        sa.Column("regla", sa.String(length=30), nullable=False),
        sa.Column("oportunidad_id", sa.BigInteger(), nullable=True),
        sa.Column("comercial_id", sa.BigInteger(), nullable=True),
        sa.Column("prioridad", sa.String(length=5), nullable=False),
        sa.Column("evidencia", postgresql.JSONB(), nullable=False),
        sa.Column("estado", sa.String(length=10), server_default="pendiente", nullable=False),
        sa.Column("pospuesto_hasta", sa.Date(), nullable=True),
        sa.Column("motivo", sa.Text(), nullable=True),
        sa.Column(
            "cambiado_por",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("users.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.Column(
            "creado", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.Column(
            "actualizado", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.Column("cerrado", sa.DateTime(timezone=True), nullable=True),
        sa.PrimaryKeyConstraint("id"),
        sa.CheckConstraint(
            "estado IN ('pendiente', 'pospuesto', 'realizado', 'descartado', 'resuelto')",
            name="ck_crm_alerts_estado",
        ),
        sa.CheckConstraint(
            "prioridad IN ('alta', 'media', 'baja')", name="ck_crm_alerts_prioridad"
        ),
    )
    op.create_index("uq_crm_alerts_clave", "crm_alerts", ["tenant_id", "clave"], unique=True)


def downgrade() -> None:
    op.drop_index("uq_crm_alerts_clave", table_name="crm_alerts")
    op.drop_table("crm_alerts")
