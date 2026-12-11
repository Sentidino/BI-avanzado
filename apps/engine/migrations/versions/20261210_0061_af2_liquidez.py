"""análisis financiero II: reserva operativa, líneas de crédito y caja restringida

Revision ID: 0061
Revises: 0060
Create Date: 2026-12-10 12:00:00.000000

AF2-02. Datos de liquidez que Odoo no tiene y que introduce la administración del cliente, por
empresa y con vigencia. No se borran: se retiran, para poder reproducir lo calculado antes.
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0061"
down_revision: str | None = "0060"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

MONEY = sa.Numeric(24, 2)


def _user(name: str) -> sa.Column:  # type: ignore[type-arg]
    return sa.Column(
        name,
        postgresql.UUID(as_uuid=True),
        sa.ForeignKey("users.id", ondelete="SET NULL"),
        nullable=True,
    )


def upgrade() -> None:
    op.create_table(
        "af2_liquidity_items",
        sa.Column("id", sa.BigInteger(), sa.Identity(), primary_key=True),
        sa.Column(
            "tenant_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("tenants.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("empresa_id", sa.BigInteger(), nullable=False),
        sa.Column("tipo", sa.String(20), nullable=False),
        sa.Column("nombre", sa.String(120), nullable=False),
        sa.Column("importe", MONEY, nullable=False),
        sa.Column("dispuesto", MONEY, nullable=True),
        sa.Column("elegible", sa.Boolean(), server_default=sa.text("true"), nullable=False),
        sa.Column("vigente_desde", sa.Date(), nullable=False),
        sa.Column("vigente_hasta", sa.Date(), nullable=True),
        sa.Column("nota", sa.String(300), nullable=True),
        _user("created_by"),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.Column("retirado_at", sa.DateTime(timezone=True), nullable=True),
        _user("retirado_por"),
        sa.CheckConstraint(
            "tipo IN ('reserva', 'linea', 'restringida')", name="ck_af2_liquidity_items_tipo"
        ),
        sa.CheckConstraint("importe >= 0", name="ck_af2_liquidity_items_importe"),
        sa.CheckConstraint(
            "dispuesto IS NULL OR (tipo = 'linea' AND dispuesto >= 0 AND dispuesto <= importe)",
            name="ck_af2_liquidity_items_dispuesto",
        ),
        sa.CheckConstraint(
            "vigente_hasta IS NULL OR vigente_hasta >= vigente_desde",
            name="ck_af2_liquidity_items_vigencia",
        ),
    )
    op.create_index(
        "ix_af2_liquidity_items_empresa", "af2_liquidity_items", ["tenant_id", "empresa_id", "tipo"]
    )


def downgrade() -> None:
    op.drop_index("ix_af2_liquidity_items_empresa", table_name="af2_liquidity_items")
    op.drop_table("af2_liquidity_items")
