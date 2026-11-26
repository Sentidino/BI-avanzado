"""pagos, compensaciones, aplazamientos y ajustes de la deuda tributaria

Revision ID: 0045
Revises: 0044
Create Date: 2026-11-27 18:00:00.000000

Sentidiño BI+, 05b-12. La deuda de una declaración es lo que ella dice a ingresar; lo que la
extingue son eventos con su referencia y su evidencia: un pago, una compensación. Un aplazamiento
cambia el calendario sin extinguir nada. Un pago puede estar identificado pero pendiente de
acreditar (una orden de domiciliación no es el cargo efectivo): entonces no cuenta. Un evento puede
enlazarse a un apunte del extracto bancario, que se verifica. No se borran: se anulan con motivo.
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0045"
down_revision: str | None = "0044"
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
        "tax_debt_events",
        sa.Column("id", sa.BigInteger(), sa.Identity(always=True), primary_key=True),
        sa.Column(
            "tenant_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("tenants.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("empresa_id", sa.BigInteger(), nullable=False),
        sa.Column("modelo", sa.String(4), nullable=False),
        sa.Column("ejercicio", sa.Integer(), nullable=False),
        sa.Column("periodo", sa.String(2), nullable=False),
        sa.Column("tipo", sa.String(14), nullable=False),
        sa.Column("fecha", sa.Date(), nullable=False),
        sa.Column("importe", sa.Numeric(24, 2), nullable=False),
        sa.Column("referencia", sa.String(60), nullable=False),
        sa.Column("evidencia", sa.Text(), nullable=False),
        sa.Column("estado", sa.String(12), nullable=False, server_default="acreditado"),
        sa.Column("vence_nuevo", sa.Date(), nullable=True),
        sa.Column("apunte_banco_id", sa.BigInteger(), nullable=True),
        _user("creado_por"),
        sa.Column("creado", WHEN, server_default=sa.text("now()"), nullable=False),
        sa.Column("anulado", WHEN, nullable=True),
        _user("anulado_por"),
        sa.Column("motivo_anulacion", sa.Text(), nullable=True),
        sa.CheckConstraint(
            "tipo IN ('pago', 'compensacion', 'aplazamiento', 'ajuste')",
            name="ck_tax_debt_events_tipo",
        ),
        sa.CheckConstraint("estado IN ('acreditado', 'pendiente')", name="ck_tax_debt_events_estado"),
        sa.CheckConstraint("importe <> 0", name="ck_tax_debt_events_importe"),
        sa.CheckConstraint(
            "tipo = 'ajuste' OR importe > 0", name="ck_tax_debt_events_importe_positivo"
        ),
        sa.CheckConstraint(
            "tipo <> 'aplazamiento' OR (vence_nuevo IS NOT NULL AND estado = 'acreditado')",
            name="ck_tax_debt_events_aplazamiento",
        ),
        sa.CheckConstraint("length(referencia) >= 3", name="ck_tax_debt_events_referencia"),
        sa.CheckConstraint("length(evidencia) >= 10", name="ck_tax_debt_events_evidencia"),
        sa.CheckConstraint(
            "anulado IS NULL OR length(motivo_anulacion) >= 10", name="ck_tax_debt_events_motivo"
        ),
    )
    op.create_index(
        "ix_tax_debt_events_periodo",
        "tax_debt_events",
        ["tenant_id", "empresa_id", "modelo", "ejercicio", "periodo"],
    )


def downgrade() -> None:
    op.drop_index("ix_tax_debt_events_periodo", table_name="tax_debt_events")
    op.drop_table("tax_debt_events")
