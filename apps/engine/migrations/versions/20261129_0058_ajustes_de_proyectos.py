"""umbrales de alerta de los proyectos, por cliente

Revision ID: 0058
Revises: 0057
Create Date: 2026-11-29 18:00:00.000000

Tablero de proyectos, PRO-4. Tres umbrales por cliente para las alertas: margen mínimo aceptable,
retraso en días y sobrecoste en porcentaje. Sin fila, valen los valores iniciales del motor
(15 %, 7 días y 10 %).
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0058"
down_revision: str | None = "0057"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "project_settings",
        sa.Column(
            "tenant_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("tenants.id", ondelete="CASCADE"),
            primary_key=True,
        ),
        sa.Column("margen_minimo_pct", sa.Numeric(5, 2), nullable=False),
        sa.Column("retraso_dias", sa.Integer(), nullable=False),
        sa.Column("sobrecoste_pct", sa.Numeric(5, 2), nullable=False),
        sa.Column(
            "updated_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.Column(
            "updated_by",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("users.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.CheckConstraint("margen_minimo_pct BETWEEN 0 AND 100", name="ck_project_settings_margen"),
        sa.CheckConstraint("retraso_dias BETWEEN 0 AND 365", name="ck_project_settings_retraso"),
        sa.CheckConstraint("sobrecoste_pct BETWEEN 0 AND 500", name="ck_project_settings_sobrecoste"),
    )


def downgrade() -> None:
    op.drop_table("project_settings")
