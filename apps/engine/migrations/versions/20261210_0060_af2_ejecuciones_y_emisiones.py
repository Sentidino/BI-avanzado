"""análisis financiero II: ejecuciones con su paquete de resultados y previsiones emitidas

Revision ID: 0060
Revises: 0059
Create Date: 2026-12-10 10:00:00.000000

AF2-01. Dos registros que solo crecen (un trigger impide modificar una fila):

- `af2_runs`: cada ejecución de una plantilla de cálculo, con su paquete de resultados. La
  narración, la gráfica y el panel citan hechos de una ejecución concreta.
- `af2_forecast_issues`: cada previsión tal como se emitió un día, para poder medir después el
  acierto contra el real sin reescribir la historia.
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0060"
down_revision: str | None = "0059"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

IMMUTABLE = ("af2_runs", "af2_forecast_issues")


def _tenant() -> sa.Column:  # type: ignore[type-arg]
    return sa.Column(
        "tenant_id",
        postgresql.UUID(as_uuid=True),
        sa.ForeignKey("tenants.id", ondelete="CASCADE"),
        nullable=False,
    )


def _created() -> sa.Column:  # type: ignore[type-arg]
    return sa.Column(
        "created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
    )


def upgrade() -> None:
    op.create_table(
        "af2_runs",
        sa.Column(
            "id",
            postgresql.UUID(as_uuid=True),
            primary_key=True,
            server_default=sa.text("gen_random_uuid()"),
        ),
        _tenant(),
        sa.Column("empresa_id", sa.BigInteger(), nullable=False),
        sa.Column("plantilla", sa.String(60), nullable=False),
        sa.Column("version_plantilla", sa.String(20), nullable=False),
        sa.Column("parametros", postgresql.JSONB(), nullable=False),
        sa.Column("corte", sa.Date(), nullable=False),
        sa.Column("supuestos_version", sa.String(100), nullable=True),
        sa.Column("estado", sa.String(10), nullable=False),
        sa.Column("codigos", postgresql.JSONB(), nullable=False),
        sa.Column("paquete", postgresql.JSONB(), nullable=False),
        sa.Column("huella", sa.String(64), nullable=False),
        sa.Column(
            "user_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("users.id", ondelete="SET NULL"),
            nullable=True,
        ),
        _created(),
        sa.CheckConstraint("estado IN ('ok', 'partial', 'missing')", name="ck_af2_runs_estado"),
        sa.CheckConstraint("length(huella) = 64", name="ck_af2_runs_huella"),
    )
    op.create_index(
        "ix_af2_runs_plantilla", "af2_runs", ["tenant_id", "empresa_id", "plantilla", "created_at"]
    )
    op.create_table(
        "af2_forecast_issues",
        sa.Column("id", sa.BigInteger(), sa.Identity(), primary_key=True),
        _tenant(),
        sa.Column("empresa_id", sa.BigInteger(), nullable=True),
        sa.Column("kind", sa.String(20), nullable=False),
        sa.Column("key", sa.String(100), nullable=False),
        sa.Column("escenario", sa.String(40), nullable=True),
        sa.Column("corte", sa.Date(), nullable=False),
        sa.Column("grano", sa.String(10), nullable=False),
        sa.Column("horizonte", sa.SmallInteger(), nullable=False),
        sa.Column("metodo", sa.String(60), nullable=True),
        sa.Column("puntos", postgresql.JSONB(), nullable=False),
        sa.Column(
            "detalle", postgresql.JSONB(), server_default=sa.text("'{}'::jsonb"), nullable=False
        ),
        sa.Column("huella", sa.String(64), nullable=False),
        _created(),
        sa.CheckConstraint("kind IN ('serie', 'tesoreria')", name="ck_af2_forecast_issues_kind"),
        sa.CheckConstraint("grano IN ('semana', 'mes')", name="ck_af2_forecast_issues_grano"),
        sa.CheckConstraint("length(huella) = 64", name="ck_af2_forecast_issues_huella"),
    )
    op.create_index(
        "ix_af2_forecast_issues_serie",
        "af2_forecast_issues",
        ["tenant_id", "kind", "key", "corte"],
    )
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
    op.drop_index("ix_af2_forecast_issues_serie", table_name="af2_forecast_issues")
    op.drop_table("af2_forecast_issues")
    op.drop_index("ix_af2_runs_plantilla", table_name="af2_runs")
    op.drop_table("af2_runs")
