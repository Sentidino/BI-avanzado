"""horario laborable y objetivo de primera atención

Revision ID: 0029
Revises: 0028
Create Date: 2026-11-25 23:30:00.000000

Para el informe 13: horario laborable del cliente y objetivo de primera atención de las
consultas, general y por canal. Se define en Ajustes. Sin configurar valen los valores por
defecto: de 9 a 18 h y 240 minutos laborables.
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0029"
down_revision: str | None = "0028"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "crm_response_config",
        sa.Column(
            "tenant_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("tenants.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("hora_inicio", sa.SmallInteger(), server_default=sa.text("9"), nullable=False),
        sa.Column("hora_fin", sa.SmallInteger(), server_default=sa.text("18"), nullable=False),
        sa.Column("objetivo_min", sa.Integer(), server_default=sa.text("240"), nullable=False),
        sa.Column(
            "objetivos", postgresql.JSONB(), server_default=sa.text("'{}'::jsonb"), nullable=False
        ),
        sa.Column(
            "updated_by",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("users.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.Column(
            "updated_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.PrimaryKeyConstraint("tenant_id"),
        sa.CheckConstraint(
            "hora_inicio >= 0 AND hora_fin <= 24 AND hora_inicio < hora_fin AND objetivo_min > 0",
            name="ck_crm_response_config_horario",
        ),
    )


def downgrade() -> None:
    op.drop_table("crm_response_config")
