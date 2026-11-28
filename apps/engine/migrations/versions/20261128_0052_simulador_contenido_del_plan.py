"""simulador: contenido de cada plan

Revision ID: 0052
Revises: 0051
Create Date: 2026-11-28 15:00:00.000000

Cuarta fase del Simulador de gestión (docs/simulador/05-sim-4a-contenido-del-plan.md):

- `sim_plan_contents`: lo que el usuario rellena en el asistente (ventas, costes, equipo, gastos,
  inversiones, cobros y pagos) y el origen de cada valor (`odoo`, `usuario` o `sugerido`). Es una
  fila por plan. El contenido es un JSON que el motor valida entero con el modelo del simulador en
  cada escritura, y **todos los importes y porcentajes viajan y se guardan como texto decimal**: nunca
  pasan por `float`. Es la misma forma que ya usan las bases de escenarios de BI+.
- `pasos`: los pasos del asistente que la persona ha terminado, para que pueda salir y volver.

Entra solo en la exportación y el borrado de datos del cliente porque se descubre por `tenant_id`.
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0052"
down_revision: str | None = "0051"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "sim_plan_contents",
        sa.Column(
            "plan_id",
            sa.BigInteger(),
            sa.ForeignKey("sim_plans.id", ondelete="CASCADE"),
            primary_key=True,
        ),
        sa.Column(
            "tenant_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("tenants.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("contenido", postgresql.JSONB(), nullable=False),
        sa.Column(
            "origenes", postgresql.JSONB(), server_default=sa.text("'{}'::jsonb"), nullable=False
        ),
        sa.Column("pasos", postgresql.JSONB(), server_default=sa.text("'[]'::jsonb"), nullable=False),
        sa.Column(
            "updated_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.Column(
            "updated_by",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("users.id", ondelete="SET NULL"),
            nullable=True,
        ),
    )
    op.create_index("ix_sim_plan_contents_tenant", "sim_plan_contents", ["tenant_id"])


def downgrade() -> None:
    op.drop_index("ix_sim_plan_contents_tenant", table_name="sim_plan_contents")
    op.drop_table("sim_plan_contents")
