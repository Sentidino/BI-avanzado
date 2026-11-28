"""simulador: escenarios guardados de cada plan

Revision ID: 0053
Revises: 0052
Create Date: 2026-11-28 17:00:00.000000

Sexta fase del Simulador de gestión (docs/simulador/08-sim-6b-escenarios.md):

- `sim_scenarios`: una combinación de palancas y sucesos con un nombre, sobre un plan. Las palancas
  son un JSON que el motor valida entero con el modelo del simulador, con los importes y porcentajes
  como texto decimal (nunca `float`), igual que el contenido del plan.
- `huella`: SHA-256 de las entradas (plan, palancas y versión del modelo) cuando se guardó. Si el plan
  cambia después, la huella ya no coincide y el escenario se enseña como «no vigente» en lugar de
  presentar cifras viejas como si fueran de hoy.
- `resultado`: el resumen de lo que dio al guardarlo (ventas, resultado, caja mínima…), solo como
  histórico; las comparaciones se recalculan siempre con el plan actual.
- Un nombre no se repite dentro de un plan (sin distinguir mayúsculas).

Entra solo en la exportación y el borrado de datos del cliente porque se descubre por `tenant_id`, y se
borra en cascada con el plan o el cliente.
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0053"
down_revision: str | None = "0052"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "sim_scenarios",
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
        ),
        sa.Column(
            "created_by",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("users.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.Column("nombre", sa.String(80), nullable=False),
        sa.Column("palancas", postgresql.JSONB(), nullable=False),
        sa.Column("huella", sa.String(64), nullable=False),
        sa.Column("resultado", postgresql.JSONB(), nullable=False),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.CheckConstraint("char_length(btrim(nombre)) >= 1", name="ck_sim_scenarios_nombre"),
    )
    op.create_index("ix_sim_scenarios_plan", "sim_scenarios", ["tenant_id", "plan_id", "id"])
    op.create_index(
        "uq_sim_scenarios_nombre",
        "sim_scenarios",
        ["plan_id", sa.text("lower(nombre)")],
        unique=True,
    )


def downgrade() -> None:
    op.drop_index("uq_sim_scenarios_nombre", table_name="sim_scenarios")
    op.drop_index("ix_sim_scenarios_plan", table_name="sim_scenarios")
    op.drop_table("sim_scenarios")
