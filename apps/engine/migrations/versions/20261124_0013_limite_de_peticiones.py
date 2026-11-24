"""límite de peticiones y consulta del registro de auditoría

Revision ID: 0013
Revises: 0012
Create Date: 2026-11-24 10:00:00.000000
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0013"
down_revision: str | None = "0012"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    # Contadores por ventana fija. La clave es un hash: no guarda IP ni email en claro.
    op.create_table(
        "rate_limits",
        sa.Column("key", sa.String(length=64), nullable=False),
        sa.Column("window_start", sa.DateTime(timezone=True), nullable=False),
        sa.Column("hits", sa.Integer(), server_default="1", nullable=False),
        sa.PrimaryKeyConstraint("key", "window_start"),
    )
    op.create_index("ix_rate_limits_window", "rate_limits", ["window_start"])
    # Cambiar la contraseña o desactivar a alguien cierra sus sesiones abiertas.
    op.add_column(
        "users", sa.Column("sessions_valid_from", sa.DateTime(timezone=True), nullable=True)
    )
    # La pantalla de auditoría filtra por acción dentro de un cliente.
    op.create_index("ix_audit_log_tenant_action", "audit_log", ["tenant_id", "action", "created_at"])


def downgrade() -> None:
    op.drop_column("users", "sessions_valid_from")
    op.drop_index("ix_audit_log_tenant_action", table_name="audit_log")
    op.drop_index("ix_rate_limits_window", table_name="rate_limits")
    op.drop_table("rate_limits")
