"""impuestos, etiquetas fiscales y reparto de Odoo; impuestos y etiquetas de cada apunte

Revision ID: 0040
Revises: 0039
Create Date: 2026-11-26 22:00:00.000000

Sentidiño BI+, 05b-5. Solo lectura sobre Odoo. Los controles fiscales necesitan saber qué
impuesto lleva cada línea, a qué casilla apunta (etiqueta) y cuál es su base; hasta ahora solo
se copiaba el impuesto de las líneas de cuota.

Los apuntes ya copiados no tienen estos campos: se reinicia el cursor de `account.move.line`
para que la siguiente sincronización los vuelva a leer enteros. Es una relectura única.
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0040"
down_revision: str | None = "0039"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

WHEN = sa.DateTime(timezone=True)
MONEY = sa.Numeric(24, 6)
NUMBER = sa.Numeric(28, 12)
IDS = postgresql.JSONB(none_as_null=True)

LINE_COLUMNS: tuple[tuple[str, sa.types.TypeEngine], ...] = (  # type: ignore[type-arg]
    ("tax_ids", IDS),
    ("tax_tag_ids", IDS),
    ("tax_base_amount", MONEY),
    ("tax_group_id", sa.BigInteger()),
    ("tax_repartition_line_id", sa.BigInteger()),
    ("tax_tag_invert", sa.Boolean()),
)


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
        "account_tax_group",
        _c("name", sa.Text()),
        _c("sequence", sa.BigInteger()),
        _c("country_id", sa.BigInteger()),
    )
    _table(
        "account_tax",
        _c("name", sa.Text()),
        _c("description", sa.Text()),
        _c("invoice_label", sa.Text()),
        _c("type_tax_use", sa.Text()),
        _c("tax_scope", sa.Text()),
        _c("amount_type", sa.Text()),
        _c("amount", NUMBER),
        _c("price_include", sa.Boolean()),
        _c("price_include_override", sa.Text()),
        _c("include_base_amount", sa.Boolean()),
        _c("is_base_affected", sa.Boolean()),
        _c("tax_exigibility", sa.Text()),
        _c("tax_group_id", sa.BigInteger()),
        _c("tax_group_id_name", sa.Text()),
        _c("country_id", sa.BigInteger()),
        _c("sequence", sa.BigInteger()),
        _c("active", sa.Boolean()),
    )
    op.create_index(
        "ix_raw_tax_uso", "account_tax", ["tenant_id", "company_id", "type_tax_use"], schema="raw"
    )
    _table(
        "account_account_tag",
        _c("name", sa.Text()),
        _c("applicability", sa.Text()),
        _c("country_id", sa.BigInteger()),
        _c("tax_negate", sa.Boolean()),
        _c("active", sa.Boolean()),
    )
    _table(
        "account_tax_repartition_line",
        _c("tax_id", sa.BigInteger()),
        _c("invoice_tax_id", sa.BigInteger()),
        _c("refund_tax_id", sa.BigInteger()),
        _c("document_type", sa.Text()),
        _c("repartition_type", sa.Text()),
        _c("factor_percent", NUMBER),
        _c("account_id", sa.BigInteger()),
        _c("tag_ids", IDS),
        _c("use_in_tax_closing", sa.Boolean()),
        _c("sequence", sa.BigInteger()),
    )
    op.create_index(
        "ix_raw_tax_reparto", "account_tax_repartition_line", ["tenant_id", "tax_id"], schema="raw"
    )
    for name, kind in LINE_COLUMNS:
        op.add_column("account_move_line", sa.Column(name, kind, nullable=True), schema="raw")
    # Relectura única de los apuntes para rellenar las columnas nuevas.
    op.execute(
        "UPDATE sync_state SET cursor_write_date = NULL, drain_id = NULL, null_dates_done = false "
        "WHERE model = 'account.move.line'"
    )


def downgrade() -> None:
    for name, _ in reversed(LINE_COLUMNS):
        op.drop_column("account_move_line", name, schema="raw")
    op.drop_index("ix_raw_tax_reparto", table_name="account_tax_repartition_line", schema="raw")
    op.drop_table("account_tax_repartition_line", schema="raw")
    op.drop_table("account_account_tag", schema="raw")
    op.drop_index("ix_raw_tax_uso", table_name="account_tax", schema="raw")
    op.drop_table("account_tax", schema="raw")
    op.drop_table("account_tax_group", schema="raw")
    op.execute(
        "DELETE FROM sync_state WHERE model IN ('account.tax', 'account.tax.group', "
        "'account.account.tag', 'account.tax.repartition.line')"
    )
