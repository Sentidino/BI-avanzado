"""Tablas del esquema `raw`, generadas a partir de la especificación de modelos."""

from typing import Any

from sqlalchemy import (
    BigInteger,
    Boolean,
    Column,
    Date,
    DateTime,
    ForeignKey,
    Index,
    Numeric,
    Table,
    Text,
    func,
)
from sqlalchemy.dialects.postgresql import JSONB, UUID
from sqlalchemy.types import TypeEngine

from engine.models import Base
from engine.sync.spec import MODELS, Field, FieldKind, ModelSpec

RAW_SCHEMA = "raw"

# Importes: 6 decimales cubren precios unitarios con más precisión que la moneda.
MONEY = Numeric(24, 6)
NUMBER = Numeric(28, 12)

_TYPES: dict[FieldKind, TypeEngine[Any]] = {
    "text": Text(),
    "int": BigInteger(),
    "bool": Boolean(),
    "money": MONEY,
    "number": NUMBER,
    "date": Date(),
    "datetime": DateTime(timezone=True),
    "m2o": BigInteger(),
    "m2o_named": BigInteger(),
    # Lista de ids. Una lista vacía se guarda como []: «sin ninguno» no es «sin dato».
    "m2m": JSONB(none_as_null=True),
    # Un valor vacío se guarda como NULL de SQL, no como el literal JSON null.
    "json": JSONB(none_as_null=True),
}


def column_names(field: Field) -> list[str]:
    return [field.name, f"{field.name}_name"] if field.kind == "m2o_named" else [field.name]


def _build(spec: ModelSpec) -> Table:
    columns: list[Column[Any]] = [
        Column(
            "tenant_id",
            UUID(as_uuid=True),
            ForeignKey("tenants.id", ondelete="CASCADE"),
            primary_key=True,
        ),
        Column("odoo_id", BigInteger, primary_key=True, autoincrement=False),
        Column("company_id", BigInteger),
        Column("create_date", DateTime(timezone=True)),
        Column("write_date", DateTime(timezone=True)),
        Column("synced_at", DateTime(timezone=True), server_default=func.now(), nullable=False),
    ]
    for field in spec.fields:
        columns.append(Column(field.name, _TYPES[field.kind]))
        if field.kind == "m2o_named":
            columns.append(Column(f"{field.name}_name", Text))
    return Table(spec.table, Base.metadata, *columns, schema=RAW_SCHEMA)


RAW_TABLES: dict[str, Table] = {spec.model: _build(spec) for spec in MODELS}

# Índices según los filtros habituales de los informes.
_lines = RAW_TABLES["account.move.line"]
Index("ix_raw_aml_fecha", _lines.c.tenant_id, _lines.c.company_id, _lines.c.date)
Index("ix_raw_aml_cuenta", _lines.c.tenant_id, _lines.c.account_id, _lines.c.date)
Index("ix_raw_aml_asiento", _lines.c.tenant_id, _lines.c.move_id)
Index("ix_raw_aml_contacto", _lines.c.tenant_id, _lines.c.partner_id)
# Para medir el retraso real de cobro hay que agrupar los apuntes por conciliación.
Index(
    "ix_raw_aml_conciliacion",
    _lines.c.tenant_id,
    _lines.c.full_reconcile_id,
    postgresql_where=_lines.c.full_reconcile_id.isnot(None),
)
_moves = RAW_TABLES["account.move"]
Index("ix_raw_am_fecha", _moves.c.tenant_id, _moves.c.company_id, _moves.c.date)
# Las vistas de clientes y proveedores buscan por contacto si tiene facturas o pedidos.
Index("ix_raw_am_contacto", _moves.c.tenant_id, _moves.c.partner_id, _moves.c.move_type)
_so = RAW_TABLES["sale.order"]
Index("ix_raw_so_contacto", _so.c.tenant_id, _so.c.partner_id)
_po = RAW_TABLES["purchase.order"]
Index("ix_raw_po_contacto", _po.c.tenant_id, _po.c.partner_id)
_activities = RAW_TABLES["mail.activity"]
Index(
    "ix_raw_activity_target", _activities.c.tenant_id, _activities.c.res_model, _activities.c.res_id
)
_messages = RAW_TABLES["mail.message"]
Index("ix_raw_message_target", _messages.c.tenant_id, _messages.c.model, _messages.c.res_id)
_bank_lines = RAW_TABLES["account.bank.statement.line"]
Index(
    "ix_raw_bank_line_journal",
    _bank_lines.c.tenant_id,
    _bank_lines.c.journal_id,
    _bank_lines.c.date,
)
_taxes = RAW_TABLES["account.tax"]
Index("ix_raw_tax_uso", _taxes.c.tenant_id, _taxes.c.company_id, _taxes.c.type_tax_use)
_repartition = RAW_TABLES["account.tax.repartition.line"]
Index("ix_raw_tax_reparto", _repartition.c.tenant_id, _repartition.c.tax_id)
# Suscripciones activas de un cliente: pocas filas entre todos los pedidos.
Index(
    "ix_raw_so_suscripcion",
    _so.c.tenant_id,
    _so.c.partner_id,
    postgresql_where=_so.c.is_subscription,
)
_so_opp = RAW_TABLES["sale.order"]
Index("ix_raw_so_oportunidad", _so_opp.c.tenant_id, _so_opp.c.opportunity_id)
_sol = RAW_TABLES["sale.order.line"]
Index("ix_raw_sol_pedido", _sol.c.tenant_id, _sol.c.order_id)
_pol = RAW_TABLES["purchase.order.line"]
Index("ix_raw_pol_pedido", _pol.c.tenant_id, _pol.c.order_id)

_projects = RAW_TABLES["project.project"]
Index("ix_raw_project_cuenta", _projects.c.tenant_id, _projects.c.account_id)
Index("ix_raw_project_cliente", _projects.c.tenant_id, _projects.c.partner_id)
_tasks = RAW_TABLES["project.task"]
Index("ix_raw_task_proyecto", _tasks.c.tenant_id, _tasks.c.project_id)
_milestones = RAW_TABLES["project.milestone"]
Index("ix_raw_milestone_proyecto", _milestones.c.tenant_id, _milestones.c.project_id)
_updates = RAW_TABLES["project.update"]
Index("ix_raw_update_proyecto", _updates.c.tenant_id, _updates.c.project_id, _updates.c.date)
_analytic = RAW_TABLES["account.analytic.line"]
# Partes de horas y costes de un proyecto: por proyecto y por cuenta analítica.
Index(
    "ix_raw_aal_proyecto",
    _analytic.c.tenant_id,
    _analytic.c.project_id,
    _analytic.c.date,
    postgresql_where=_analytic.c.project_id.isnot(None),
)
Index("ix_raw_aal_cuenta", _analytic.c.tenant_id, _analytic.c.account_id, _analytic.c.date)

__all__ = ["MONEY", "NUMBER", "RAW_SCHEMA", "RAW_TABLES", "column_names"]
