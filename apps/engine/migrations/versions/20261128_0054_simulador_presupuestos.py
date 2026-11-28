"""simulador: presupuestos aprobados (copia congelada de un plan)

Revision ID: 0054
Revises: 0053
Create Date: 2026-11-28 19:00:00.000000

Octava fase del Simulador de gestión (docs/simulador/12-sim-8a-presupuesto.md):

- `sim_budgets`: al aprobar un plan como presupuesto se **congela una copia**: el plan tal como estaba
  (`plan`, JSON con los importes como texto decimal) y lo que simulaba mes a mes (`resultado`, también
  como texto decimal). Las desviaciones se miden siempre contra esta copia y no contra el plan, que
  después ya no se puede editar de todos modos, ni contra una simulación nueva con otra versión del
  modelo: así un presupuesto aprobado no cambia de cifras aunque cambie el motor.
- Un plan tiene como mucho un presupuesto (`plan_id` único), que se borra en cascada con el plan o el
  cliente y entra en la exportación y el borrado de datos del cliente por llevar `tenant_id`.
- `empresa` es la empresa de Odoo con cuyos apuntes publicados se compara; se copia aquí para que el
  presupuesto siga significando lo mismo si se cambiara después la del plan.
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0054"
down_revision: str | None = "0053"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "sim_budgets",
        sa.Column("id", sa.BigInteger(), sa.Identity(always=True), primary_key=True),
        sa.Column(
            "tenant_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("tenants.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column(
            "plan_id",
            sa.BigInteger(),
            sa.ForeignKey("sim_plans.id", ondelete="CASCADE"),
            nullable=False,
            unique=True,
        ),
        sa.Column(
            "approved_by",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("users.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.Column(
            "approved_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.Column("empresa", sa.Integer(), nullable=False),
        sa.Column("anio", sa.Integer(), nullable=False),
        sa.Column("mes_inicio", sa.Integer(), nullable=False),
        sa.Column("horizonte", sa.Integer(), nullable=False),
        sa.Column("plan", postgresql.JSONB(), nullable=False),
        sa.Column("resultado", postgresql.JSONB(), nullable=False),
        sa.Column("huella", sa.String(64), nullable=False),
        sa.CheckConstraint("mes_inicio BETWEEN 1 AND 12", name="ck_sim_budgets_mes"),
        sa.CheckConstraint("horizonte BETWEEN 1 AND 36", name="ck_sim_budgets_horizonte"),
    )
    op.create_index("ix_sim_budgets_empresa", "sim_budgets", ["tenant_id", "empresa", "anio"])


def downgrade() -> None:
    op.drop_index("ix_sim_budgets_empresa", table_name="sim_budgets")
    op.drop_table("sim_budgets")
