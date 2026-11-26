"""declaraciones tributarias presentadas y sus casillas

Revision ID: 0041
Revises: 0040
Create Date: 2026-11-26 23:00:00.000000

Sentidiño BI+, 05b-6. Una declaración presentada es un dato externo a Odoo que carga la empresa o
su asesoría. Se guarda tal como se presentó y no se edita ni se borra: se anula con motivo. Los
importes de las casillas son NUMERIC. La versión eficaz de cada periodo se calcula, no se guarda.
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0041"
down_revision: str | None = "0040"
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
        "tax_declarations",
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
        sa.Column("alcance", sa.String(12), nullable=False, server_default="completa"),
        sa.Column("fecha_presentacion", sa.Date(), nullable=False),
        sa.Column("justificante", sa.String(40), nullable=True),
        sa.Column("version_formulario", sa.String(40), nullable=True),
        # manual hoy; «documento» cuando se cargue con Claude (05b-11).
        sa.Column("origen", sa.String(12), nullable=False, server_default="manual"),
        sa.Column("notas", sa.Text(), nullable=True),
        _user("creado_por"),
        sa.Column("creado", WHEN, server_default=sa.text("now()"), nullable=False),
        sa.Column("anulado", WHEN, nullable=True),
        _user("anulado_por"),
        sa.Column("motivo_anulacion", sa.Text(), nullable=True),
        sa.CheckConstraint(
            "tipo IN ('original', 'sustitutiva', 'complementaria')", name="ck_tax_declarations_tipo"
        ),
        sa.CheckConstraint(
            "alcance IN ('completa', 'incremental')", name="ck_tax_declarations_alcance"
        ),
        sa.CheckConstraint(
            "alcance = 'completa' OR tipo = 'complementaria'", name="ck_tax_declarations_incremental"
        ),
        sa.CheckConstraint(
            "origen IN ('manual', 'documento')", name="ck_tax_declarations_origen"
        ),
        sa.CheckConstraint(
            "anulado IS NULL OR length(motivo_anulacion) >= 10", name="ck_tax_declarations_motivo"
        ),
    )
    op.create_index(
        "ix_tax_declarations_periodo",
        "tax_declarations",
        ["tenant_id", "empresa_id", "modelo", "ejercicio", "periodo"],
    )
    op.create_table(
        "tax_declaration_boxes",
        sa.Column(
            "tenant_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("tenants.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column(
            "declaracion_id",
            sa.BigInteger(),
            sa.ForeignKey("tax_declarations.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("casilla", sa.String(12), nullable=False),
        sa.Column("importe", sa.Numeric(24, 2), nullable=False),
        sa.PrimaryKeyConstraint("declaracion_id", "casilla"),
    )


def downgrade() -> None:
    op.drop_table("tax_declaration_boxes")
    op.drop_index("ix_tax_declarations_periodo", table_name="tax_declarations")
    op.drop_table("tax_declarations")
