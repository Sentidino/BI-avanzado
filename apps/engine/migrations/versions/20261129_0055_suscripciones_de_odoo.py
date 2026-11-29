"""suscripciones de Odoo: pedidos marcados, líneas de factura y productos recurrentes

Revision ID: 0055
Revises: 0054
Create Date: 2026-11-29 10:00:00.000000

Solo lectura sobre Odoo (19 y 20). Para separar lo que un cliente factura por suscripción de lo
demás hace falta saber qué pedido de venta es una suscripción, qué línea de factura sale de un
contrato y qué producto es recurrente. Los nombres de campo son los del módulo
`sale_subscription`; donde no esté instalado, las columnas quedan a NULL y el informe lo dice.

Lo ya copiado no tiene estos campos: se reinician los cursores de los tres modelos para que la
siguiente sincronización los vuelva a leer enteros. Es una relectura única.
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0055"
down_revision: str | None = "0054"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

MONEY = sa.Numeric(24, 6)
IDS = postgresql.JSONB(none_as_null=True)

COLUMNS: tuple[tuple[str, str, sa.types.TypeEngine], ...] = (  # type: ignore[type-arg]
    ("product_product", "recurring_invoice", sa.Boolean()),
    ("account_move_line", "subscription_id", sa.BigInteger()),
    ("account_move_line", "sale_line_ids", IDS),
    ("sale_order", "is_subscription", sa.Boolean()),
    ("sale_order", "subscription_state", sa.Text()),
    ("sale_order", "plan_id", sa.BigInteger()),
    ("sale_order", "plan_id_name", sa.Text()),
    ("sale_order", "recurring_monthly", MONEY),
    ("sale_order", "next_invoice_date", sa.Date()),
    ("sale_order", "start_date", sa.Date()),
    ("sale_order", "end_date", sa.Date()),
)
MODELS = "'product.product', 'account.move.line', 'sale.order'"


def upgrade() -> None:
    for table, name, kind in COLUMNS:
        op.add_column(table, sa.Column(name, kind, nullable=True), schema="raw")
    op.create_index(
        "ix_raw_so_suscripcion",
        "sale_order",
        ["tenant_id", "partner_id"],
        schema="raw",
        postgresql_where=sa.text("is_subscription"),
    )
    op.execute(
        "UPDATE sync_state SET cursor_write_date = NULL, drain_id = NULL, null_dates_done = false "
        f"WHERE model IN ({MODELS})"  # noqa: S608
    )


def downgrade() -> None:
    op.drop_index("ix_raw_so_suscripcion", table_name="sale_order", schema="raw")
    for table, name, _ in reversed(COLUMNS):
        op.drop_column(table, name, schema="raw")
