"""análisis financiero II: declaraciones del usuario en la conversación

Revision ID: 0065
Revises: 0064
Create Date: 2026-12-11 12:00:00.000000

AF2-07. Lo que la persona dice sobre un análisis se guarda aparte, con su cantidad, unidad y fecha.
Nunca sustituye al dato de Odoo. Solo crece: un trigger impide modificar una fila.
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0065"
down_revision: str | None = "0064"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

IMMUTABLE = ("af2_statements",)


def upgrade() -> None:
    op.create_table(
        "af2_statements",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True, server_default=sa.text("gen_random_uuid()")),
        sa.Column("tenant_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("tenants.id", ondelete="CASCADE"), nullable=False),
        sa.Column("run_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("af2_runs.id", ondelete="CASCADE"), nullable=False),
        sa.Column("user_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("users.id", ondelete="SET NULL"), nullable=True),
        sa.Column("texto", sa.Text(), nullable=False),
        sa.Column("magnitud", sa.Numeric(16, 2), nullable=True),
        sa.Column("unidad", sa.String(10), nullable=True),
        sa.Column("fecha_referida", sa.Date(), nullable=True),
        sa.Column("alcance", sa.String(20), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.CheckConstraint("unidad IN ('moneda', 'dias', 'fecha')", name="ck_af2_statements_unidad"),
        sa.CheckConstraint("alcance IN ('conversacion', 'propuesta_memoria')", name="ck_af2_statements_alcance"),
        sa.CheckConstraint("magnitud IS NULL OR magnitud >= 0", name="ck_af2_statements_magnitud"),
    )
    op.create_index("ix_af2_statements_run", "af2_statements", ["tenant_id", "run_id", "created_at"])
    for table in IMMUTABLE:
        op.execute(
            f"CREATE FUNCTION {table}_inmutable() RETURNS trigger AS $$ "
            f"BEGIN RAISE EXCEPTION '{table} no se modifica: es un registro que solo crece'; "
            "END; $$ LANGUAGE plpgsql"
        )
        op.execute(
            f"CREATE TRIGGER {table}_no_update BEFORE UPDATE ON {table} "
            f"FOR EACH ROW EXECUTE FUNCTION {table}_inmutable()"
        )


def downgrade() -> None:
    for table in reversed(IMMUTABLE):
        op.execute(f"DROP TRIGGER {table}_no_update ON {table}")
        op.execute(f"DROP FUNCTION {table}_inmutable()")
    op.drop_index("ix_af2_statements_run", table_name="af2_statements")
    op.drop_table("af2_statements")
