"""datos de CRM: etapas, actividades, origen y vínculo pedido-oportunidad

Revision ID: 0018
Revises: 0017
Create Date: 2026-11-24 23:00:00.000000

Campos comprobados en el código de Odoo 17, 19 y 20. Lo que una versión no tenga se queda
vacío: la sincronización cruza la lista con los campos de cada Odoo.

Las vistas nuevas o recreadas se crean ya calculadas, para que no den error antes de la
siguiente sincronización.
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0018"
down_revision: str | None = "0017"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

NUMBER = sa.Numeric(precision=28, scale=12)
MONEY = sa.Numeric(precision=24, scale=6)
WHEN = sa.DateTime(timezone=True)

LEAD_COLUMNS = [
    ("date_conversion", WHEN),
    ("date_last_stage_update", WHEN),
    ("source_id", sa.BigInteger()),
    ("source_id_name", sa.Text()),
    ("medium_id", sa.BigInteger()),
    ("medium_id_name", sa.Text()),
    ("campaign_id", sa.BigInteger()),
    ("campaign_id_name", sa.Text()),
    ("referred", sa.Text()),
    ("partner_name", sa.Text()),
    ("contact_name", sa.Text()),
    ("email_from", sa.Text()),
    ("phone", sa.Text()),
    ("automated_probability", NUMBER),
    ("recurring_revenue", MONEY),
]

# Estado de una oportunidad. Odoo 17 no tiene won_status: archivada es perdida y al 100 %
# es ganada. Mismo criterio que las instantáneas (engine/crm/snapshots.py).
STATE = """
    CASE
        WHEN l.won_status = 'won' THEN 'ganada'
        WHEN l.won_status = 'lost' THEN 'perdida'
        WHEN l.won_status IS NULL AND NOT COALESCE(l.active, true) THEN 'perdida'
        WHEN l.won_status IS NULL AND COALESCE(l.probability, 0) >= 100 THEN 'ganada'
        ELSE 'abierta'
    END
"""

FACT_OPPORTUNITIES = f"""
    SELECT l.tenant_id, l.odoo_id AS oportunidad_id, l.name AS nombre, l.company_id AS empresa_id,
           l.partner_id AS cliente_id, l.user_id AS comercial_id, l.user_id_name AS comercial,
           l.team_id_name AS equipo, l.stage_id AS etapa_id, l.stage_id_name AS etapa,
           COALESCE(l.probability, 0) AS probabilidad,
           COALESCE(l.expected_revenue, 0) AS ingreso_esperado,
           COALESCE(l.prorated_revenue, 0) AS ingreso_ponderado,
           (l.create_date AT TIME ZONE 'UTC')::date AS fecha_creacion,
           (l.date_closed AT TIME ZONE 'UTC')::date AS fecha_cierre,
           l.date_deadline AS fecha_prevista, l.won_status AS resultado,
           l.lost_reason_id_name AS motivo_perdida, COALESCE(l.active, true) AS activa,
           {STATE} AS estado,
           (l.date_conversion AT TIME ZONE 'UTC')::date AS fecha_conversion,
           (l.date_last_stage_update AT TIME ZONE 'UTC')::date AS fecha_cambio_etapa,
           l.source_id_name AS origen, l.medium_id_name AS medio, l.campaign_id_name AS campana,
           l.referred AS referido, l.partner_name AS empresa_nombre,
           l.contact_name AS contacto_nombre,
           COALESCE(l.email_from, '') <> '' AS tiene_correo,
           COALESCE(l.phone, '') <> '' AS tiene_telefono,
           l.automated_probability AS probabilidad_automatica,
           st.sequence AS etapa_orden, st.is_won AS etapa_ganada
      FROM raw.crm_lead l
      LEFT JOIN raw.crm_stage st ON st.tenant_id = l.tenant_id AND st.odoo_id = l.stage_id
     WHERE l.type = 'opportunity'
"""

FACT_ACTIVITIES = """
    SELECT a.tenant_id, a.odoo_id AS actividad_id, a.res_id AS oportunidad_id,
           a.activity_type_id AS tipo_id, a.activity_type_id_name AS tipo,
           a.summary AS resumen, a.date_deadline AS fecha_limite, a.date_done AS fecha_realizada,
           a.user_id AS comercial_id, a.user_id_name AS comercial,
           (NOT COALESCE(a.active, true) OR a.date_done IS NOT NULL) AS realizada,
           (a.create_date AT TIME ZONE 'UTC')::date AS fecha_creacion
      FROM raw.mail_activity a
     WHERE a.res_model = 'crm.lead'
"""

FACT_SALES = """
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
           COALESCE(l.price_subtotal, 0) / COALESCE(NULLIF(o.currency_rate, 0), 1)
               AS base_empresa,
           l.purchase_price AS coste_unitario, l.margin AS margen,
           o.opportunity_id AS oportunidad_id
      FROM raw.sale_order_line l
      JOIN raw.sale_order o ON o.tenant_id = l.tenant_id AND o.odoo_id = l.order_id
     WHERE COALESCE(l.display_type, '') = ''
"""

INDEXES = [
    "CREATE UNIQUE INDEX uq_fact_ventas ON mart.fact_ventas (tenant_id, linea_id)",
    "CREATE INDEX ix_fact_ventas_fecha ON mart.fact_ventas (tenant_id, empresa_id, fecha)",
    "CREATE INDEX ix_fact_ventas_cliente ON mart.fact_ventas (tenant_id, cliente_id, fecha)",
    "CREATE INDEX ix_fact_ventas_producto ON mart.fact_ventas (tenant_id, producto_id, fecha)",
    "CREATE INDEX ix_fact_ventas_oportunidad ON mart.fact_ventas (tenant_id, oportunidad_id)",
    "CREATE UNIQUE INDEX uq_fact_oportunidades "
    "ON mart.fact_oportunidades (tenant_id, oportunidad_id)",
    "CREATE INDEX ix_fact_oportunidades_fecha "
    "ON mart.fact_oportunidades (tenant_id, empresa_id, fecha_creacion)",
    "CREATE INDEX ix_fact_oportunidades_comercial "
    "ON mart.fact_oportunidades (tenant_id, comercial_id, estado)",
    "CREATE UNIQUE INDEX uq_fact_actividades ON mart.fact_actividades (tenant_id, actividad_id)",
    "CREATE INDEX ix_fact_actividades_oportunidad "
    "ON mart.fact_actividades (tenant_id, oportunidad_id)",
]


def _base_columns() -> list[sa.Column]:  # type: ignore[type-arg]
    return [
        sa.Column("tenant_id", sa.UUID(), nullable=False),
        sa.Column("odoo_id", sa.BigInteger(), autoincrement=False, nullable=False),
        sa.Column("company_id", sa.BigInteger(), nullable=True),
        sa.Column("create_date", WHEN, nullable=True),
        sa.Column("write_date", WHEN, nullable=True),
        sa.Column("synced_at", WHEN, server_default=sa.text("now()"), nullable=False),
    ]


def _keys() -> list[sa.Constraint]:
    return [
        sa.ForeignKeyConstraint(["tenant_id"], ["tenants.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("tenant_id", "odoo_id"),
    ]


def upgrade() -> None:
    for name, kind in LEAD_COLUMNS:
        op.add_column("crm_lead", sa.Column(name, kind, nullable=True), schema="raw")
    op.add_column("sale_order", sa.Column("opportunity_id", sa.BigInteger(), nullable=True), schema="raw")
    op.create_index("ix_raw_so_oportunidad", "sale_order", ["tenant_id", "opportunity_id"], schema="raw")

    op.create_table(
        "crm_stage",
        *_base_columns(),
        sa.Column("name", sa.Text(), nullable=True),
        sa.Column("sequence", sa.BigInteger(), nullable=True),
        sa.Column("is_won", sa.Boolean(), nullable=True),
        sa.Column("fold", sa.Boolean(), nullable=True),
        *_keys(),
        schema="raw",
    )
    op.create_table(
        "mail_activity",
        *_base_columns(),
        sa.Column("res_model", sa.Text(), nullable=True),
        sa.Column("res_id", sa.BigInteger(), nullable=True),
        sa.Column("activity_type_id", sa.BigInteger(), nullable=True),
        sa.Column("activity_type_id_name", sa.Text(), nullable=True),
        sa.Column("summary", sa.Text(), nullable=True),
        sa.Column("date_deadline", sa.Date(), nullable=True),
        sa.Column("date_done", sa.Date(), nullable=True),
        sa.Column("user_id", sa.BigInteger(), nullable=True),
        sa.Column("user_id_name", sa.Text(), nullable=True),
        sa.Column("active", sa.Boolean(), nullable=True),
        *_keys(),
        schema="raw",
    )
    op.create_index(
        "ix_raw_activity_target", "mail_activity", ["tenant_id", "res_model", "res_id"], schema="raw"
    )

    op.execute("DROP MATERIALIZED VIEW IF EXISTS mart.fact_ventas")
    op.execute("DROP MATERIALIZED VIEW IF EXISTS mart.fact_oportunidades")
    op.execute(f"CREATE MATERIALIZED VIEW mart.fact_ventas AS {FACT_SALES}")
    op.execute(f"CREATE MATERIALIZED VIEW mart.fact_oportunidades AS {FACT_OPPORTUNITIES}")
    op.execute(f"CREATE MATERIALIZED VIEW mart.fact_actividades AS {FACT_ACTIVITIES}")
    for statement in INDEXES:
        op.execute(statement)


# Definiciones de la 0003, para dejar la base como estaba al deshacer esta migración.
OLD_FACT_OPPORTUNITIES = """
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
"""
OLD_FACT_SALES = FACT_SALES.replace(",\n           o.opportunity_id AS oportunidad_id", "")
OLD_INDEXES = [
    statement
    for statement in INDEXES
    if "fact_actividades" not in statement
    and "ix_fact_ventas_oportunidad" not in statement
    and "ix_fact_oportunidades_comercial" not in statement
]


def downgrade() -> None:
    # Primero las vistas, que dependen de las tablas y columnas que se van a quitar.
    for view in ("fact_actividades", "fact_ventas", "fact_oportunidades"):
        op.execute(f"DROP MATERIALIZED VIEW IF EXISTS mart.{view}")
    op.drop_index("ix_raw_activity_target", table_name="mail_activity", schema="raw")
    op.drop_table("mail_activity", schema="raw")
    op.drop_table("crm_stage", schema="raw")
    op.drop_index("ix_raw_so_oportunidad", table_name="sale_order", schema="raw")
    op.drop_column("sale_order", "opportunity_id", schema="raw")
    for name, _kind in LEAD_COLUMNS:
        op.drop_column("crm_lead", name, schema="raw")
    op.execute(f"CREATE MATERIALIZED VIEW mart.fact_ventas AS {OLD_FACT_SALES}")
    op.execute(f"CREATE MATERIALIZED VIEW mart.fact_oportunidades AS {OLD_FACT_OPPORTUNITIES}")
    for statement in OLD_INDEXES:
        op.execute(statement)
