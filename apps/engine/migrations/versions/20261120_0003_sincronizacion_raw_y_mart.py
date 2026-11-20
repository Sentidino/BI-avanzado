"""sincronizacion raw y mart

Revision ID: 0003
Revises: 0002
Create Date: 2026-11-20 21:46:56.431790
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = '0003'
down_revision: str | None = '0002'
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

# --- Modelo analítico: vistas materializadas del esquema `mart` -------------------------------
# Se refrescan tras cada sincronización (engine/sync/mart.py).

MART_VIEWS = {
    "dim_fecha": """
        SELECT t.id AS tenant_id,
               d::date AS fecha,
               EXTRACT(year FROM d)::int AS anio,
               EXTRACT(quarter FROM d)::int AS trimestre,
               EXTRACT(month FROM d)::int AS mes,
               date_trunc('month', d)::date AS inicio_mes,
               date_trunc('quarter', d)::date AS inicio_trimestre,
               EXTRACT(isoyear FROM d)::int AS anio_iso,
               EXTRACT(week FROM d)::int AS semana_iso,
               EXTRACT(isodow FROM d)::int AS dia_semana,
               -- Ejercicio fiscal: se nombra por el año natural en que termina.
               (EXTRACT(year FROM d)::int
                + CASE WHEN t.fiscal_year_start_month > 1
                            AND EXTRACT(month FROM d) >= t.fiscal_year_start_month
                       THEN 1 ELSE 0 END) AS ejercicio,
               ((EXTRACT(month FROM d)::int - t.fiscal_year_start_month + 12) % 12) + 1
                   AS mes_ejercicio
          FROM tenants t
         CROSS JOIN generate_series('2000-01-01'::date, '2040-12-31'::date, interval '1 day') AS d
    """,
    "dim_empresa": """
        SELECT tenant_id, odoo_id AS empresa_id, name AS nombre,
               currency_id AS moneda_id, currency_id_name AS moneda
          FROM raw.res_company
    """,
    "dim_cuenta": """
        SELECT tenant_id, odoo_id AS cuenta_id, code AS codigo, name AS nombre,
               account_type AS tipo, internal_group AS grupo,
               COALESCE(reconcile, false) AS conciliable,
               (COALESCE(active, true) AND NOT COALESCE(deprecated, false)) AS activa
          FROM raw.account_account
    """,
    "dim_diario": """
        SELECT tenant_id, odoo_id AS diario_id, company_id AS empresa_id, code AS codigo,
               name AS nombre, type AS tipo
          FROM raw.account_journal
    """,
    "dim_cliente": """
        SELECT p.tenant_id, p.odoo_id AS cliente_id, p.name AS nombre, p.vat AS nif,
               COALESCE(p.commercial_partner_id, p.odoo_id) AS cliente_principal_id,
               p.country_id_name AS pais, p.state_id_name AS provincia, p.city AS ciudad,
               p.zip AS codigo_postal, p.user_id AS comercial_id, p.user_id_name AS comercial,
               p.industry_id_name AS sector, COALESCE(p.active, true) AS activo
          FROM raw.res_partner p
         WHERE COALESCE(p.customer_rank, 0) > 0
            OR EXISTS (SELECT 1 FROM raw.sale_order o
                        WHERE o.tenant_id = p.tenant_id AND o.partner_id = p.odoo_id)
            OR EXISTS (SELECT 1 FROM raw.account_move m
                        WHERE m.tenant_id = p.tenant_id AND m.partner_id = p.odoo_id
                          AND m.move_type IN ('out_invoice', 'out_refund'))
    """,
    "dim_proveedor": """
        SELECT p.tenant_id, p.odoo_id AS proveedor_id, p.name AS nombre, p.vat AS nif,
               COALESCE(p.commercial_partner_id, p.odoo_id) AS proveedor_principal_id,
               p.country_id_name AS pais, p.state_id_name AS provincia, p.city AS ciudad,
               COALESCE(p.active, true) AS activo
          FROM raw.res_partner p
         WHERE COALESCE(p.supplier_rank, 0) > 0
            OR EXISTS (SELECT 1 FROM raw.purchase_order o
                        WHERE o.tenant_id = p.tenant_id AND o.partner_id = p.odoo_id)
            OR EXISTS (SELECT 1 FROM raw.account_move m
                        WHERE m.tenant_id = p.tenant_id AND m.partner_id = p.odoo_id
                          AND m.move_type IN ('in_invoice', 'in_refund'))
    """,
    "dim_producto": """
        SELECT p.tenant_id, p.odoo_id AS producto_id, p.name AS nombre,
               p.default_code AS referencia, p.categ_id AS categoria_id,
               c.name AS categoria, c.complete_name AS categoria_completa,
               COALESCE(p.detailed_type, p.type) AS tipo, p.uom_id_name AS unidad,
               p.list_price AS precio_venta, p.standard_price AS coste,
               COALESCE(p.active, true) AS activo
          FROM raw.product_product p
          LEFT JOIN raw.product_category c
                 ON c.tenant_id = p.tenant_id AND c.odoo_id = p.categ_id
    """,
    "dim_analitica": """
        SELECT tenant_id, odoo_id AS analitica_id, company_id AS empresa_id, code AS codigo,
               name AS nombre, plan_id, plan_id_name AS plan, COALESCE(active, true) AS activa
          FROM raw.account_analytic_account
    """,
    # Solo los apuntes contabilizados entran en las métricas.
    "fact_asientos": """
        SELECT l.tenant_id, l.odoo_id AS apunte_id, l.move_id AS asiento_id,
               l.move_name AS asiento, m.move_type AS tipo_asiento, l.date AS fecha,
               l.company_id AS empresa_id, l.account_id AS cuenta_id, l.journal_id AS diario_id,
               l.partner_id AS contacto_id, l.product_id AS producto_id,
               COALESCE(l.debit, 0) AS debe, COALESCE(l.credit, 0) AS haber,
               COALESCE(l.balance, COALESCE(l.debit, 0) - COALESCE(l.credit, 0)) AS saldo,
               l.company_currency_id AS moneda_empresa_id,
               l.amount_currency AS importe_moneda, l.currency_id AS moneda_id,
               l.amount_residual AS pendiente, l.date_maturity AS vencimiento,
               l.quantity AS cantidad, l.name AS concepto, l.ref AS referencia,
               l.analytic_distribution AS distribucion_analitica,
               COALESCE(l.reconciled, false) AS conciliado
          FROM raw.account_move_line l
          LEFT JOIN raw.account_move m ON m.tenant_id = l.tenant_id AND m.odoo_id = l.move_id
         WHERE l.parent_state = 'posted'
           AND COALESCE(l.display_type, '') NOT IN ('line_section', 'line_note')
    """,
    # Los borradores se guardan aparte y no cuentan en ningún informe.
    "fact_asientos_borrador": """
        SELECT l.tenant_id, l.odoo_id AS apunte_id, l.move_id AS asiento_id,
               l.move_name AS asiento, m.move_type AS tipo_asiento, l.date AS fecha,
               l.company_id AS empresa_id, l.account_id AS cuenta_id, l.journal_id AS diario_id,
               l.partner_id AS contacto_id, l.product_id AS producto_id,
               COALESCE(l.debit, 0) AS debe, COALESCE(l.credit, 0) AS haber,
               COALESCE(l.balance, COALESCE(l.debit, 0) - COALESCE(l.credit, 0)) AS saldo,
               l.name AS concepto
          FROM raw.account_move_line l
          LEFT JOIN raw.account_move m ON m.tenant_id = l.tenant_id AND m.odoo_id = l.move_id
         WHERE l.parent_state = 'draft'
           AND COALESCE(l.display_type, '') NOT IN ('line_section', 'line_note')
    """,
    "fact_ventas": """
        SELECT l.tenant_id, l.odoo_id AS linea_id, l.order_id AS pedido_id, o.name AS pedido,
               o.state AS estado, (o.date_order AT TIME ZONE 'UTC')::date AS fecha,
               COALESCE(l.company_id, o.company_id) AS empresa_id, o.partner_id AS cliente_id,
               l.product_id AS producto_id, o.user_id AS comercial_id,
               o.user_id_name AS comercial, o.team_id_name AS equipo,
               COALESCE(l.product_uom_qty, 0) AS cantidad,
               COALESCE(l.qty_delivered, 0) AS cantidad_entregada,
               COALESCE(l.qty_invoiced, 0) AS cantidad_facturada,
               l.price_unit AS precio_unitario, l.discount AS descuento,
               COALESCE(l.price_subtotal, 0) AS base, COALESCE(l.price_total, 0) AS total,
               o.currency_id AS moneda_id,
               -- En moneda de la empresa, con el tipo de cambio del propio pedido.
               COALESCE(l.price_subtotal, 0) / COALESCE(NULLIF(o.currency_rate, 0), 1)
                   AS base_empresa,
               l.purchase_price AS coste_unitario, l.margin AS margen
          FROM raw.sale_order_line l
          JOIN raw.sale_order o ON o.tenant_id = l.tenant_id AND o.odoo_id = l.order_id
         WHERE COALESCE(l.display_type, '') = ''
    """,
    "fact_compras": """
        SELECT l.tenant_id, l.odoo_id AS linea_id, l.order_id AS pedido_id, o.name AS pedido,
               o.state AS estado, (o.date_order AT TIME ZONE 'UTC')::date AS fecha,
               COALESCE(l.company_id, o.company_id) AS empresa_id, o.partner_id AS proveedor_id,
               l.product_id AS producto_id, o.user_id_name AS comprador,
               COALESCE(l.product_qty, 0) AS cantidad,
               COALESCE(l.qty_received, 0) AS cantidad_recibida,
               COALESCE(l.qty_invoiced, 0) AS cantidad_facturada,
               l.price_unit AS precio_unitario,
               COALESCE(l.price_subtotal, 0) AS base, COALESCE(l.price_total, 0) AS total,
               o.currency_id AS moneda_id,
               COALESCE(l.price_subtotal, 0) / COALESCE(NULLIF(o.currency_rate, 0), 1)
                   AS base_empresa
          FROM raw.purchase_order_line l
          JOIN raw.purchase_order o ON o.tenant_id = l.tenant_id AND o.odoo_id = l.order_id
         WHERE COALESCE(l.display_type, '') = ''
    """,
    "fact_stock": """
        SELECT tenant_id, odoo_id AS existencia_id, company_id AS empresa_id,
               product_id AS producto_id, location_id AS ubicacion_id,
               location_id_name AS ubicacion, lot_id_name AS lote,
               COALESCE(quantity, 0) AS cantidad, COALESCE(reserved_quantity, 0) AS reservada,
               COALESCE(value, 0) AS valor, in_date AS fecha_entrada
          FROM raw.stock_quant
    """,
    "fact_oportunidades": """
        SELECT tenant_id, odoo_id AS oportunidad_id, name AS nombre, company_id AS empresa_id,
               partner_id AS cliente_id, user_id AS comercial_id, user_id_name AS comercial,
               team_id_name AS equipo, stage_id AS etapa_id, stage_id_name AS etapa,
               COALESCE(probability, 0) AS probabilidad,
               COALESCE(expected_revenue, 0) AS ingreso_esperado,
               COALESCE(prorated_revenue, 0) AS ingreso_ponderado,
               (create_date AT TIME ZONE 'UTC')::date AS fecha_creacion,
               (date_closed AT TIME ZONE 'UTC')::date AS fecha_cierre,
               date_deadline AS fecha_prevista, won_status AS resultado,
               lost_reason_id_name AS motivo_perdida, COALESCE(active, true) AS activa
          FROM raw.crm_lead
         WHERE type = 'opportunity'
    """,
    # Agregado mensual: con él cualquier pantalla responde rápido con millones de apuntes.
    "agg_asientos_mes": """
        SELECT tenant_id, empresa_id, cuenta_id, diario_id,
               date_trunc('month', fecha)::date AS mes,
               SUM(debe) AS debe, SUM(haber) AS haber, SUM(saldo) AS saldo,
               COUNT(*) AS apuntes
          FROM mart.fact_asientos
         GROUP BY tenant_id, empresa_id, cuenta_id, diario_id, date_trunc('month', fecha)
    """,
}

# Índices según los filtros habituales de los informes.
MART_INDEXES = [
    "CREATE UNIQUE INDEX uq_dim_fecha ON mart.dim_fecha (tenant_id, fecha)",
    "CREATE UNIQUE INDEX uq_dim_empresa ON mart.dim_empresa (tenant_id, empresa_id)",
    "CREATE UNIQUE INDEX uq_dim_cuenta ON mart.dim_cuenta (tenant_id, cuenta_id)",
    "CREATE UNIQUE INDEX uq_dim_diario ON mart.dim_diario (tenant_id, diario_id)",
    "CREATE UNIQUE INDEX uq_dim_cliente ON mart.dim_cliente (tenant_id, cliente_id)",
    "CREATE UNIQUE INDEX uq_dim_proveedor ON mart.dim_proveedor (tenant_id, proveedor_id)",
    "CREATE UNIQUE INDEX uq_dim_producto ON mart.dim_producto (tenant_id, producto_id)",
    "CREATE UNIQUE INDEX uq_dim_analitica ON mart.dim_analitica (tenant_id, analitica_id)",
    "CREATE UNIQUE INDEX uq_fact_asientos ON mart.fact_asientos (tenant_id, apunte_id)",
    "CREATE INDEX ix_fact_asientos_fecha ON mart.fact_asientos (tenant_id, empresa_id, fecha)",
    "CREATE INDEX ix_fact_asientos_cuenta ON mart.fact_asientos (tenant_id, cuenta_id, fecha)",
    "CREATE INDEX ix_fact_asientos_contacto ON mart.fact_asientos (tenant_id, contacto_id, fecha)",
    "CREATE INDEX ix_fact_asientos_asiento ON mart.fact_asientos (tenant_id, asiento_id)",
    "CREATE UNIQUE INDEX uq_fact_asientos_borrador "
    "ON mart.fact_asientos_borrador (tenant_id, apunte_id)",
    "CREATE UNIQUE INDEX uq_fact_ventas ON mart.fact_ventas (tenant_id, linea_id)",
    "CREATE INDEX ix_fact_ventas_fecha ON mart.fact_ventas (tenant_id, empresa_id, fecha)",
    "CREATE INDEX ix_fact_ventas_cliente ON mart.fact_ventas (tenant_id, cliente_id, fecha)",
    "CREATE INDEX ix_fact_ventas_producto ON mart.fact_ventas (tenant_id, producto_id, fecha)",
    "CREATE UNIQUE INDEX uq_fact_compras ON mart.fact_compras (tenant_id, linea_id)",
    "CREATE INDEX ix_fact_compras_fecha ON mart.fact_compras (tenant_id, empresa_id, fecha)",
    "CREATE INDEX ix_fact_compras_proveedor ON mart.fact_compras (tenant_id, proveedor_id, fecha)",
    "CREATE UNIQUE INDEX uq_fact_stock ON mart.fact_stock (tenant_id, existencia_id)",
    "CREATE INDEX ix_fact_stock_producto ON mart.fact_stock (tenant_id, producto_id)",
    "CREATE UNIQUE INDEX uq_fact_oportunidades "
    "ON mart.fact_oportunidades (tenant_id, oportunidad_id)",
    "CREATE INDEX ix_fact_oportunidades_fecha "
    "ON mart.fact_oportunidades (tenant_id, empresa_id, fecha_creacion)",
    "CREATE UNIQUE INDEX uq_agg_asientos_mes "
    "ON mart.agg_asientos_mes (tenant_id, empresa_id, cuenta_id, diario_id, mes)",
    "CREATE INDEX ix_agg_asientos_mes_periodo ON mart.agg_asientos_mes (tenant_id, empresa_id, mes)",
    "CREATE INDEX ix_agg_asientos_mes_cuenta ON mart.agg_asientos_mes (tenant_id, cuenta_id, mes)",
]


def upgrade() -> None:
    op.execute("CREATE SCHEMA IF NOT EXISTS raw")
    op.execute("CREATE SCHEMA IF NOT EXISTS mart")
    op.create_table('account_account',
    sa.Column('tenant_id', sa.UUID(), nullable=False),
    sa.Column('odoo_id', sa.BigInteger(), autoincrement=False, nullable=False),
    sa.Column('company_id', sa.BigInteger(), nullable=True),
    sa.Column('create_date', sa.DateTime(timezone=True), nullable=True),
    sa.Column('write_date', sa.DateTime(timezone=True), nullable=True),
    sa.Column('synced_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
    sa.Column('code', sa.Text(), nullable=True),
    sa.Column('name', sa.Text(), nullable=True),
    sa.Column('account_type', sa.Text(), nullable=True),
    sa.Column('internal_group', sa.Text(), nullable=True),
    sa.Column('reconcile', sa.Boolean(), nullable=True),
    sa.Column('currency_id', sa.BigInteger(), nullable=True),
    sa.Column('active', sa.Boolean(), nullable=True),
    sa.Column('deprecated', sa.Boolean(), nullable=True),
    sa.ForeignKeyConstraint(['tenant_id'], ['tenants.id'], ondelete='CASCADE'),
    sa.PrimaryKeyConstraint('tenant_id', 'odoo_id'),
    schema='raw'
    )
    op.create_table('account_analytic_account',
    sa.Column('tenant_id', sa.UUID(), nullable=False),
    sa.Column('odoo_id', sa.BigInteger(), autoincrement=False, nullable=False),
    sa.Column('company_id', sa.BigInteger(), nullable=True),
    sa.Column('create_date', sa.DateTime(timezone=True), nullable=True),
    sa.Column('write_date', sa.DateTime(timezone=True), nullable=True),
    sa.Column('synced_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
    sa.Column('name', sa.Text(), nullable=True),
    sa.Column('code', sa.Text(), nullable=True),
    sa.Column('plan_id', sa.BigInteger(), nullable=True),
    sa.Column('plan_id_name', sa.Text(), nullable=True),
    sa.Column('partner_id', sa.BigInteger(), nullable=True),
    sa.Column('active', sa.Boolean(), nullable=True),
    sa.ForeignKeyConstraint(['tenant_id'], ['tenants.id'], ondelete='CASCADE'),
    sa.PrimaryKeyConstraint('tenant_id', 'odoo_id'),
    schema='raw'
    )
    op.create_table('account_analytic_line',
    sa.Column('tenant_id', sa.UUID(), nullable=False),
    sa.Column('odoo_id', sa.BigInteger(), autoincrement=False, nullable=False),
    sa.Column('company_id', sa.BigInteger(), nullable=True),
    sa.Column('create_date', sa.DateTime(timezone=True), nullable=True),
    sa.Column('write_date', sa.DateTime(timezone=True), nullable=True),
    sa.Column('synced_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
    sa.Column('name', sa.Text(), nullable=True),
    sa.Column('date', sa.Date(), nullable=True),
    sa.Column('amount', sa.Numeric(precision=24, scale=6), nullable=True),
    sa.Column('unit_amount', sa.Numeric(precision=28, scale=12), nullable=True),
    sa.Column('account_id', sa.BigInteger(), nullable=True),
    sa.Column('partner_id', sa.BigInteger(), nullable=True),
    sa.Column('general_account_id', sa.BigInteger(), nullable=True),
    sa.Column('move_line_id', sa.BigInteger(), nullable=True),
    sa.Column('product_id', sa.BigInteger(), nullable=True),
    sa.Column('currency_id', sa.BigInteger(), nullable=True),
    sa.Column('category', sa.Text(), nullable=True),
    sa.ForeignKeyConstraint(['tenant_id'], ['tenants.id'], ondelete='CASCADE'),
    sa.PrimaryKeyConstraint('tenant_id', 'odoo_id'),
    schema='raw'
    )
    op.create_table('account_journal',
    sa.Column('tenant_id', sa.UUID(), nullable=False),
    sa.Column('odoo_id', sa.BigInteger(), autoincrement=False, nullable=False),
    sa.Column('company_id', sa.BigInteger(), nullable=True),
    sa.Column('create_date', sa.DateTime(timezone=True), nullable=True),
    sa.Column('write_date', sa.DateTime(timezone=True), nullable=True),
    sa.Column('synced_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
    sa.Column('name', sa.Text(), nullable=True),
    sa.Column('code', sa.Text(), nullable=True),
    sa.Column('type', sa.Text(), nullable=True),
    sa.Column('currency_id', sa.BigInteger(), nullable=True),
    sa.Column('active', sa.Boolean(), nullable=True),
    sa.ForeignKeyConstraint(['tenant_id'], ['tenants.id'], ondelete='CASCADE'),
    sa.PrimaryKeyConstraint('tenant_id', 'odoo_id'),
    schema='raw'
    )
    op.create_table('account_move',
    sa.Column('tenant_id', sa.UUID(), nullable=False),
    sa.Column('odoo_id', sa.BigInteger(), autoincrement=False, nullable=False),
    sa.Column('company_id', sa.BigInteger(), nullable=True),
    sa.Column('create_date', sa.DateTime(timezone=True), nullable=True),
    sa.Column('write_date', sa.DateTime(timezone=True), nullable=True),
    sa.Column('synced_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
    sa.Column('name', sa.Text(), nullable=True),
    sa.Column('move_type', sa.Text(), nullable=True),
    sa.Column('state', sa.Text(), nullable=True),
    sa.Column('date', sa.Date(), nullable=True),
    sa.Column('invoice_date', sa.Date(), nullable=True),
    sa.Column('invoice_date_due', sa.Date(), nullable=True),
    sa.Column('partner_id', sa.BigInteger(), nullable=True),
    sa.Column('commercial_partner_id', sa.BigInteger(), nullable=True),
    sa.Column('journal_id', sa.BigInteger(), nullable=True),
    sa.Column('currency_id', sa.BigInteger(), nullable=True),
    sa.Column('amount_untaxed', sa.Numeric(precision=24, scale=6), nullable=True),
    sa.Column('amount_tax', sa.Numeric(precision=24, scale=6), nullable=True),
    sa.Column('amount_total', sa.Numeric(precision=24, scale=6), nullable=True),
    sa.Column('amount_residual', sa.Numeric(precision=24, scale=6), nullable=True),
    sa.Column('amount_untaxed_signed', sa.Numeric(precision=24, scale=6), nullable=True),
    sa.Column('amount_total_signed', sa.Numeric(precision=24, scale=6), nullable=True),
    sa.Column('amount_residual_signed', sa.Numeric(precision=24, scale=6), nullable=True),
    sa.Column('payment_state', sa.Text(), nullable=True),
    sa.Column('invoice_user_id', sa.BigInteger(), nullable=True),
    sa.Column('invoice_user_id_name', sa.Text(), nullable=True),
    sa.Column('team_id', sa.BigInteger(), nullable=True),
    sa.Column('team_id_name', sa.Text(), nullable=True),
    sa.Column('invoice_payment_term_id', sa.BigInteger(), nullable=True),
    sa.Column('invoice_payment_term_id_name', sa.Text(), nullable=True),
    sa.Column('ref', sa.Text(), nullable=True),
    sa.Column('invoice_origin', sa.Text(), nullable=True),
    sa.Column('reversed_entry_id', sa.BigInteger(), nullable=True),
    sa.ForeignKeyConstraint(['tenant_id'], ['tenants.id'], ondelete='CASCADE'),
    sa.PrimaryKeyConstraint('tenant_id', 'odoo_id'),
    schema='raw'
    )
    op.create_index('ix_raw_am_fecha', 'account_move', ['tenant_id', 'company_id', 'date'], unique=False, schema='raw')
    op.create_table('account_move_line',
    sa.Column('tenant_id', sa.UUID(), nullable=False),
    sa.Column('odoo_id', sa.BigInteger(), autoincrement=False, nullable=False),
    sa.Column('company_id', sa.BigInteger(), nullable=True),
    sa.Column('create_date', sa.DateTime(timezone=True), nullable=True),
    sa.Column('write_date', sa.DateTime(timezone=True), nullable=True),
    sa.Column('synced_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
    sa.Column('move_id', sa.BigInteger(), nullable=True),
    sa.Column('move_name', sa.Text(), nullable=True),
    sa.Column('date', sa.Date(), nullable=True),
    sa.Column('parent_state', sa.Text(), nullable=True),
    sa.Column('account_id', sa.BigInteger(), nullable=True),
    sa.Column('partner_id', sa.BigInteger(), nullable=True),
    sa.Column('journal_id', sa.BigInteger(), nullable=True),
    sa.Column('currency_id', sa.BigInteger(), nullable=True),
    sa.Column('company_currency_id', sa.BigInteger(), nullable=True),
    sa.Column('debit', sa.Numeric(precision=24, scale=6), nullable=True),
    sa.Column('credit', sa.Numeric(precision=24, scale=6), nullable=True),
    sa.Column('balance', sa.Numeric(precision=24, scale=6), nullable=True),
    sa.Column('amount_currency', sa.Numeric(precision=24, scale=6), nullable=True),
    sa.Column('amount_residual', sa.Numeric(precision=24, scale=6), nullable=True),
    sa.Column('amount_residual_currency', sa.Numeric(precision=24, scale=6), nullable=True),
    sa.Column('name', sa.Text(), nullable=True),
    sa.Column('ref', sa.Text(), nullable=True),
    sa.Column('product_id', sa.BigInteger(), nullable=True),
    sa.Column('quantity', sa.Numeric(precision=28, scale=12), nullable=True),
    sa.Column('price_unit', sa.Numeric(precision=24, scale=6), nullable=True),
    sa.Column('price_subtotal', sa.Numeric(precision=24, scale=6), nullable=True),
    sa.Column('price_total', sa.Numeric(precision=24, scale=6), nullable=True),
    sa.Column('discount', sa.Numeric(precision=28, scale=12), nullable=True),
    sa.Column('date_maturity', sa.Date(), nullable=True),
    sa.Column('display_type', sa.Text(), nullable=True),
    sa.Column('analytic_distribution', postgresql.JSONB(astext_type=sa.Text()), nullable=True),
    sa.Column('tax_line_id', sa.BigInteger(), nullable=True),
    sa.Column('reconciled', sa.Boolean(), nullable=True),
    sa.Column('full_reconcile_id', sa.BigInteger(), nullable=True),
    sa.Column('matching_number', sa.Text(), nullable=True),
    sa.ForeignKeyConstraint(['tenant_id'], ['tenants.id'], ondelete='CASCADE'),
    sa.PrimaryKeyConstraint('tenant_id', 'odoo_id'),
    schema='raw'
    )
    op.create_index('ix_raw_aml_asiento', 'account_move_line', ['tenant_id', 'move_id'], unique=False, schema='raw')
    op.create_index('ix_raw_aml_contacto', 'account_move_line', ['tenant_id', 'partner_id'], unique=False, schema='raw')
    op.create_index('ix_raw_aml_cuenta', 'account_move_line', ['tenant_id', 'account_id', 'date'], unique=False, schema='raw')
    op.create_index('ix_raw_aml_fecha', 'account_move_line', ['tenant_id', 'company_id', 'date'], unique=False, schema='raw')
    op.create_table('crm_lead',
    sa.Column('tenant_id', sa.UUID(), nullable=False),
    sa.Column('odoo_id', sa.BigInteger(), autoincrement=False, nullable=False),
    sa.Column('company_id', sa.BigInteger(), nullable=True),
    sa.Column('create_date', sa.DateTime(timezone=True), nullable=True),
    sa.Column('write_date', sa.DateTime(timezone=True), nullable=True),
    sa.Column('synced_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
    sa.Column('name', sa.Text(), nullable=True),
    sa.Column('type', sa.Text(), nullable=True),
    sa.Column('stage_id', sa.BigInteger(), nullable=True),
    sa.Column('stage_id_name', sa.Text(), nullable=True),
    sa.Column('probability', sa.Numeric(precision=28, scale=12), nullable=True),
    sa.Column('expected_revenue', sa.Numeric(precision=24, scale=6), nullable=True),
    sa.Column('prorated_revenue', sa.Numeric(precision=24, scale=6), nullable=True),
    sa.Column('partner_id', sa.BigInteger(), nullable=True),
    sa.Column('user_id', sa.BigInteger(), nullable=True),
    sa.Column('user_id_name', sa.Text(), nullable=True),
    sa.Column('team_id', sa.BigInteger(), nullable=True),
    sa.Column('team_id_name', sa.Text(), nullable=True),
    sa.Column('active', sa.Boolean(), nullable=True),
    sa.Column('priority', sa.Text(), nullable=True),
    sa.Column('date_open', sa.DateTime(timezone=True), nullable=True),
    sa.Column('date_closed', sa.DateTime(timezone=True), nullable=True),
    sa.Column('date_deadline', sa.Date(), nullable=True),
    sa.Column('won_status', sa.Text(), nullable=True),
    sa.Column('lost_reason_id', sa.BigInteger(), nullable=True),
    sa.Column('lost_reason_id_name', sa.Text(), nullable=True),
    sa.ForeignKeyConstraint(['tenant_id'], ['tenants.id'], ondelete='CASCADE'),
    sa.PrimaryKeyConstraint('tenant_id', 'odoo_id'),
    schema='raw'
    )
    op.create_table('product_category',
    sa.Column('tenant_id', sa.UUID(), nullable=False),
    sa.Column('odoo_id', sa.BigInteger(), autoincrement=False, nullable=False),
    sa.Column('company_id', sa.BigInteger(), nullable=True),
    sa.Column('create_date', sa.DateTime(timezone=True), nullable=True),
    sa.Column('write_date', sa.DateTime(timezone=True), nullable=True),
    sa.Column('synced_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
    sa.Column('name', sa.Text(), nullable=True),
    sa.Column('complete_name', sa.Text(), nullable=True),
    sa.Column('parent_id', sa.BigInteger(), nullable=True),
    sa.ForeignKeyConstraint(['tenant_id'], ['tenants.id'], ondelete='CASCADE'),
    sa.PrimaryKeyConstraint('tenant_id', 'odoo_id'),
    schema='raw'
    )
    op.create_table('product_product',
    sa.Column('tenant_id', sa.UUID(), nullable=False),
    sa.Column('odoo_id', sa.BigInteger(), autoincrement=False, nullable=False),
    sa.Column('company_id', sa.BigInteger(), nullable=True),
    sa.Column('create_date', sa.DateTime(timezone=True), nullable=True),
    sa.Column('write_date', sa.DateTime(timezone=True), nullable=True),
    sa.Column('synced_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
    sa.Column('name', sa.Text(), nullable=True),
    sa.Column('default_code', sa.Text(), nullable=True),
    sa.Column('categ_id', sa.BigInteger(), nullable=True),
    sa.Column('product_tmpl_id', sa.BigInteger(), nullable=True),
    sa.Column('type', sa.Text(), nullable=True),
    sa.Column('detailed_type', sa.Text(), nullable=True),
    sa.Column('list_price', sa.Numeric(precision=24, scale=6), nullable=True),
    sa.Column('standard_price', sa.Numeric(precision=24, scale=6), nullable=True),
    sa.Column('uom_id', sa.BigInteger(), nullable=True),
    sa.Column('uom_id_name', sa.Text(), nullable=True),
    sa.Column('active', sa.Boolean(), nullable=True),
    sa.ForeignKeyConstraint(['tenant_id'], ['tenants.id'], ondelete='CASCADE'),
    sa.PrimaryKeyConstraint('tenant_id', 'odoo_id'),
    schema='raw'
    )
    op.create_table('purchase_order',
    sa.Column('tenant_id', sa.UUID(), nullable=False),
    sa.Column('odoo_id', sa.BigInteger(), autoincrement=False, nullable=False),
    sa.Column('company_id', sa.BigInteger(), nullable=True),
    sa.Column('create_date', sa.DateTime(timezone=True), nullable=True),
    sa.Column('write_date', sa.DateTime(timezone=True), nullable=True),
    sa.Column('synced_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
    sa.Column('name', sa.Text(), nullable=True),
    sa.Column('state', sa.Text(), nullable=True),
    sa.Column('date_order', sa.DateTime(timezone=True), nullable=True),
    sa.Column('date_approve', sa.DateTime(timezone=True), nullable=True),
    sa.Column('date_planned', sa.DateTime(timezone=True), nullable=True),
    sa.Column('partner_id', sa.BigInteger(), nullable=True),
    sa.Column('user_id', sa.BigInteger(), nullable=True),
    sa.Column('user_id_name', sa.Text(), nullable=True),
    sa.Column('currency_id', sa.BigInteger(), nullable=True),
    sa.Column('currency_rate', sa.Numeric(precision=28, scale=12), nullable=True),
    sa.Column('amount_untaxed', sa.Numeric(precision=24, scale=6), nullable=True),
    sa.Column('amount_tax', sa.Numeric(precision=24, scale=6), nullable=True),
    sa.Column('amount_total', sa.Numeric(precision=24, scale=6), nullable=True),
    sa.Column('invoice_status', sa.Text(), nullable=True),
    sa.ForeignKeyConstraint(['tenant_id'], ['tenants.id'], ondelete='CASCADE'),
    sa.PrimaryKeyConstraint('tenant_id', 'odoo_id'),
    schema='raw'
    )
    op.create_table('purchase_order_line',
    sa.Column('tenant_id', sa.UUID(), nullable=False),
    sa.Column('odoo_id', sa.BigInteger(), autoincrement=False, nullable=False),
    sa.Column('company_id', sa.BigInteger(), nullable=True),
    sa.Column('create_date', sa.DateTime(timezone=True), nullable=True),
    sa.Column('write_date', sa.DateTime(timezone=True), nullable=True),
    sa.Column('synced_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
    sa.Column('order_id', sa.BigInteger(), nullable=True),
    sa.Column('product_id', sa.BigInteger(), nullable=True),
    sa.Column('name', sa.Text(), nullable=True),
    sa.Column('product_qty', sa.Numeric(precision=28, scale=12), nullable=True),
    sa.Column('qty_received', sa.Numeric(precision=28, scale=12), nullable=True),
    sa.Column('qty_invoiced', sa.Numeric(precision=28, scale=12), nullable=True),
    sa.Column('price_unit', sa.Numeric(precision=24, scale=6), nullable=True),
    sa.Column('price_subtotal', sa.Numeric(precision=24, scale=6), nullable=True),
    sa.Column('price_total', sa.Numeric(precision=24, scale=6), nullable=True),
    sa.Column('date_planned', sa.DateTime(timezone=True), nullable=True),
    sa.Column('state', sa.Text(), nullable=True),
    sa.Column('currency_id', sa.BigInteger(), nullable=True),
    sa.Column('partner_id', sa.BigInteger(), nullable=True),
    sa.Column('display_type', sa.Text(), nullable=True),
    sa.ForeignKeyConstraint(['tenant_id'], ['tenants.id'], ondelete='CASCADE'),
    sa.PrimaryKeyConstraint('tenant_id', 'odoo_id'),
    schema='raw'
    )
    op.create_index('ix_raw_pol_pedido', 'purchase_order_line', ['tenant_id', 'order_id'], unique=False, schema='raw')
    op.create_table('res_company',
    sa.Column('tenant_id', sa.UUID(), nullable=False),
    sa.Column('odoo_id', sa.BigInteger(), autoincrement=False, nullable=False),
    sa.Column('company_id', sa.BigInteger(), nullable=True),
    sa.Column('create_date', sa.DateTime(timezone=True), nullable=True),
    sa.Column('write_date', sa.DateTime(timezone=True), nullable=True),
    sa.Column('synced_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
    sa.Column('name', sa.Text(), nullable=True),
    sa.Column('currency_id', sa.BigInteger(), nullable=True),
    sa.Column('currency_id_name', sa.Text(), nullable=True),
    sa.Column('partner_id', sa.BigInteger(), nullable=True),
    sa.Column('fiscalyear_last_day', sa.BigInteger(), nullable=True),
    sa.Column('fiscalyear_last_month', sa.Text(), nullable=True),
    sa.ForeignKeyConstraint(['tenant_id'], ['tenants.id'], ondelete='CASCADE'),
    sa.PrimaryKeyConstraint('tenant_id', 'odoo_id'),
    schema='raw'
    )
    op.create_table('res_currency',
    sa.Column('tenant_id', sa.UUID(), nullable=False),
    sa.Column('odoo_id', sa.BigInteger(), autoincrement=False, nullable=False),
    sa.Column('company_id', sa.BigInteger(), nullable=True),
    sa.Column('create_date', sa.DateTime(timezone=True), nullable=True),
    sa.Column('write_date', sa.DateTime(timezone=True), nullable=True),
    sa.Column('synced_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
    sa.Column('name', sa.Text(), nullable=True),
    sa.Column('symbol', sa.Text(), nullable=True),
    sa.Column('decimal_places', sa.BigInteger(), nullable=True),
    sa.Column('rounding', sa.Numeric(precision=28, scale=12), nullable=True),
    sa.Column('active', sa.Boolean(), nullable=True),
    sa.ForeignKeyConstraint(['tenant_id'], ['tenants.id'], ondelete='CASCADE'),
    sa.PrimaryKeyConstraint('tenant_id', 'odoo_id'),
    schema='raw'
    )
    op.create_table('res_currency_rate',
    sa.Column('tenant_id', sa.UUID(), nullable=False),
    sa.Column('odoo_id', sa.BigInteger(), autoincrement=False, nullable=False),
    sa.Column('company_id', sa.BigInteger(), nullable=True),
    sa.Column('create_date', sa.DateTime(timezone=True), nullable=True),
    sa.Column('write_date', sa.DateTime(timezone=True), nullable=True),
    sa.Column('synced_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
    sa.Column('name', sa.Date(), nullable=True),
    sa.Column('rate', sa.Numeric(precision=28, scale=12), nullable=True),
    sa.Column('currency_id', sa.BigInteger(), nullable=True),
    sa.ForeignKeyConstraint(['tenant_id'], ['tenants.id'], ondelete='CASCADE'),
    sa.PrimaryKeyConstraint('tenant_id', 'odoo_id'),
    schema='raw'
    )
    op.create_table('res_partner',
    sa.Column('tenant_id', sa.UUID(), nullable=False),
    sa.Column('odoo_id', sa.BigInteger(), autoincrement=False, nullable=False),
    sa.Column('company_id', sa.BigInteger(), nullable=True),
    sa.Column('create_date', sa.DateTime(timezone=True), nullable=True),
    sa.Column('write_date', sa.DateTime(timezone=True), nullable=True),
    sa.Column('synced_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
    sa.Column('name', sa.Text(), nullable=True),
    sa.Column('vat', sa.Text(), nullable=True),
    sa.Column('is_company', sa.Boolean(), nullable=True),
    sa.Column('parent_id', sa.BigInteger(), nullable=True),
    sa.Column('commercial_partner_id', sa.BigInteger(), nullable=True),
    sa.Column('country_id', sa.BigInteger(), nullable=True),
    sa.Column('country_id_name', sa.Text(), nullable=True),
    sa.Column('state_id', sa.BigInteger(), nullable=True),
    sa.Column('state_id_name', sa.Text(), nullable=True),
    sa.Column('city', sa.Text(), nullable=True),
    sa.Column('zip', sa.Text(), nullable=True),
    sa.Column('customer_rank', sa.BigInteger(), nullable=True),
    sa.Column('supplier_rank', sa.BigInteger(), nullable=True),
    sa.Column('user_id', sa.BigInteger(), nullable=True),
    sa.Column('user_id_name', sa.Text(), nullable=True),
    sa.Column('industry_id', sa.BigInteger(), nullable=True),
    sa.Column('industry_id_name', sa.Text(), nullable=True),
    sa.Column('active', sa.Boolean(), nullable=True),
    sa.ForeignKeyConstraint(['tenant_id'], ['tenants.id'], ondelete='CASCADE'),
    sa.PrimaryKeyConstraint('tenant_id', 'odoo_id'),
    schema='raw'
    )
    op.create_table('sale_order',
    sa.Column('tenant_id', sa.UUID(), nullable=False),
    sa.Column('odoo_id', sa.BigInteger(), autoincrement=False, nullable=False),
    sa.Column('company_id', sa.BigInteger(), nullable=True),
    sa.Column('create_date', sa.DateTime(timezone=True), nullable=True),
    sa.Column('write_date', sa.DateTime(timezone=True), nullable=True),
    sa.Column('synced_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
    sa.Column('name', sa.Text(), nullable=True),
    sa.Column('state', sa.Text(), nullable=True),
    sa.Column('date_order', sa.DateTime(timezone=True), nullable=True),
    sa.Column('commitment_date', sa.DateTime(timezone=True), nullable=True),
    sa.Column('validity_date', sa.Date(), nullable=True),
    sa.Column('partner_id', sa.BigInteger(), nullable=True),
    sa.Column('user_id', sa.BigInteger(), nullable=True),
    sa.Column('user_id_name', sa.Text(), nullable=True),
    sa.Column('team_id', sa.BigInteger(), nullable=True),
    sa.Column('team_id_name', sa.Text(), nullable=True),
    sa.Column('currency_id', sa.BigInteger(), nullable=True),
    sa.Column('currency_rate', sa.Numeric(precision=28, scale=12), nullable=True),
    sa.Column('amount_untaxed', sa.Numeric(precision=24, scale=6), nullable=True),
    sa.Column('amount_tax', sa.Numeric(precision=24, scale=6), nullable=True),
    sa.Column('amount_total', sa.Numeric(precision=24, scale=6), nullable=True),
    sa.Column('invoice_status', sa.Text(), nullable=True),
    sa.Column('client_order_ref', sa.Text(), nullable=True),
    sa.ForeignKeyConstraint(['tenant_id'], ['tenants.id'], ondelete='CASCADE'),
    sa.PrimaryKeyConstraint('tenant_id', 'odoo_id'),
    schema='raw'
    )
    op.create_table('sale_order_line',
    sa.Column('tenant_id', sa.UUID(), nullable=False),
    sa.Column('odoo_id', sa.BigInteger(), autoincrement=False, nullable=False),
    sa.Column('company_id', sa.BigInteger(), nullable=True),
    sa.Column('create_date', sa.DateTime(timezone=True), nullable=True),
    sa.Column('write_date', sa.DateTime(timezone=True), nullable=True),
    sa.Column('synced_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
    sa.Column('order_id', sa.BigInteger(), nullable=True),
    sa.Column('product_id', sa.BigInteger(), nullable=True),
    sa.Column('name', sa.Text(), nullable=True),
    sa.Column('product_uom_qty', sa.Numeric(precision=28, scale=12), nullable=True),
    sa.Column('qty_delivered', sa.Numeric(precision=28, scale=12), nullable=True),
    sa.Column('qty_invoiced', sa.Numeric(precision=28, scale=12), nullable=True),
    sa.Column('price_unit', sa.Numeric(precision=24, scale=6), nullable=True),
    sa.Column('discount', sa.Numeric(precision=28, scale=12), nullable=True),
    sa.Column('price_subtotal', sa.Numeric(precision=24, scale=6), nullable=True),
    sa.Column('price_total', sa.Numeric(precision=24, scale=6), nullable=True),
    sa.Column('purchase_price', sa.Numeric(precision=24, scale=6), nullable=True),
    sa.Column('margin', sa.Numeric(precision=24, scale=6), nullable=True),
    sa.Column('state', sa.Text(), nullable=True),
    sa.Column('currency_id', sa.BigInteger(), nullable=True),
    sa.Column('salesman_id', sa.BigInteger(), nullable=True),
    sa.Column('salesman_id_name', sa.Text(), nullable=True),
    sa.Column('order_partner_id', sa.BigInteger(), nullable=True),
    sa.Column('display_type', sa.Text(), nullable=True),
    sa.ForeignKeyConstraint(['tenant_id'], ['tenants.id'], ondelete='CASCADE'),
    sa.PrimaryKeyConstraint('tenant_id', 'odoo_id'),
    schema='raw'
    )
    op.create_index('ix_raw_sol_pedido', 'sale_order_line', ['tenant_id', 'order_id'], unique=False, schema='raw')
    op.create_table('stock_quant',
    sa.Column('tenant_id', sa.UUID(), nullable=False),
    sa.Column('odoo_id', sa.BigInteger(), autoincrement=False, nullable=False),
    sa.Column('company_id', sa.BigInteger(), nullable=True),
    sa.Column('create_date', sa.DateTime(timezone=True), nullable=True),
    sa.Column('write_date', sa.DateTime(timezone=True), nullable=True),
    sa.Column('synced_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
    sa.Column('product_id', sa.BigInteger(), nullable=True),
    sa.Column('location_id', sa.BigInteger(), nullable=True),
    sa.Column('location_id_name', sa.Text(), nullable=True),
    sa.Column('quantity', sa.Numeric(precision=28, scale=12), nullable=True),
    sa.Column('reserved_quantity', sa.Numeric(precision=28, scale=12), nullable=True),
    sa.Column('value', sa.Numeric(precision=24, scale=6), nullable=True),
    sa.Column('in_date', sa.DateTime(timezone=True), nullable=True),
    sa.Column('lot_id', sa.BigInteger(), nullable=True),
    sa.Column('lot_id_name', sa.Text(), nullable=True),
    sa.ForeignKeyConstraint(['tenant_id'], ['tenants.id'], ondelete='CASCADE'),
    sa.PrimaryKeyConstraint('tenant_id', 'odoo_id'),
    schema='raw'
    )
    op.create_table('reconciliations',
    sa.Column('tenant_id', sa.UUID(), nullable=False),
    sa.Column('company_id', sa.BigInteger(), nullable=False),
    sa.Column('period', sa.Date(), nullable=False),
    sa.Column('run_id', sa.BigInteger(), nullable=False),
    sa.Column('ok', sa.Boolean(), nullable=False),
    sa.Column('odoo_debit', sa.Numeric(precision=24, scale=2), nullable=False),
    sa.Column('odoo_credit', sa.Numeric(precision=24, scale=2), nullable=False),
    sa.Column('mart_debit', sa.Numeric(precision=24, scale=2), nullable=False),
    sa.Column('mart_credit', sa.Numeric(precision=24, scale=2), nullable=False),
    sa.Column('differences', postgresql.JSONB(astext_type=sa.Text()), server_default=sa.text("'[]'::jsonb"), nullable=False),
    sa.Column('checked_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
    sa.ForeignKeyConstraint(['tenant_id'], ['tenants.id'], ondelete='CASCADE'),
    sa.PrimaryKeyConstraint('tenant_id', 'company_id', 'period')
    )
    op.create_table('sync_runs',
    sa.Column('id', sa.BigInteger(), sa.Identity(always=True), nullable=False),
    sa.Column('tenant_id', sa.UUID(), nullable=False),
    sa.Column('trigger', sa.String(length=20), nullable=False),
    sa.Column('status', sa.String(length=20), server_default='en_curso', nullable=False),
    sa.Column('stage', sa.String(length=20), server_default='cargar', nullable=False),
    sa.Column('stage_cursor', postgresql.JSONB(astext_type=sa.Text()), server_default=sa.text("'{}'::jsonb"), nullable=False),
    sa.Column('started_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
    sa.Column('finished_at', sa.DateTime(timezone=True), nullable=True),
    sa.Column('work_seconds', sa.Numeric(precision=12, scale=3), server_default='0', nullable=False),
    sa.Column('invocations', sa.Integer(), server_default='0', nullable=False),
    sa.Column('rows_synced', sa.BigInteger(), server_default='0', nullable=False),
    sa.Column('rows_deleted', sa.BigInteger(), server_default='0', nullable=False),
    sa.Column('warnings', postgresql.JSONB(astext_type=sa.Text()), server_default=sa.text("'[]'::jsonb"), nullable=False),
    sa.Column('error', sa.Text(), nullable=True),
    sa.ForeignKeyConstraint(['tenant_id'], ['tenants.id'], ondelete='CASCADE'),
    sa.PrimaryKeyConstraint('id')
    )
    op.create_index('ix_sync_runs_tenant_started', 'sync_runs', ['tenant_id', 'started_at'], unique=False)
    op.create_table('sync_settings',
    sa.Column('tenant_id', sa.UUID(), nullable=False),
    sa.Column('interval_hours', sa.Integer(), server_default='24', nullable=False),
    sa.CheckConstraint('interval_hours BETWEEN 1 AND 168', name='ck_sync_settings_interval'),
    sa.ForeignKeyConstraint(['tenant_id'], ['tenants.id'], ondelete='CASCADE'),
    sa.PrimaryKeyConstraint('tenant_id')
    )
    op.create_table('sync_state',
    sa.Column('tenant_id', sa.UUID(), nullable=False),
    sa.Column('model', sa.String(length=100), nullable=False),
    sa.Column('status', sa.String(length=20), server_default='pendiente', nullable=False),
    sa.Column('cursor_write_date', sa.DateTime(timezone=True), nullable=True),
    sa.Column('drain_id', sa.BigInteger(), nullable=True),
    sa.Column('null_dates_done', sa.Boolean(), server_default=sa.text('false'), nullable=False),
    sa.Column('delete_cursor_id', sa.BigInteger(), nullable=True),
    sa.Column('initial_load_done', sa.Boolean(), server_default=sa.text('false'), nullable=False),
    sa.Column('row_count', sa.BigInteger(), server_default='0', nullable=False),
    sa.Column('rows_last_run', sa.BigInteger(), server_default='0', nullable=False),
    sa.Column('deleted_last_run', sa.BigInteger(), server_default='0', nullable=False),
    sa.Column('error', sa.Text(), nullable=True),
    sa.Column('updated_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
    sa.ForeignKeyConstraint(['tenant_id'], ['tenants.id'], ondelete='CASCADE'),
    sa.PrimaryKeyConstraint('tenant_id', 'model')
    )

    # Se crean vacías; la primera sincronización las rellena.
    for name, query in MART_VIEWS.items():
        op.execute(f"CREATE MATERIALIZED VIEW mart.{name} AS {query} WITH NO DATA")
    for statement in MART_INDEXES:
        op.execute(statement)
    # dim_fecha no depende de Odoo: se rellena ya.
    op.execute("REFRESH MATERIALIZED VIEW mart.dim_fecha")


def downgrade() -> None:
    op.execute("DROP SCHEMA IF EXISTS mart CASCADE")
    op.drop_table('sync_state')
    op.drop_table('sync_settings')
    op.drop_index('ix_sync_runs_tenant_started', table_name='sync_runs')
    op.drop_table('sync_runs')
    op.drop_table('reconciliations')
    op.drop_table('stock_quant', schema='raw')
    op.drop_index('ix_raw_sol_pedido', table_name='sale_order_line', schema='raw')
    op.drop_table('sale_order_line', schema='raw')
    op.drop_table('sale_order', schema='raw')
    op.drop_table('res_partner', schema='raw')
    op.drop_table('res_currency_rate', schema='raw')
    op.drop_table('res_currency', schema='raw')
    op.drop_table('res_company', schema='raw')
    op.drop_index('ix_raw_pol_pedido', table_name='purchase_order_line', schema='raw')
    op.drop_table('purchase_order_line', schema='raw')
    op.drop_table('purchase_order', schema='raw')
    op.drop_table('product_product', schema='raw')
    op.drop_table('product_category', schema='raw')
    op.drop_table('crm_lead', schema='raw')
    op.drop_index('ix_raw_aml_fecha', table_name='account_move_line', schema='raw')
    op.drop_index('ix_raw_aml_cuenta', table_name='account_move_line', schema='raw')
    op.drop_index('ix_raw_aml_contacto', table_name='account_move_line', schema='raw')
    op.drop_index('ix_raw_aml_asiento', table_name='account_move_line', schema='raw')
    op.drop_table('account_move_line', schema='raw')
    op.drop_index('ix_raw_am_fecha', table_name='account_move', schema='raw')
    op.drop_table('account_move', schema='raw')
    op.drop_table('account_journal', schema='raw')
    op.drop_table('account_analytic_line', schema='raw')
    op.drop_table('account_analytic_account', schema='raw')
    op.drop_table('account_account', schema='raw')
    op.execute("DROP SCHEMA IF EXISTS raw CASCADE")
