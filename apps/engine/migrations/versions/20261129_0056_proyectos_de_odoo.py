"""proyectos de Odoo: proyectos, tareas, hitos y actualizaciones; partes de horas y pedidos

Revision ID: 0056
Revises: 0055
Create Date: 2026-11-29 14:00:00.000000

Tablero de rentabilidad de proyecto, PRO-1. Solo lectura sobre Odoo (19 y 20). Se copian los
proyectos con sus tareas, hitos y actualizaciones de estado (módulo `project`), a qué proyecto y
tarea va cada parte de horas (`hr_timesheet`), y qué pedidos de venta y de compra van a cada
proyecto (`sale_project` y reparto analítico). Donde un módulo no esté instalado, su tabla queda
vacía y sus columnas a NULL.

Lo ya copiado no tiene los campos nuevos: se reinician los cursores de apuntes analíticos,
pedidos de venta y sus líneas, y líneas de compra, para una relectura única.
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0056"
down_revision: str | None = "0055"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

WHEN = sa.DateTime(timezone=True)
NUMBER = sa.Numeric(28, 12)
JSON = postgresql.JSONB(none_as_null=True)

NEW_COLUMNS: tuple[tuple[str, str, sa.types.TypeEngine], ...] = (  # type: ignore[type-arg]
    ("account_analytic_line", "project_id", sa.BigInteger()),
    ("account_analytic_line", "task_id", sa.BigInteger()),
    ("account_analytic_line", "employee_id", sa.BigInteger()),
    ("account_analytic_line", "employee_id_name", sa.Text()),
    ("account_analytic_line", "so_line", sa.BigInteger()),
    ("sale_order", "project_id", sa.BigInteger()),
    ("sale_order_line", "project_id", sa.BigInteger()),
    ("sale_order_line", "task_id", sa.BigInteger()),
    ("sale_order_line", "analytic_distribution", JSON),
    ("purchase_order_line", "analytic_distribution", JSON),
)
REREAD = "'account.analytic.line', 'sale.order', 'sale.order.line', 'purchase.order.line'"
NEW_MODELS = "'project.project', 'project.task', 'project.milestone', 'project.update'"


def _table(name: str, *columns: sa.Column) -> None:  # type: ignore[type-arg]
    op.create_table(
        name,
        sa.Column("tenant_id", sa.UUID(), nullable=False),
        sa.Column("odoo_id", sa.BigInteger(), autoincrement=False, nullable=False),
        sa.Column("company_id", sa.BigInteger(), nullable=True),
        sa.Column("create_date", WHEN, nullable=True),
        sa.Column("write_date", WHEN, nullable=True),
        sa.Column("synced_at", WHEN, server_default=sa.text("now()"), nullable=False),
        *columns,
        sa.ForeignKeyConstraint(["tenant_id"], ["tenants.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("tenant_id", "odoo_id"),
        schema="raw",
    )


def _c(name: str, kind: sa.types.TypeEngine) -> sa.Column:  # type: ignore[type-arg]
    return sa.Column(name, kind, nullable=True)


def upgrade() -> None:
    _table(
        "project_project",
        _c("name", sa.Text()),
        _c("active", sa.Boolean()),
        _c("partner_id", sa.BigInteger()),
        _c("partner_id_name", sa.Text()),
        _c("account_id", sa.BigInteger()),
        _c("user_id", sa.BigInteger()),
        _c("user_id_name", sa.Text()),
        _c("date_start", sa.Date()),
        _c("date", sa.Date()),
        _c("stage_id", sa.BigInteger()),
        _c("stage_id_name", sa.Text()),
        _c("last_update_status", sa.Text()),
        _c("last_update_id", sa.BigInteger()),
        _c("allocated_hours", NUMBER),
        _c("sale_line_id", sa.BigInteger()),
        _c("reinvoiced_sale_order_id", sa.BigInteger()),
        _c("is_template", sa.Boolean()),
        _c("allow_timesheets", sa.Boolean()),
        _c("allow_billable", sa.Boolean()),
    )
    op.create_index(
        "ix_raw_project_cuenta", "project_project", ["tenant_id", "account_id"], schema="raw"
    )
    op.create_index(
        "ix_raw_project_cliente", "project_project", ["tenant_id", "partner_id"], schema="raw"
    )
    _table(
        "project_milestone",
        _c("name", sa.Text()),
        _c("project_id", sa.BigInteger()),
        _c("deadline", sa.Date()),
        _c("is_reached", sa.Boolean()),
        _c("reached_date", sa.Date()),
    )
    op.create_index(
        "ix_raw_milestone_proyecto", "project_milestone", ["tenant_id", "project_id"], schema="raw"
    )
    _table(
        "project_task",
        _c("name", sa.Text()),
        _c("active", sa.Boolean()),
        _c("project_id", sa.BigInteger()),
        _c("stage_id", sa.BigInteger()),
        _c("stage_id_name", sa.Text()),
        _c("state", sa.Text()),
        _c("allocated_hours", NUMBER),
        _c("effective_hours", NUMBER),
        _c("remaining_hours", NUMBER),
        _c("total_hours_spent", NUMBER),
        _c("progress", NUMBER),
        _c("overtime", NUMBER),
        _c("date_deadline", WHEN),
        _c("date_end", WHEN),
        _c("partner_id", sa.BigInteger()),
        _c("parent_id", sa.BigInteger()),
        _c("milestone_id", sa.BigInteger()),
        _c("sale_line_id", sa.BigInteger()),
        _c("user_ids", JSON),
    )
    op.create_index(
        "ix_raw_task_proyecto", "project_task", ["tenant_id", "project_id"], schema="raw"
    )
    _table(
        "project_update",
        _c("name", sa.Text()),
        _c("project_id", sa.BigInteger()),
        _c("status", sa.Text()),
        _c("progress", sa.BigInteger()),
        _c("date", sa.Date()),
        _c("user_id", sa.BigInteger()),
        _c("user_id_name", sa.Text()),
    )
    op.create_index(
        "ix_raw_update_proyecto",
        "project_update",
        ["tenant_id", "project_id", "date"],
        schema="raw",
    )
    for table, name, kind in NEW_COLUMNS:
        op.add_column(table, sa.Column(name, kind, nullable=True), schema="raw")
    op.create_index(
        "ix_raw_aal_proyecto",
        "account_analytic_line",
        ["tenant_id", "project_id", "date"],
        schema="raw",
        postgresql_where=sa.text("project_id IS NOT NULL"),
    )
    op.create_index(
        "ix_raw_aal_cuenta",
        "account_analytic_line",
        ["tenant_id", "account_id", "date"],
        schema="raw",
    )
    op.execute(
        "UPDATE sync_state SET cursor_write_date = NULL, drain_id = NULL, null_dates_done = false "
        f"WHERE model IN ({REREAD})"  # noqa: S608
    )


def downgrade() -> None:
    op.drop_index("ix_raw_aal_cuenta", table_name="account_analytic_line", schema="raw")
    op.drop_index("ix_raw_aal_proyecto", table_name="account_analytic_line", schema="raw")
    for table, name, _ in reversed(NEW_COLUMNS):
        op.drop_column(table, name, schema="raw")
    for table in ("project_update", "project_task", "project_milestone", "project_project"):
        op.drop_table(table, schema="raw")
    op.execute(f"DELETE FROM sync_state WHERE model IN ({NEW_MODELS})")  # noqa: S608
