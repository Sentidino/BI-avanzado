"""análisis financiero II: conjuntos de supuestos con versión

Revision ID: 0062
Revises: 0061
Create Date: 2026-12-10 14:00:00.000000

AF2-03. Los supuestos de un escenario (mover un cobro o un pago a otra fecha) se guardan por
empresa y con versión. Solo crecen: editar es guardar otra versión que apunta a la anterior.
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0062"
down_revision: str | None = "0061"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "af2_assumption_sets",
        sa.Column("id", sa.BigInteger(), sa.Identity(), primary_key=True),
        sa.Column(
            "tenant_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("tenants.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("empresa_id", sa.BigInteger(), nullable=False),
        sa.Column("nombre", sa.String(120), nullable=False),
        sa.Column("version", sa.Integer(), nullable=False),
        sa.Column("origen_id", sa.BigInteger(), nullable=True),
        sa.Column("supuestos", postgresql.JSONB(), nullable=False),
        sa.Column(
            "user_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("users.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.CheckConstraint("version >= 1", name="ck_af2_assumption_sets_version"),
    )
    op.create_index(
        "ix_af2_assumption_sets_empresa", "af2_assumption_sets", ["tenant_id", "empresa_id", "id"]
    )
    op.execute(
        "CREATE FUNCTION af2_assumption_sets_inmutable() RETURNS trigger AS $$ "
        "BEGIN RAISE EXCEPTION 'af2_assumption_sets no se modifica: es un registro que solo crece'; "
        "END; $$ LANGUAGE plpgsql"
    )
    op.execute(
        "CREATE TRIGGER af2_assumption_sets_no_update BEFORE UPDATE ON af2_assumption_sets "
        "FOR EACH ROW EXECUTE FUNCTION af2_assumption_sets_inmutable()"
    )


def downgrade() -> None:
    op.execute("DROP TRIGGER af2_assumption_sets_no_update ON af2_assumption_sets")
    op.execute("DROP FUNCTION af2_assumption_sets_inmutable()")
    op.drop_index("ix_af2_assumption_sets_empresa", table_name="af2_assumption_sets")
    op.drop_table("af2_assumption_sets")
