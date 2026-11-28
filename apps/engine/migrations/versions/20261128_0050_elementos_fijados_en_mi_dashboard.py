"""elementos fijados en «Mi dashboard»

Revision ID: 0050
Revises: 0049
Create Date: 2026-11-28 10:00:00.000000

Cada usuario puede fijar elementos de los informes (una tarjeta, una gráfica, una tabla) en su
página «Mi dashboard». Se guarda la referencia (informe y elemento), no una copia de la
configuración: si el informe cambia, el elemento cambia. Solo presentación: no da acceso a nada
que el usuario no pueda ver ya en el informe.
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0050"
down_revision: str | None = "0049"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "dashboard_pins",
        sa.Column("id", sa.BigInteger(), sa.Identity(always=True), primary_key=True),
        sa.Column(
            "tenant_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("tenants.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column(
            "user_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("users.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("report_slug", sa.String(80), nullable=False),
        sa.Column("element_id", sa.String(60), nullable=False),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.UniqueConstraint("user_id", "report_slug", "element_id", name="uq_dashboard_pins_user"),
    )
    op.create_index("ix_dashboard_pins_user", "dashboard_pins", ["user_id", "id"])


def downgrade() -> None:
    op.drop_index("ix_dashboard_pins_user", table_name="dashboard_pins")
    op.drop_table("dashboard_pins")
