"""módulos visibles por rol y por usuario

Revision ID: 0016
Revises: 0015
Create Date: 2026-11-24 21:00:00.000000

Un administrador decide qué módulos (Finanzas, CRM) ve cada rol y, si hace falta, cada usuario.
Sin fila de rol se aplica el valor por defecto del producto; sin módulos propios, el usuario
hereda los de su rol.
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0016"
down_revision: str | None = "0015"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column("users", sa.Column("modules", postgresql.JSONB(), nullable=True))
    op.create_table(
        "role_modules",
        sa.Column(
            "tenant_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("tenants.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("role", sa.String(length=30), nullable=False),
        sa.Column("modules", postgresql.JSONB(), nullable=False),
        sa.Column(
            "updated_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.PrimaryKeyConstraint("tenant_id", "role"),
    )


def downgrade() -> None:
    op.drop_table("role_modules")
    op.drop_column("users", "modules")
