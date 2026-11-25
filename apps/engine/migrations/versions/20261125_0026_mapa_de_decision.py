"""mapa de decisión de las oportunidades

Revision ID: 0026
Revises: 0025
Create Date: 2026-11-25 21:00:00.000000

Datos propios de la app para el informe 12: quién pide, usa, evalúa y aprueba la compra en cada
oportunidad (con su grado de certeza y su fuente), la necesidad, el criterio de adjudicación y el
próximo compromiso de cada parte. Odoo no los guarda y la app no escribe en Odoo.
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0026"
down_revision: str | None = "0025"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

STATES = "('confirmado', 'pendiente', 'hipotesis')"


def _common() -> list[sa.Column]:  # type: ignore[type-arg]
    return [
        sa.Column(
            "tenant_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("tenants.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("oportunidad_id", sa.BigInteger(), nullable=False),
    ]


def _audit() -> list[sa.Column]:  # type: ignore[type-arg]
    return [
        sa.Column(
            "updated_by",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("users.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.Column(
            "updated_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
    ]


def upgrade() -> None:
    op.create_table(
        "crm_participants",
        *_common(),
        sa.Column("papel", sa.String(length=10), nullable=False),
        sa.Column("persona", sa.String(length=160), nullable=True),
        sa.Column("estado", sa.String(length=12), server_default="pendiente", nullable=False),
        sa.Column("fuente", sa.String(length=200), nullable=True),
        sa.Column("fecha_confirmacion", sa.Date(), nullable=True),
        *_audit(),
        sa.PrimaryKeyConstraint("tenant_id", "oportunidad_id", "papel"),
        sa.CheckConstraint(
            "papel IN ('solicita', 'usa', 'evalua', 'aprueba')", name="ck_crm_participants_papel"
        ),
        sa.CheckConstraint(f"estado IN {STATES}", name="ck_crm_participants_estado"),
    )
    op.create_table(
        "crm_deal_maps",
        *_common(),
        sa.Column("necesidad", sa.Text(), nullable=True),
        sa.Column(
            "necesidad_estado", sa.String(length=12), server_default="pendiente", nullable=False
        ),
        sa.Column("criterio", sa.Text(), nullable=True),
        sa.Column(
            "criterio_estado", sa.String(length=12), server_default="pendiente", nullable=False
        ),
        sa.Column("compromiso_cliente", sa.Text(), nullable=True),
        sa.Column("compromiso_cliente_fecha", sa.Date(), nullable=True),
        sa.Column("compromiso_propio", sa.Text(), nullable=True),
        sa.Column("compromiso_propio_fecha", sa.Date(), nullable=True),
        *_audit(),
        sa.PrimaryKeyConstraint("tenant_id", "oportunidad_id"),
        sa.CheckConstraint(
            f"necesidad_estado IN {STATES} AND criterio_estado IN {STATES}",
            name="ck_crm_deal_maps_estado",
        ),
    )


def downgrade() -> None:
    op.drop_table("crm_deal_maps")
    op.drop_table("crm_participants")
