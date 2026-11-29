"""presupuestos propios de proyecto, con versiones

Revision ID: 0057
Revises: 0056
Create Date: 2026-11-29 16:00:00.000000

Tablero de proyectos, PRO-3. El presupuesto teórico de un proyecto se deriva de Odoo (pedidos de
venta, horas asignadas y compras previstas) o se teclea en la app. Esta tabla guarda el que se
teclea: cada cambio es una versión nueva y nunca se pisa la anterior. Nada se escribe en Odoo.
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0057"
down_revision: str | None = "0056"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "project_budgets",
        sa.Column("id", sa.BigInteger(), sa.Identity(always=True), primary_key=True),
        sa.Column(
            "tenant_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("tenants.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("project_key", sa.String(20), nullable=False),
        sa.Column("version", sa.Integer(), nullable=False),
        sa.Column(
            "created_by",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("users.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.Column("ingresos", sa.Numeric(18, 2), nullable=False),
        sa.Column("personal", sa.Numeric(18, 2), nullable=False),
        sa.Column("compras", sa.Numeric(18, 2), nullable=False),
        sa.Column("otros", sa.Numeric(18, 2), nullable=False),
        sa.Column("horas", sa.Numeric(12, 2), nullable=True),
        sa.Column("motivo", sa.String(500), nullable=True),
        sa.UniqueConstraint("tenant_id", "project_key", "version", name="uq_project_budgets_version"),
        sa.CheckConstraint(
            "ingresos >= 0 AND personal >= 0 AND compras >= 0 AND otros >= 0",
            name="ck_project_budgets_importes",
        ),
    )
    op.create_index(
        "ix_project_budgets_proyecto", "project_budgets", ["tenant_id", "project_key"]
    )


def downgrade() -> None:
    op.drop_index("ix_project_budgets_proyecto", table_name="project_budgets")
    op.drop_table("project_budgets")
