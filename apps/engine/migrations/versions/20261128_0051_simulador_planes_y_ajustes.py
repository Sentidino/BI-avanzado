"""simulador: planes, ajustes y módulos adicionales por usuario

Revision ID: 0051
Revises: 0050
Create Date: 2026-11-28 12:00:00.000000

Primera fase del Simulador de gestión (docs/simulador/00-diseno.md):

- `users.addon_modules`: módulos que se activan **solo usuario a usuario** (decisión S8), aparte de
  los módulos de su rol o de su lista propia. Hoy solo el simulador.
- `sim_settings`: ajustes del módulo por cliente.
- `sim_plans`: planes (cabecera). Privados de quien los crea salvo que se compartan; nunca
  escriben en Odoo. Sus conceptos y escenarios llegan en las fases siguientes, con sus propias tablas.
- `sim_plan_events`: registro de cambios de cada plan (quién, qué y cuándo).
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0051"
down_revision: str | None = "0050"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

SECTORS = "('comercio', 'distribucion', 'fabricacion', 'servicios')"


def _tenant() -> sa.Column:  # type: ignore[type-arg]
    return sa.Column(
        "tenant_id",
        postgresql.UUID(as_uuid=True),
        sa.ForeignKey("tenants.id", ondelete="CASCADE"),
        nullable=False,
    )


def upgrade() -> None:
    op.add_column(
        "users",
        sa.Column(
            "addon_modules",
            postgresql.JSONB(),
            server_default=sa.text("'[]'::jsonb"),
            nullable=False,
        ),
    )

    op.create_table(
        "sim_settings",
        sa.Column(
            "tenant_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("tenants.id", ondelete="CASCADE"),
            primary_key=True,
        ),
        sa.Column("horizonte", sa.SmallInteger(), server_default=sa.text("12"), nullable=False),
        sa.Column("mes_inicio", sa.SmallInteger(), nullable=True),
        sa.Column("sector", sa.String(20), nullable=True),
        sa.Column(
            "compartir_por_defecto", sa.Boolean(), server_default=sa.text("false"), nullable=False
        ),
        sa.Column("ayuda_claude", sa.Boolean(), server_default=sa.text("true"), nullable=False),
        sa.Column(
            "max_escenarios", sa.SmallInteger(), server_default=sa.text("20"), nullable=False
        ),
        sa.Column(
            "actualizado", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.Column(
            "actualizado_por",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("users.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.CheckConstraint("horizonte BETWEEN 1 AND 36", name="ck_sim_settings_horizonte"),
        sa.CheckConstraint(
            "mes_inicio IS NULL OR mes_inicio BETWEEN 1 AND 12", name="ck_sim_settings_mes"
        ),
        sa.CheckConstraint(f"sector IS NULL OR sector IN {SECTORS}", name="ck_sim_settings_sector"),
        sa.CheckConstraint(
            "max_escenarios BETWEEN 1 AND 50", name="ck_sim_settings_max_escenarios"
        ),
    )

    op.create_table(
        "sim_plans",
        sa.Column("id", sa.BigInteger(), sa.Identity(always=True), primary_key=True),
        _tenant(),
        sa.Column(
            "owner_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("users.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.Column("nombre", sa.String(120), nullable=False),
        sa.Column("empresa", sa.Integer(), nullable=True),
        sa.Column("anio", sa.SmallInteger(), nullable=False),
        sa.Column("mes_inicio", sa.SmallInteger(), nullable=False),
        sa.Column("horizonte", sa.SmallInteger(), nullable=False),
        sa.Column("origen", sa.String(10), nullable=False),
        sa.Column("estado", sa.String(12), server_default="borrador", nullable=False),
        sa.Column("compartido", sa.Boolean(), server_default=sa.text("false"), nullable=False),
        sa.Column("revision", sa.Integer(), server_default=sa.text("0"), nullable=False),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.Column(
            "updated_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.CheckConstraint("anio BETWEEN 2000 AND 2100", name="ck_sim_plans_anio"),
        sa.CheckConstraint("mes_inicio BETWEEN 1 AND 12", name="ck_sim_plans_mes"),
        sa.CheckConstraint("horizonte BETWEEN 1 AND 36", name="ck_sim_plans_horizonte"),
        sa.CheckConstraint("origen IN ('odoo', 'cero')", name="ck_sim_plans_origen"),
        sa.CheckConstraint(
            "estado IN ('borrador', 'listo', 'presupuesto')", name="ck_sim_plans_estado"
        ),
        sa.CheckConstraint(
            "origen = 'cero' OR empresa IS NOT NULL", name="ck_sim_plans_empresa_odoo"
        ),
    )
    op.create_index("ix_sim_plans_tenant", "sim_plans", ["tenant_id", "updated_at"])

    op.create_table(
        "sim_plan_events",
        sa.Column("id", sa.BigInteger(), sa.Identity(always=True), primary_key=True),
        _tenant(),
        sa.Column(
            "plan_id",
            sa.BigInteger(),
            sa.ForeignKey("sim_plans.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column(
            "user_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("users.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.Column("accion", sa.String(40), nullable=False),
        sa.Column(
            "detalle", postgresql.JSONB(), server_default=sa.text("'{}'::jsonb"), nullable=False
        ),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
    )
    op.create_index("ix_sim_plan_events_plan", "sim_plan_events", ["plan_id", "id"])


def downgrade() -> None:
    op.drop_index("ix_sim_plan_events_plan", table_name="sim_plan_events")
    op.drop_table("sim_plan_events")
    op.drop_index("ix_sim_plans_tenant", table_name="sim_plans")
    op.drop_table("sim_plans")
    op.drop_table("sim_settings")
    op.drop_column("users", "addon_modules")
