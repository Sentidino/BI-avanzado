"""análisis financiero II: afirmaciones de la explicación de cada ejecución

Revision ID: 0064
Revises: 0063
Create Date: 2026-12-11 10:00:00.000000

AF2-05. Cada frase material de una explicación se guarda como afirmación con las referencias que la
respaldan (hechos y evidencias de la misma ejecución) y su veredicto de revisión. Solo crece: un
trigger impide modificar una fila.
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0064"
down_revision: str | None = "0063"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

IMMUTABLE = ("af2_claims",)


def upgrade() -> None:
    op.create_table(
        "af2_claims",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True, server_default=sa.text("gen_random_uuid()")),
        sa.Column("tenant_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("tenants.id", ondelete="CASCADE"), nullable=False),
        sa.Column("run_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("af2_runs.id", ondelete="CASCADE"), nullable=False),
        sa.Column("narracion", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column("orden", sa.Integer(), nullable=False),
        sa.Column("seccion", sa.String(12), nullable=False),
        sa.Column("tipo", sa.String(12), nullable=False),
        sa.Column("texto", sa.Text(), nullable=False),
        sa.Column("fact_ids", postgresql.JSONB(), nullable=False),
        sa.Column("evidence_ids", postgresql.JSONB(), nullable=False),
        sa.Column("veredicto", sa.String(12), nullable=False),
        sa.Column("motivo", sa.Text(), nullable=True),
        sa.Column("estado", sa.String(10), nullable=False),
        sa.Column("grafica", sa.String(60), nullable=True),
        sa.Column("fuente", sa.String(10), nullable=False),
        sa.Column("aviso", sa.Text(), nullable=True),
        sa.Column("user_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("users.id", ondelete="SET NULL"), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.CheckConstraint(
            "seccion IN ('answer', 'fact', 'hypothesis', 'action', 'limit', 'chart', 'follow_up')",
            name="ck_af2_claims_seccion",
        ),
        sa.CheckConstraint("tipo IN ('observado', 'declarado', 'estimado', 'hipotesis')", name="ck_af2_claims_tipo"),
        sa.CheckConstraint("veredicto IN ('pass', 'revise', 'insufficient')", name="ck_af2_claims_veredicto"),
        sa.CheckConstraint("estado IN ('ok', 'partial', 'missing')", name="ck_af2_claims_estado"),
        sa.CheckConstraint("fuente IN ('ia', 'plantilla')", name="ck_af2_claims_fuente"),
    )
    op.create_index("ix_af2_claims_run", "af2_claims", ["tenant_id", "run_id", "created_at"])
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
    op.drop_index("ix_af2_claims_run", table_name="af2_claims")
    op.drop_table("af2_claims")
