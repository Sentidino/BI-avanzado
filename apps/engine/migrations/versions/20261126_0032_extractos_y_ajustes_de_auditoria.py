"""apuntes de extracto bancario y ajustes de auditoría por cliente

Revision ID: 0032
Revises: 0031
Create Date: 2026-11-26 09:00:00.000000

Sentidiño BI+, fase 03b. Los controles bancarios de duplicados necesitan los apuntes de extracto
(`account.bank.statement.line`), que hasta ahora no se copiaban. Se copian en solo lectura, sin el
titular ni la cuenta de la contraparte. Cada cliente fija además su materialidad y su marco
contable: las reglas de resultados y bancos ignoran importes por debajo de la materialidad.
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0032"
down_revision: str | None = "0031"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

WHEN = sa.DateTime(timezone=True)


def upgrade() -> None:
    op.create_table(
        "account_bank_statement_line",
        sa.Column("tenant_id", sa.UUID(), nullable=False),
        sa.Column("odoo_id", sa.BigInteger(), autoincrement=False, nullable=False),
        sa.Column("company_id", sa.BigInteger(), nullable=True),
        sa.Column("create_date", WHEN, nullable=True),
        sa.Column("write_date", WHEN, nullable=True),
        sa.Column("synced_at", WHEN, server_default=sa.text("now()"), nullable=False),
        sa.Column("date", sa.Date(), nullable=True),
        sa.Column("amount", sa.Numeric(24, 6), nullable=True),
        sa.Column("payment_ref", sa.Text(), nullable=True),
        sa.Column("journal_id", sa.BigInteger(), nullable=True),
        sa.Column("partner_id", sa.BigInteger(), nullable=True),
        sa.Column("move_id", sa.BigInteger(), nullable=True),
        sa.Column("statement_id", sa.BigInteger(), nullable=True),
        sa.Column("unique_import_id", sa.Text(), nullable=True),
        sa.Column("is_reconciled", sa.Boolean(), nullable=True),
        sa.ForeignKeyConstraint(["tenant_id"], ["tenants.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("tenant_id", "odoo_id"),
        schema="raw",
    )
    op.create_index(
        "ix_raw_bank_line_journal",
        "account_bank_statement_line",
        ["tenant_id", "journal_id", "date"],
        schema="raw",
    )
    op.create_table(
        "audit_settings",
        sa.Column("tenant_id", sa.UUID(), nullable=False),
        sa.Column("materialidad", sa.Numeric(24, 2), nullable=False, server_default="0"),
        sa.Column("marco", sa.String(20), nullable=False, server_default="pgc"),
        sa.Column("actualizado", WHEN, server_default=sa.text("now()"), nullable=False),
        sa.Column("actualizado_por", sa.UUID(), nullable=True),
        sa.CheckConstraint("materialidad >= 0", name="ck_audit_settings_materialidad"),
        sa.CheckConstraint("marco IN ('pgc', 'pgc_pymes', 'niif')", name="ck_audit_settings_marco"),
        sa.ForeignKeyConstraint(["tenant_id"], ["tenants.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["actualizado_por"], ["users.id"], ondelete="SET NULL"),
        sa.PrimaryKeyConstraint("tenant_id"),
    )


def downgrade() -> None:
    op.drop_table("audit_settings")
    op.drop_index("ix_raw_bank_line_journal", table_name="account_bank_statement_line", schema="raw")
    op.drop_table("account_bank_statement_line", schema="raw")
