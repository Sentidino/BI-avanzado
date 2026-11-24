"""contactos de privacidad y registro de errores

Revision ID: 0015
Revises: 0014
Create Date: 2026-11-24 20:00:00.000000
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0015"
down_revision: str | None = "0014"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    # El cliente es responsable del tratamiento; Sentidiño, encargado. Cada uno con su contacto.
    op.add_column("tenants", sa.Column("privacy_email", sa.String(length=320), nullable=True))
    op.add_column("tenants", sa.Column("processor_email", sa.String(length=320), nullable=True))
    # Errores del servidor de la interfaz y del motor: tipo y lugar, nunca datos ni mensajes.
    op.create_table(
        "error_log",
        sa.Column("id", sa.BigInteger(), sa.Identity(always=True), primary_key=True),
        sa.Column(
            "tenant_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("tenants.id", ondelete="CASCADE"),
            nullable=True,
        ),
        sa.Column("source", sa.String(length=10), nullable=False),
        sa.Column("kind", sa.String(length=120), nullable=False),
        sa.Column("place", sa.String(length=200), nullable=False),
        sa.Column("digest", sa.String(length=64), nullable=True),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.CheckConstraint("source IN ('web', 'motor')", name="ck_error_log_source"),
    )
    op.create_index("ix_error_log_created", "error_log", ["created_at"])


def downgrade() -> None:
    op.drop_index("ix_error_log_created", table_name="error_log")
    op.drop_table("error_log")
    op.drop_column("tenants", "processor_email")
    op.drop_column("tenants", "privacy_email")
