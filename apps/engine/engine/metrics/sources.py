"""Fuentes de datos del motor: qué tablas de `mart` se pueden consultar y cómo.

Todo el SQL que ejecuta /query se compone con los fragmentos de este archivo. Los nombres que
llegan en una petición (métricas, dimensiones, campos) solo sirven para elegir entre estos
fragmentos; nunca se insertan en el SQL. Los valores viajan siempre como parámetros.
"""

from dataclasses import dataclass, field


@dataclass(frozen=True)
class Dimension:
    """Cómo se agrupa y se filtra por una dimensión en una fuente."""

    id_sql: str
    label_sql: str
    joins: tuple[str, ...] = ()
    # Tipo del identificador, para validar los filtros.
    kind: str = "int"  # int | text


@dataclass(frozen=True)
class Source:
    table: str  # con alias f
    joins: dict[str, str] = field(default_factory=dict)
    # Campos numéricos que se pueden sumar o contar.
    measures: dict[str, str] = field(default_factory=dict)
    # Campos por los que una métrica puede filtrar, con su tipo.
    filters: dict[str, tuple[str, str]] = field(default_factory=dict)
    dates: dict[str, str] = field(default_factory=dict)
    dimensions: dict[str, Dimension] = field(default_factory=dict)


# Nombre para el usuario de cada dimensión.
DIMENSION_LABELS: dict[str, str] = {
    "empresa": "Empresa",
    "cuenta": "Cuenta contable",
    "linea": "Línea de informe",
    "diario": "Diario",
    "contacto": "Contacto",
    "cliente": "Cliente",
    "proveedor": "Proveedor",
    "producto": "Producto",
    "categoria": "Categoría de producto",
    "comercial": "Comercial",
    "etapa": "Etapa",
    "antiguedad": "Antigüedad del vencimiento",
    "ubicacion": "Ubicación",
}

_COMPANY = Dimension("f.empresa_id", "COALESCE(de.nombre, 'Sin empresa')", ("empresa",))
_JOIN_COMPANY = (
    "LEFT JOIN mart.dim_empresa de ON de.tenant_id = f.tenant_id AND de.empresa_id = f.empresa_id"
)
_JOIN_PARTNER = (
    "LEFT JOIN raw.res_partner p ON p.tenant_id = f.tenant_id AND p.odoo_id = f.{column}"
)
_JOIN_PRODUCT = (
    "LEFT JOIN mart.dim_producto dp "
    "ON dp.tenant_id = f.tenant_id AND dp.producto_id = f.producto_id"
)
_PARTNER_LABEL = "COALESCE(p.name, 'Sin contacto')"
_PRODUCT = Dimension("f.producto_id", "COALESCE(dp.nombre, 'Sin producto')", ("producto",))
_CATEGORY = Dimension(
    "dp.categoria_id",
    "COALESCE(dp.categoria_completa, dp.categoria, 'Sin categoría')",
    ("producto",),
)

# Antigüedad respecto a hoy del vencimiento de una factura abierta.
_AGING = """CASE
    WHEN f.vencimiento >= CURRENT_DATE THEN '0_no_vencido'
    WHEN CURRENT_DATE - f.vencimiento <= 30 THEN '1_0_30'
    WHEN CURRENT_DATE - f.vencimiento <= 60 THEN '2_31_60'
    WHEN CURRENT_DATE - f.vencimiento <= 90 THEN '3_61_90'
    ELSE '4_mas_90' END"""
AGING_SQL = _AGING
AGING_LABELS = {
    "0_no_vencido": "No vencido",
    "1_0_30": "0-30 días",
    "2_31_60": "31-60 días",
    "3_61_90": "61-90 días",
    "4_mas_90": "Más de 90 días",
}

_OPPORTUNITY_STATE = """CASE
    WHEN f.resultado = 'won' OR f.probabilidad >= 100 THEN 'ganada'
    WHEN f.resultado = 'lost' OR NOT f.activa THEN 'perdida'
    ELSE 'abierta' END"""

_LEDGER_DIMENSIONS = {
    "empresa": _COMPANY,
    "cuenta": Dimension(
        "f.cuenta_id",
        "COALESCE(dc.codigo || ' ' || dc.nombre, 'Sin cuenta')",
        ("cuenta",),
    ),
    "linea": Dimension("al.linea", "al.linea", (), "text"),
    "diario": Dimension("f.diario_id", "COALESCE(dd.nombre, 'Sin diario')", ("diario",)),
}
_LEDGER_JOINS = {
    # Siempre presente: las métricas contables se definen sobre líneas de informe.
    "lineas": (
        "JOIN account_lines al ON al.tenant_id = f.tenant_id AND al.cuenta_id = f.cuenta_id"
    ),
    "empresa": _JOIN_COMPANY,
    "cuenta": "LEFT JOIN mart.dim_cuenta dc ON dc.tenant_id = f.tenant_id AND dc.cuenta_id = f.cuenta_id",
    "diario": "LEFT JOIN mart.dim_diario dd ON dd.tenant_id = f.tenant_id AND dd.diario_id = f.diario_id",
    "contacto": _JOIN_PARTNER.format(column="contacto_id"),
}

SOURCES: dict[str, Source] = {
    # Agregado mensual: rápido, pero sin contacto y solo para meses completos.
    "asientos_mes": Source(
        table="mart.agg_asientos_mes f",
        joins=_LEDGER_JOINS,
        measures={"saldo": "f.saldo"},
        dates={"fecha": "f.mes"},
        dimensions=_LEDGER_DIMENSIONS,
    ),
    # Detalle por apunte: para fechas que no son meses completos y para desglosar por contacto.
    "asientos": Source(
        table="mart.fact_asientos f",
        joins=_LEDGER_JOINS,
        measures={"saldo": "f.saldo"},
        dates={"fecha": "f.fecha"},
        dimensions={
            **_LEDGER_DIMENSIONS,
            "contacto": Dimension("f.contacto_id", _PARTNER_LABEL, ("contacto",)),
        },
    ),
    "facturas": Source(
        table="mart.fact_facturas f",
        joins={
            "empresa": _JOIN_COMPANY,
            "contacto": _JOIN_PARTNER.format(column="contacto_id"),
        },
        measures={
            "base": "f.base",
            "total": "f.total",
            "pendiente": "f.pendiente",
            "contacto_id": "f.contacto_id",
        },
        filters={
            "tipo": ("f.tipo", "text"),
            "rectificativa": ("f.rectificativa", "bool"),
            "abierta": ("(f.pendiente <> 0)", "bool"),
        },
        dates={"fecha": "f.fecha", "vencimiento": "f.vencimiento"},
        dimensions={
            "empresa": _COMPANY,
            "contacto": Dimension("f.contacto_id", _PARTNER_LABEL, ("contacto",)),
            "cliente": Dimension("f.contacto_id", _PARTNER_LABEL, ("contacto",)),
            "proveedor": Dimension("f.contacto_id", _PARTNER_LABEL, ("contacto",)),
            "comercial": Dimension("f.comercial_id", "COALESCE(f.comercial, 'Sin comercial')"),
            "antiguedad": Dimension(_AGING, _AGING, (), "text"),
        },
    ),
    "ventas": Source(
        table="mart.fact_ventas f",
        joins={
            "empresa": _JOIN_COMPANY,
            "contacto": _JOIN_PARTNER.format(column="cliente_id"),
            "producto": _JOIN_PRODUCT,
        },
        measures={
            "base_empresa": "f.base_empresa",
            "margen": "f.margen",
            "cantidad": "f.cantidad",
            "pedido_id": "f.pedido_id",
            "cliente_id": "f.cliente_id",
        },
        filters={"confirmado": ("(f.estado IN ('sale', 'done'))", "bool")},
        dates={"fecha": "f.fecha"},
        dimensions={
            "empresa": _COMPANY,
            "cliente": Dimension("f.cliente_id", _PARTNER_LABEL, ("contacto",)),
            "producto": _PRODUCT,
            "categoria": _CATEGORY,
            "comercial": Dimension("f.comercial_id", "COALESCE(f.comercial, 'Sin comercial')"),
        },
    ),
    # Pedidos de compra, línea a línea: lo único de compras que lleva producto.
    "pedidos_compra": Source(
        table="mart.fact_compras f",
        joins={
            "empresa": _JOIN_COMPANY,
            "contacto": _JOIN_PARTNER.format(column="proveedor_id"),
            "producto": _JOIN_PRODUCT,
        },
        measures={
            "base_empresa": "f.base_empresa",
            "cantidad": "f.cantidad",
            "pedido_id": "f.pedido_id",
        },
        filters={"confirmado": ("(f.estado IN ('purchase', 'done'))", "bool")},
        dates={"fecha": "f.fecha"},
        dimensions={
            "empresa": _COMPANY,
            "proveedor": Dimension("f.proveedor_id", _PARTNER_LABEL, ("contacto",)),
            "producto": _PRODUCT,
            "categoria": _CATEGORY,
        },
    ),
    "stock": Source(
        table="mart.fact_stock f",
        joins={"empresa": _JOIN_COMPANY, "producto": _JOIN_PRODUCT},
        measures={"valor": "f.valor", "cantidad": "f.cantidad"},
        dimensions={
            "empresa": _COMPANY,
            "producto": _PRODUCT,
            "categoria": _CATEGORY,
            "ubicacion": Dimension("f.ubicacion_id", "COALESCE(f.ubicacion, 'Sin ubicación')"),
        },
    ),
    "oportunidades": Source(
        table="mart.fact_oportunidades f",
        joins={
            "empresa": _JOIN_COMPANY,
            "contacto": _JOIN_PARTNER.format(column="cliente_id"),
        },
        measures={
            "ingreso_esperado": "f.ingreso_esperado",
            "ingreso_ponderado": "f.ingreso_ponderado",
        },
        filters={"estado": (_OPPORTUNITY_STATE, "text")},
        dates={"fecha_creacion": "f.fecha_creacion", "fecha_cierre": "f.fecha_cierre"},
        dimensions={
            "empresa": _COMPANY,
            "cliente": Dimension("f.cliente_id", _PARTNER_LABEL, ("contacto",)),
            "comercial": Dimension("f.comercial_id", "COALESCE(f.comercial, 'Sin comercial')"),
            "etapa": Dimension("f.etapa_id", "COALESCE(f.etapa, 'Sin etapa')"),
        },
    ),
}
