"""registro de ejecuciones de informe

Revision ID: 0048
Revises: 0047
Create Date: 2026-11-29 09:00:00.000000

Sentidiño BI+, 07b. Cada vez que se genera un informe de BI+ queda anotado con qué plantilla, qué
alcance, qué corte de datos, qué versiones de reglas y qué huella tuvo su salida. Es un registro
que solo crece: una fila no se modifica. Una misma salida con el mismo alcance no repite fila.
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0048"
down_revision: str | None = "0047"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "report_runs",
        sa.Column("id", sa.BigInteger(), sa.Identity(), primary_key=True),
        sa.Column(
            "tenant_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("tenants.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("report_slug", sa.String(60), nullable=False),
        sa.Column("plantilla", sa.String(60), nullable=True),
        sa.Column(
            "user_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("users.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.Column("alcance", postgresql.JSONB(), nullable=False),
        sa.Column("corte", sa.String(40), nullable=True),
        sa.Column("sincronizacion_id", sa.Integer(), nullable=True),
        sa.Column("ejecucion_id", sa.Integer(), nullable=True),
        sa.Column("version_catalogo", sa.Integer(), nullable=True),
        sa.Column("version_reglas", sa.String(40), nullable=True),
        sa.Column("huella", sa.String(64), nullable=False),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.UniqueConstraint(
            "tenant_id", "report_slug", "huella", "alcance", name="uq_report_runs_salida"
        ),
        sa.CheckConstraint("length(huella) = 64", name="ck_report_runs_huella"),
    )
    op.create_index("ix_report_runs_informe", "report_runs", ["tenant_id", "report_slug", "id"])
    op.execute(
        "CREATE FUNCTION report_runs_inmutable() RETURNS trigger AS $$ "
        "BEGIN RAISE EXCEPTION 'report_runs no se modifica: es un registro que solo crece'; "
        "END; $$ LANGUAGE plpgsql"
    )
    op.execute(
        "CREATE TRIGGER report_runs_no_update BEFORE UPDATE ON report_runs "
        "FOR EACH ROW EXECUTE FUNCTION report_runs_inmutable()"
    )


def downgrade() -> None:
    op.execute("DROP TRIGGER report_runs_no_update ON report_runs")
    op.execute("DROP FUNCTION report_runs_inmutable()")
    op.drop_index("ix_report_runs_informe", table_name="report_runs")
    op.drop_table("report_runs")
