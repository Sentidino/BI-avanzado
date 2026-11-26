"""ajustes y pagos a cuenta del puente del impuesto sobre sociedades, con su soporte

Revision ID: 0044
Revises: 0043
Create Date: 2026-11-27 15:00:00.000000

Sentidiño BI+, 05b-10. El puente del resultado contable a la base imponible necesita ajustes
(por ejemplo, una sanción no deducible) y descontar los pagos a cuenta (pagos fraccionados y
retenciones soportadas). Cada uno lo registra una persona, con su importe NUMERIC y el soporte que
lo justifica: sin soporte no hay ajuste. No se borran: se anulan, y queda quién y cuándo.
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0044"
down_revision: str | None = "0043"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

WHEN = sa.DateTime(timezone=True)


def _user(name: str) -> sa.Column:  # type: ignore[type-arg]
    return sa.Column(
        name,
        postgresql.UUID(as_uuid=True),
        sa.ForeignKey("users.id", ondelete="SET NULL"),
        nullable=True,
    )


def upgrade() -> None:
    op.create_table(
        "tax_adjustments",
        sa.Column("id", sa.BigInteger(), sa.Identity(always=True), primary_key=True),
        sa.Column(
            "tenant_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("tenants.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("empresa_id", sa.BigInteger(), nullable=False),
        sa.Column("ejercicio", sa.Integer(), nullable=False),
        sa.Column("tipo", sa.String(14), nullable=False),
        sa.Column("concepto", sa.String(200), nullable=False),
        sa.Column("importe", sa.Numeric(24, 2), nullable=False),
        sa.Column("soporte", sa.Text(), nullable=False),
        _user("creado_por"),
        sa.Column("creado", WHEN, server_default=sa.text("now()"), nullable=False),
        sa.Column("anulado", WHEN, nullable=True),
        _user("anulado_por"),
        sa.Column("motivo_anulacion", sa.Text(), nullable=True),
        sa.CheckConstraint(
            "tipo IN ('ajuste_base', 'pago_a_cuenta')", name="ck_tax_adjustments_tipo"
        ),
        sa.CheckConstraint(
            "tipo <> 'pago_a_cuenta' OR importe > 0", name="ck_tax_adjustments_pago_positivo"
        ),
        sa.CheckConstraint("importe <> 0", name="ck_tax_adjustments_importe"),
        sa.CheckConstraint("length(soporte) >= 10", name="ck_tax_adjustments_soporte"),
        sa.CheckConstraint(
            "anulado IS NULL OR length(motivo_anulacion) >= 10", name="ck_tax_adjustments_motivo"
        ),
    )
    op.create_index(
        "ix_tax_adjustments_periodo", "tax_adjustments", ["tenant_id", "empresa_id", "ejercicio"]
    )


def downgrade() -> None:
    op.drop_index("ix_tax_adjustments_periodo", table_name="tax_adjustments")
    op.drop_table("tax_adjustments")
