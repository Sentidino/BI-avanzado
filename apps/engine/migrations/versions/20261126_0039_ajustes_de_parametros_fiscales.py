"""ajustes manuales de parámetros fiscales por cliente

Revision ID: 0039
Revises: 0038
Create Date: 2026-11-26 21:00:00.000000

Sentidiño BI+, 05b-4 (decisión D9). Los parámetros comunes viven en el catálogo del repositorio
y llegan con el despliegue. Aquí se guarda solo la segunda capa: el ajuste manual de un cliente,
con su motivo, su autor y su vigencia. Un ajuste no se borra: se anula, y queda quién y cuándo.
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0039"
down_revision: str | None = "0038"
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
        "tax_parameter_overrides",
        sa.Column("id", sa.BigInteger(), sa.Identity(always=True), primary_key=True),
        sa.Column(
            "tenant_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("tenants.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("parametro", sa.String(80), nullable=False),
        # NULL: el ajuste vale para todas las empresas del cliente.
        sa.Column("empresa_id", sa.BigInteger(), nullable=True),
        # Solo en parámetros propios del cliente (`cliente.…`).
        sa.Column("nombre", sa.String(200), nullable=True),
        sa.Column("unidad", sa.String(20), nullable=True),
        sa.Column("valor", sa.Numeric(24, 6), nullable=False),
        sa.Column("vigente_desde", sa.Date(), nullable=False),
        sa.Column("vigente_hasta", sa.Date(), nullable=True),
        sa.Column("motivo", sa.Text(), nullable=False),
        _user("creado_por"),
        sa.Column("creado", WHEN, server_default=sa.text("now()"), nullable=False),
        sa.Column("anulado", WHEN, nullable=True),
        _user("anulado_por"),
        sa.CheckConstraint(
            "vigente_hasta IS NULL OR vigente_hasta >= vigente_desde",
            name="ck_tax_parameter_overrides_vigencia",
        ),
        sa.CheckConstraint(
            "unidad IS NULL OR unidad IN ('porcentaje', 'moneda', 'dias', 'unidades')",
            name="ck_tax_parameter_overrides_unidad",
        ),
        sa.CheckConstraint("length(motivo) >= 10", name="ck_tax_parameter_overrides_motivo"),
    )
    op.create_index(
        "ix_tax_parameter_overrides_tenant",
        "tax_parameter_overrides",
        ["tenant_id", "parametro", "vigente_desde"],
    )


def downgrade() -> None:
    op.drop_index("ix_tax_parameter_overrides_tenant", table_name="tax_parameter_overrides")
    op.drop_table("tax_parameter_overrides")
