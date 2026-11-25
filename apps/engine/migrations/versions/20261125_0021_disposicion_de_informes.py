"""disposición personal de los informes

Revision ID: 0021
Revises: 0020
Create Date: 2026-11-25 12:00:00.000000

Cada usuario puede reordenar y ocultar los bloques de sus pantallas. Se guarda aquí, por usuario
e informe, y no en el navegador. Es solo presentación: los permisos y el ámbito de datos no cambian.
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0021"
down_revision: str | None = "0020"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "report_layouts",
        sa.Column(
            "user_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("users.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("report_slug", sa.String(length=80), nullable=False),
        sa.Column(
            "tenant_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("tenants.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("version", sa.SmallInteger(), server_default=sa.text("1"), nullable=False),
        sa.Column("orden", postgresql.JSONB(), nullable=False),
        sa.Column("ocultos", postgresql.JSONB(), nullable=False),
        sa.Column(
            "updated_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.PrimaryKeyConstraint("user_id", "report_slug"),
    )


def downgrade() -> None:
    op.drop_table("report_layouts")
