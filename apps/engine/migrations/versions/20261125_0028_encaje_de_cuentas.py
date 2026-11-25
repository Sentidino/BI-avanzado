"""encaje de las cuentas: criterio por cliente y datos de cada cuenta

Revision ID: 0028
Revises: 0027
Create Date: 2026-11-25 23:00:00.000000

Para el informe 10. Cada cliente define en Ajustes qué es una cuenta de encaje alto (sectores,
zonas y banda de plantilla) y cuántos días dura vigente una señal de interés. Los datos que Odoo
no tiene de una cuenta (plantilla, sector, zona) se registran en la app.
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0028"
down_revision: str | None = "0027"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def _tenant() -> sa.Column:  # type: ignore[type-arg]
    return sa.Column(
        "tenant_id",
        postgresql.UUID(as_uuid=True),
        sa.ForeignKey("tenants.id", ondelete="CASCADE"),
        nullable=False,
    )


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
        "crm_fit_config",
        _tenant(),
        sa.Column(
            "sectores", postgresql.JSONB(), server_default=sa.text("'[]'::jsonb"), nullable=False
        ),
        sa.Column(
            "zonas", postgresql.JSONB(), server_default=sa.text("'[]'::jsonb"), nullable=False
        ),
        sa.Column("plantilla_min", sa.Integer(), nullable=True),
        sa.Column("plantilla_max", sa.Integer(), nullable=True),
        sa.Column("interes_dias", sa.Integer(), server_default=sa.text("30"), nullable=False),
        *_audit(),
        sa.PrimaryKeyConstraint("tenant_id"),
    )
    op.create_table(
        "crm_account_facts",
        _tenant(),
        sa.Column("oportunidad_id", sa.BigInteger(), nullable=False),
        sa.Column("plantilla", sa.Integer(), nullable=True),
        sa.Column("sector", sa.String(length=120), nullable=True),
        sa.Column("zona", sa.String(length=120), nullable=True),
        *_audit(),
        sa.PrimaryKeyConstraint("tenant_id", "oportunidad_id"),
    )


def downgrade() -> None:
    op.drop_table("crm_account_facts")
    op.drop_table("crm_fit_config")
