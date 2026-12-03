"""Qué se copia de Odoo: un modelo por tabla del esquema `raw`.

Cada campo declara su tipo de destino. Si un campo no existe en la versión de Odoo del
cliente, la columna queda a NULL: la lista se cruza con `fields_get` antes de leer.
"""

from dataclasses import dataclass
from typing import Literal

FieldKind = Literal[
    "text",  # char, text, selection
    "int",
    "bool",
    "money",  # importes: NUMERIC, nunca float
    "number",  # cantidades, tipos de cambio, porcentajes
    "date",
    "datetime",
    "m2o",  # many2one: se guarda el id
    "m2o_named",  # many2one: id y nombre (columna <campo>_name)
    "m2m",  # many2many: lista de ids, en el orden que da Odoo
    "json",
]


@dataclass(frozen=True)
class Field:
    name: str
    kind: FieldKind


@dataclass(frozen=True)
class ModelSpec:
    model: str  # nombre técnico en Odoo
    module: str  # módulo de Odoo al que pertenece
    label: str  # nombre para el usuario
    fields: tuple[Field, ...]
    domain: tuple[tuple[str, str, object], ...] = ()
    page_size: int = 1000

    @property
    def table(self) -> str:
        return self.model.replace(".", "_")


def _f(spec: str) -> tuple[Field, ...]:
    """«name:text partner_id:m2o» -> campos."""
    fields = []
    for item in spec.split():
        name, kind = item.split(":")
        fields.append(Field(name, kind))  # type: ignore[arg-type]
    return tuple(fields)


# Orden de carga: primero lo que describe (dimensiones), después lo que mide (hechos).
MODELS: tuple[ModelSpec, ...] = (
    ModelSpec(
        "res.company",
        "base",
        "Empresas",
        _f(
            "name:text currency_id:m2o_named partner_id:m2o fiscalyear_last_day:int "
            "fiscalyear_last_month:text"
        ),
    ),
    ModelSpec(
        "res.currency",
        "base",
        "Monedas",
        _f("name:text symbol:text decimal_places:int rounding:number active:bool"),
    ),
    ModelSpec(
        "res.currency.rate",
        "base",
        "Tipos de cambio",
        _f("name:date rate:number currency_id:m2o"),
    ),
    ModelSpec(
        "res.partner",
        "base",
        "Contactos",
        # Solo lo necesario para los informes: sin email, teléfono ni dirección postal.
        _f(
            "name:text vat:text is_company:bool parent_id:m2o commercial_partner_id:m2o "
            "country_id:m2o_named state_id:m2o_named city:text zip:text customer_rank:int "
            "supplier_rank:int user_id:m2o_named industry_id:m2o_named active:bool"
        ),
    ),
    ModelSpec(
        "product.category",
        "product",
        "Categorías de producto",
        _f("name:text complete_name:text parent_id:m2o"),
    ),
    ModelSpec(
        "product.product",
        "product",
        "Productos",
        _f(
            "name:text default_code:text categ_id:m2o product_tmpl_id:m2o type:text "
            "detailed_type:text list_price:money standard_price:money uom_id:m2o_named "
            "active:bool "
            # Suscripciones (Odoo 19 y 20, módulo sale_subscription): producto recurrente.
            "recurring_invoice:bool"
        ),
    ),
    ModelSpec(
        "account.account",
        "account",
        "Cuentas contables",
        _f(
            "code:text name:text account_type:text internal_group:text reconcile:bool "
            "currency_id:m2o active:bool deprecated:bool"
        ),
    ),
    ModelSpec(
        "account.journal",
        "account",
        "Diarios",
        _f("name:text code:text type:text currency_id:m2o active:bool"),
    ),
    # Fiscalidad (BI+): solo lectura. Qué impuesto es cada uno, a qué casillas apunta (etiquetas)
    # y cómo reparte base y cuota. Los nombres de campo se han contrastado con el código de
    # Odoo 16 a 19; los que no existan en la versión del cliente quedan a NULL.
    ModelSpec(
        "account.tax.group",
        "account",
        "Grupos de impuestos",
        _f("name:text sequence:int country_id:m2o"),
    ),
    ModelSpec(
        "account.tax",
        "account",
        "Impuestos",
        _f(
            "name:text description:text invoice_label:text type_tax_use:text tax_scope:text "
            "amount_type:text amount:number price_include:bool price_include_override:text "
            "include_base_amount:bool is_base_affected:bool tax_exigibility:text "
            "tax_group_id:m2o_named country_id:m2o sequence:int active:bool"
        ),
    ),
    ModelSpec(
        "account.account.tag",
        "account",
        "Etiquetas fiscales",
        _f("name:text applicability:text country_id:m2o tax_negate:bool active:bool"),
    ),
    ModelSpec(
        "account.tax.repartition.line",
        "account",
        "Reparto de impuestos",
        _f(
            "tax_id:m2o invoice_tax_id:m2o refund_tax_id:m2o document_type:text "
            "repartition_type:text factor_percent:number account_id:m2o tag_ids:m2m "
            "use_in_tax_closing:bool sequence:int"
        ),
    ),
    # Auditoría bancaria (BI+): solo lectura. Se copian importes, fechas y la referencia del banco;
    # no el nombre del titular ni el IBAN de la contraparte.
    ModelSpec(
        "account.bank.statement.line",
        "account",
        "Apuntes de extracto bancario",
        _f(
            "date:date amount:money payment_ref:text journal_id:m2o partner_id:m2o move_id:m2o "
            "statement_id:m2o unique_import_id:text is_reconciled:bool"
        ),
    ),
    ModelSpec(
        "account.analytic.account",
        "analytic",
        "Cuentas analíticas",
        _f("name:text code:text plan_id:m2o_named partner_id:m2o active:bool"),
    ),
    ModelSpec(
        "account.move",
        "account",
        "Asientos y facturas",
        _f(
            "name:text move_type:text state:text date:date invoice_date:date "
            "invoice_date_due:date partner_id:m2o commercial_partner_id:m2o journal_id:m2o "
            "currency_id:m2o amount_untaxed:money amount_tax:money amount_total:money "
            "amount_residual:money amount_untaxed_signed:money amount_total_signed:money "
            "amount_residual_signed:money payment_state:text invoice_user_id:m2o_named "
            "team_id:m2o_named invoice_payment_term_id:m2o_named ref:text invoice_origin:text "
            "reversed_entry_id:m2o"
        ),
    ),
    ModelSpec(
        "account.move.line",
        "account",
        "Apuntes contables",
        _f(
            "move_id:m2o move_name:text date:date parent_state:text account_id:m2o "
            "partner_id:m2o journal_id:m2o currency_id:m2o company_currency_id:m2o debit:money "
            "credit:money balance:money amount_currency:money amount_residual:money "
            "amount_residual_currency:money name:text ref:text product_id:m2o quantity:number "
            "price_unit:money price_subtotal:money price_total:money discount:number "
            "date_maturity:date display_type:text analytic_distribution:json tax_line_id:m2o "
            "reconciled:bool full_reconcile_id:m2o matching_number:text "
            # Fiscalidad (BI+): impuestos aplicados a la línea, etiquetas (casillas) y base.
            "tax_ids:m2m tax_tag_ids:m2m tax_base_amount:money tax_group_id:m2o "
            "tax_repartition_line_id:m2o tax_tag_invert:bool "
            # Suscripciones: el contrato (pedido de venta) que factura la línea y las líneas de
            # pedido de las que sale. Sin el módulo de suscripciones quedan a NULL.
            "subscription_id:m2o sale_line_ids:m2m"
        ),
        page_size=2000,
    ),
    ModelSpec(
        "account.analytic.line",
        "analytic",
        "Apuntes analíticos",
        _f(
            "name:text date:date amount:money unit_amount:number account_id:m2o partner_id:m2o "
            "general_account_id:m2o move_line_id:m2o product_id:m2o currency_id:m2o "
            "category:text "
            # Proyectos (hr_timesheet y sale_timesheet): a qué proyecto y tarea va cada parte de
            # horas, de quién es y qué línea de pedido lo factura.
            "project_id:m2o task_id:m2o employee_id:m2o_named so_line:m2o"
        ),
        page_size=2000,
    ),
    ModelSpec(
        "sale.order",
        "sale",
        "Pedidos de venta",
        _f(
            "name:text state:text date_order:datetime commitment_date:datetime "
            "validity_date:date partner_id:m2o user_id:m2o_named team_id:m2o_named "
            "currency_id:m2o currency_rate:number amount_untaxed:money amount_tax:money "
            "amount_total:money invoice_status:text client_order_ref:text "
            # Con el módulo sale_crm: la oportunidad de la que sale el pedido.
            "opportunity_id:m2o "
            # Suscripciones (Odoo 19 y 20): una suscripción es un pedido de venta marcado como
            # tal. Estado: 1_draft, 2_renewal, 3_progress, 4_paused, 5_renewed, 6_churn, 7_upsell.
            "is_subscription:bool subscription_state:text plan_id:m2o_named "
            "recurring_monthly:money next_invoice_date:date start_date:date end_date:date "
            # Altas y bajas (código de la 19): una renovación apunta al contrato anterior
            # (subscription_id) y al primero de la cadena (origin_order_id); un contrato nuevo
            # los tiene vacíos. El motivo de cierre es sale.order.close.reason.
            "subscription_id:m2o origin_order_id:m2o close_reason_id:m2o_named "
            # Proyectos (sale_project): el proyecto al que se vincula el pedido.
            "project_id:m2o"
        ),
    ),
    ModelSpec(
        "sale.order.line",
        "sale",
        "Líneas de venta",
        _f(
            "order_id:m2o product_id:m2o name:text product_uom_qty:number "
            "qty_delivered:number qty_invoiced:number price_unit:money discount:number "
            "price_subtotal:money price_total:money purchase_price:money margin:money "
            "state:text currency_id:m2o salesman_id:m2o_named order_partner_id:m2o "
            "display_type:text "
            # Proyectos (sale_project): proyecto y tarea de la línea, y su reparto analítico.
            "project_id:m2o task_id:m2o analytic_distribution:json"
        ),
        page_size=2000,
    ),
    # Proyectos (Odoo 19 y 20, módulos project, hr_timesheet y sale_project): solo lectura.
    # Nombres contrastados con el código de la rama 19.0 de Odoo; lo que no exista queda a NULL.
    # Las horas realizadas no se copian del proyecto (Odoo no las guarda): se suman de los partes.
    ModelSpec(
        "project.project",
        "project",
        "Proyectos",
        _f(
            "name:text active:bool partner_id:m2o_named account_id:m2o user_id:m2o_named "
            "date_start:date date:date stage_id:m2o_named last_update_status:text "
            "last_update_id:m2o allocated_hours:number sale_line_id:m2o "
            "reinvoiced_sale_order_id:m2o is_template:bool allow_timesheets:bool "
            "allow_billable:bool"
        ),
    ),
    ModelSpec(
        "project.milestone",
        "project",
        "Hitos de proyecto",
        _f("name:text project_id:m2o deadline:date is_reached:bool reached_date:date"),
    ),
    ModelSpec(
        "project.task",
        "project",
        "Tareas de proyecto",
        _f(
            "name:text active:bool project_id:m2o stage_id:m2o_named state:text "
            "allocated_hours:number effective_hours:number remaining_hours:number "
            "total_hours_spent:number progress:number overtime:number date_deadline:datetime "
            "date_end:datetime partner_id:m2o parent_id:m2o milestone_id:m2o sale_line_id:m2o "
            "user_ids:m2m"
        ),
        page_size=2000,
    ),
    ModelSpec(
        "project.update",
        "project",
        "Actualizaciones de proyecto",
        _f("name:text project_id:m2o status:text progress:int date:date user_id:m2o_named"),
    ),
    ModelSpec(
        "purchase.order",
        "purchase",
        "Pedidos de compra",
        _f(
            "name:text state:text date_order:datetime date_approve:datetime "
            "date_planned:datetime partner_id:m2o user_id:m2o_named currency_id:m2o "
            "currency_rate:number amount_untaxed:money amount_tax:money amount_total:money "
            "invoice_status:text"
        ),
    ),
    ModelSpec(
        "purchase.order.line",
        "purchase",
        "Líneas de compra",
        _f(
            "order_id:m2o product_id:m2o name:text product_qty:number qty_received:number "
            "qty_invoiced:number price_unit:money price_subtotal:money price_total:money "
            "date_planned:datetime state:text currency_id:m2o partner_id:m2o display_type:text "
            # Proyectos: reparto analítico de la compra, para lo comprometido por proyecto.
            "analytic_distribution:json"
        ),
        page_size=2000,
    ),
    ModelSpec(
        "stock.quant",
        "stock",
        "Existencias",
        _f(
            "product_id:m2o location_id:m2o_named quantity:number reserved_quantity:number "
            "value:money in_date:datetime lot_id:m2o_named"
        ),
        domain=(("location_id.usage", "=", "internal"),),
        page_size=2000,
    ),
    # Campos comprobados en el código de Odoo 17, 19 y 20. won_status no existe en Odoo 17:
    # ahí el resultado se deduce de active y probability.
    ModelSpec(
        "crm.stage",
        "crm",
        "Etapas del CRM",
        _f("name:text sequence:int is_won:bool fold:bool"),
    ),
    ModelSpec(
        "crm.lead",
        "crm",
        "Oportunidades",
        _f(
            "name:text type:text stage_id:m2o_named probability:number expected_revenue:money "
            "prorated_revenue:money partner_id:m2o user_id:m2o_named team_id:m2o_named "
            "active:bool priority:text date_open:datetime date_closed:datetime "
            "date_deadline:date won_status:text lost_reason_id:m2o_named "
            "date_conversion:datetime date_last_stage_update:datetime "
            "source_id:m2o_named medium_id:m2o_named campaign_id:m2o_named referred:text "
            "partner_name:text contact_name:text email_from:text phone:text "
            "automated_probability:number recurring_revenue:money"
        ),
    ),
    # Actividades de las oportunidades: pendientes y, desde Odoo 19, también las realizadas
    # (se archivan). Odoo 17 borra las realizadas salvo en los tipos que las conservan.
    # La nota de la actividad no se copia: es texto libre.
    ModelSpec(
        "mail.activity",
        "mail",
        "Actividades del CRM",
        _f(
            "res_model:text res_id:int activity_type_id:m2o_named summary:text "
            "date_deadline:date date_done:date user_id:m2o_named active:bool"
        ),
        domain=(("res_model", "=", "crm.lead"),),
    ),
    # Usuarios internos: solo para saber si el autor de un mensaje es de la casa (share=False).
    ModelSpec(
        "res.users",
        "base",
        "Usuarios internos",
        _f("name:text partner_id:m2o share:bool active:bool"),
        domain=(("share", "=", False),),
    ),
    # Mensajes de las oportunidades: SOLO metadatos (fecha, tipo, autor, si es nota interna).
    # Decisión de Sentidiño: el asunto y el cuerpo nunca se leen ni se copian.
    ModelSpec(
        "mail.message",
        "mail",
        "Mensajes de las oportunidades (sin contenido)",
        _f(
            "model:text res_id:int date:datetime message_type:text author_id:m2o "
            "subtype_id:m2o_named is_internal:bool"
        ),
        domain=(
            ("model", "=", "crm.lead"),
            ("message_type", "in", ["email", "comment", "email_outgoing", "out_of_office"]),
        ),
    ),
)

MODELS_BY_NAME = {spec.model: spec for spec in MODELS}
