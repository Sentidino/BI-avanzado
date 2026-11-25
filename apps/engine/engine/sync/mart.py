"""Modelo analítico (esquema `mart`): vistas materializadas sobre `raw`.

Las definiciones SQL viven en las migraciones. Aquí solo está el orden en que se refrescan
tras cada sincronización: primero dimensiones y hechos, después los agregados que dependen
de ellos.
"""

from sqlalchemy import text
from sqlalchemy.orm import Session

MART_SCHEMA = "mart"

MART_VIEWS: tuple[str, ...] = (
    "dim_fecha",
    "dim_empresa",
    "dim_cuenta",
    "dim_diario",
    "dim_cliente",
    "dim_proveedor",
    "dim_producto",
    "dim_analitica",
    "fact_asientos",
    "fact_asientos_borrador",
    "fact_ventas",
    "fact_compras",
    "fact_stock",
    "fact_oportunidades",
    "fact_actividades",
    "fact_mensajes",
    "fact_facturas",
    "agg_asientos_mes",
)


def refresh_view(db: Session, name: str) -> None:
    if name not in MART_VIEWS:
        raise ValueError(f"Vista desconocida: {name}")
    db.execute(text(f"REFRESH MATERIALIZED VIEW {MART_SCHEMA}.{name}"))
