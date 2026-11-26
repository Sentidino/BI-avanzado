"""escenarios sobre datos reales: base congelada, escenarios y versiones

Revision ID: 0046
Revises: 0045
Create Date: 2026-11-28 09:00:00.000000

Sentidiño BI+, 06a. Una base congela, para una empresa y una fecha de corte, el histórico mensual
de su cuenta de resultados y su balance de apertura, calculados del libro publicado. La base es
inmutable (un disparador impide modificarla): si cambian los datos, se crea otra. Un escenario
cuelga de una base y tiene versiones numeradas con sus supuestos, el hash de las entradas y los
resultados. Nada de esto toca Odoo ni los datos reales.
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0046"
down_revision: str | None = "0045"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

WHEN = sa.DateTime(timezone=True)


def _tenant() -> sa.Column:  # type: ignore[type-arg]
    return sa.Column(
        "tenant_id",
        postgresql.UUID(as_uuid=True),
        sa.ForeignKey("tenants.id", ondelete="CASCADE"),
        nullable=False,
    )


def _user() -> sa.Column:  # type: ignore[type-arg]
    return sa.Column(
        "creado_por",
        postgresql.UUID(as_uuid=True),
        sa.ForeignKey("users.id", ondelete="SET NULL"),
        nullable=True,
    )


def upgrade() -> None:
    op.create_table(
        "scenario_bases",
        sa.Column("id", sa.BigInteger(), sa.Identity(always=True), primary_key=True),
        _tenant(),
        sa.Column("empresa_id", sa.BigInteger(), nullable=False),
        sa.Column("nombre", sa.String(120), nullable=False),
        sa.Column("corte", sa.Date(), nullable=False),
        sa.Column("moneda", sa.String(3), nullable=True),
        sa.Column("datos", postgresql.JSONB(), nullable=False),
        sa.Column("hash", sa.String(64), nullable=False),
        _user(),
        sa.Column("creado", WHEN, server_default=sa.text("now()"), nullable=False),
        sa.CheckConstraint("length(trim(nombre)) >= 3", name="ck_scenario_bases_nombre"),
    )
    op.create_index("ix_scenario_bases_empresa", "scenario_bases", ["tenant_id", "empresa_id"])
    op.execute(
        "CREATE FUNCTION scenario_bases_inmutable() RETURNS trigger AS $$ "
        "BEGIN RAISE EXCEPTION 'Una base de escenarios es inmutable: crea otra.'; END; "
        "$$ LANGUAGE plpgsql"
    )
    op.execute(
        "CREATE TRIGGER scenario_bases_no_update BEFORE UPDATE ON scenario_bases "
        "FOR EACH ROW EXECUTE FUNCTION scenario_bases_inmutable()"
    )
    op.create_table(
        "scenarios",
        sa.Column("id", sa.BigInteger(), sa.Identity(always=True), primary_key=True),
        _tenant(),
        sa.Column(
            "base_id",
            sa.BigInteger(),
            sa.ForeignKey("scenario_bases.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("nombre", sa.String(120), nullable=False),
        _user(),
        sa.Column("creado", WHEN, server_default=sa.text("now()"), nullable=False),
        sa.CheckConstraint("length(trim(nombre)) >= 3", name="ck_scenarios_nombre"),
    )
    op.create_index("ix_scenarios_base", "scenarios", ["tenant_id", "base_id"])
    op.create_table(
        "scenario_versions",
        sa.Column("id", sa.BigInteger(), sa.Identity(always=True), primary_key=True),
        _tenant(),
        sa.Column(
            "scenario_id",
            sa.BigInteger(),
            sa.ForeignKey("scenarios.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("version", sa.Integer(), nullable=False),
        sa.Column("supuestos", postgresql.JSONB(), nullable=False),
        sa.Column("hash_inputs", sa.String(64), nullable=False),
        sa.Column("modelo_version", sa.String(20), nullable=False),
        sa.Column("horizonte", sa.Integer(), nullable=False),
        sa.Column("resultados", postgresql.JSONB(), nullable=False),
        sa.Column("calculado", WHEN, server_default=sa.text("now()"), nullable=False),
        _user(),
        sa.UniqueConstraint("scenario_id", "version", name="uq_scenario_versions_version"),
        sa.CheckConstraint("version >= 1", name="ck_scenario_versions_version"),
        sa.CheckConstraint("horizonte BETWEEN 1 AND 60", name="ck_scenario_versions_horizonte"),
    )


def downgrade() -> None:
    op.drop_table("scenario_versions")
    op.drop_index("ix_scenarios_base", table_name="scenarios")
    op.drop_table("scenarios")
    op.execute("DROP TRIGGER scenario_bases_no_update ON scenario_bases")
    op.execute("DROP FUNCTION scenario_bases_inmutable()")
    op.drop_index("ix_scenario_bases_empresa", table_name="scenario_bases")
    op.drop_table("scenario_bases")
