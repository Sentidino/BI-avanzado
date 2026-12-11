"""análisis financiero II: consultas fijadas en el panel de cada usuario

Revision ID: 0063
Revises: 0062
Create Date: 2026-12-10 16:00:00.000000

AF2-04. Una consulta fijada guarda su definición (plantilla, empresa, corte y supuestos), validada
contra `consulta_fija.schema.json`; nunca cifras, SQL ni texto del modelo. El resultado vive en su
última ejecución y se rehace sin IA al actualizar.
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0063"
down_revision: str | None = "0062"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def _stamp(name: str) -> sa.Column:  # type: ignore[type-arg]
    return sa.Column(name, sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False)


def upgrade() -> None:
    op.create_table(
        "af2_pinned_queries",
        sa.Column(
            "id",
            postgresql.UUID(as_uuid=True),
            primary_key=True,
            server_default=sa.text("gen_random_uuid()"),
        ),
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
        sa.Column("empresa_id", sa.BigInteger(), nullable=False),
        sa.Column("plantilla", sa.String(60), nullable=False),
        sa.Column("titulo", sa.String(140), nullable=False),
        sa.Column("definicion", postgresql.JSONB(), nullable=False),
        sa.Column("huella", sa.String(64), nullable=False),
        sa.Column("revision", sa.Integer(), server_default="1", nullable=False),
        sa.Column("clave_idempotencia", sa.String(80), nullable=False),
        sa.Column(
            "ultimo_run_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("af2_runs.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.Column("orden", sa.Integer(), server_default="0", nullable=False),
        _stamp("created_at"),
        _stamp("updated_at"),
        sa.UniqueConstraint(
            "tenant_id", "user_id", "clave_idempotencia", name="uq_af2_pinned_queries_clave"
        ),
        sa.CheckConstraint("length(huella) = 64", name="ck_af2_pinned_queries_huella"),
        sa.CheckConstraint("revision >= 1", name="ck_af2_pinned_queries_revision"),
    )
    op.create_index(
        "ix_af2_pinned_queries_usuario", "af2_pinned_queries", ["tenant_id", "user_id", "orden"]
    )


def downgrade() -> None:
    op.drop_index("ix_af2_pinned_queries_usuario", table_name="af2_pinned_queries")
    op.drop_table("af2_pinned_queries")
