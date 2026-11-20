"""metricas lineas y facturas

Revision ID: 0004
Revises: 0003
Create Date: 2026-11-20 23:07:37.065121
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op


revision: str = '0004'
down_revision: str | None = '0003'
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

FACT_FACTURAS = """
    SELECT m.tenant_id, m.odoo_id AS factura_id, m.name AS numero,
           CASE WHEN m.move_type IN ('out_invoice', 'out_refund') THEN 'venta' ELSE 'compra' END
               AS tipo,
           (m.move_type IN ('out_refund', 'in_refund')) AS rectificativa,
           COALESCE(m.invoice_date, m.date) AS fecha,
           m.date AS fecha_contable,
           COALESCE(m.invoice_date_due, m.invoice_date, m.date) AS vencimiento,
           m.company_id AS empresa_id,
           COALESCE(m.commercial_partner_id, m.partner_id) AS contacto_id,
           m.invoice_user_id AS comercial_id, m.invoice_user_id_name AS comercial,
           m.payment_state AS estado_pago, m.currency_id AS moneda_id,
           -- Odoo firma los importes desde el punto de vista de la empresa: una factura de
           -- compra es negativa. Aquí ventas y compras son positivas, y sus rectificativas
           -- negativas, todo en la moneda de la empresa.
           COALESCE(m.amount_untaxed_signed, 0) * s.signo AS base,
           COALESCE(m.amount_total_signed, 0) * s.signo AS total,
           COALESCE(m.amount_residual_signed, 0) * s.signo AS pendiente
      FROM raw.account_move m
     CROSS JOIN LATERAL (
           SELECT CASE WHEN m.move_type IN ('out_invoice', 'out_refund') THEN 1 ELSE -1 END
                  AS signo) s
     WHERE m.state = 'posted'
       AND m.move_type IN ('out_invoice', 'out_refund', 'in_invoice', 'in_refund')
"""


def upgrade() -> None:
    op.create_table('account_lines',
    sa.Column('tenant_id', sa.UUID(), nullable=False),
    sa.Column('cuenta_id', sa.BigInteger(), autoincrement=False, nullable=False),
    sa.Column('linea', sa.String(length=50), nullable=True),
    sa.Column('origen', sa.String(length=10), server_default='defecto', nullable=False),
    sa.Column('updated_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
    sa.CheckConstraint("origen IN ('defecto', 'manual')", name='ck_account_lines_origen'),
    sa.ForeignKeyConstraint(['tenant_id'], ['tenants.id'], ondelete='CASCADE'),
    sa.PrimaryKeyConstraint('tenant_id', 'cuenta_id')
    )
    op.create_index('ix_account_lines_linea', 'account_lines', ['tenant_id', 'linea'], unique=False)

    op.execute(f"CREATE MATERIALIZED VIEW mart.fact_facturas AS {FACT_FACTURAS} WITH NO DATA")
    op.execute("CREATE UNIQUE INDEX uq_fact_facturas ON mart.fact_facturas (tenant_id, factura_id)")
    op.execute(
        "CREATE INDEX ix_fact_facturas_fecha ON mart.fact_facturas (tenant_id, tipo, fecha)"
    )
    op.execute(
        "CREATE INDEX ix_fact_facturas_contacto "
        "ON mart.fact_facturas (tenant_id, tipo, contacto_id, fecha)"
    )
    op.execute(
        "CREATE INDEX ix_fact_facturas_vencimiento "
        "ON mart.fact_facturas (tenant_id, tipo, vencimiento)"
    )
    # Se rellena ya con lo que haya en raw, para no esperar a la siguiente sincronización.
    op.execute("REFRESH MATERIALIZED VIEW mart.fact_facturas")


def downgrade() -> None:
    op.execute("DROP MATERIALIZED VIEW IF EXISTS mart.fact_facturas")
    op.drop_index('ix_account_lines_linea', table_name='account_lines')
    op.drop_table('account_lines')
