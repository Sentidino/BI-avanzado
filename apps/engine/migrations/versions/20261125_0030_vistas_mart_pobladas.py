"""calcula las vistas de mart que siguen sin poblar

Revision ID: 0030
Revises: 0029
Create Date: 2026-11-25 14:00:00.000000

Las vistas de `mart` se crearon `WITH NO DATA` y no se calculaban hasta la primera
sincronización. Mientras tanto PostgreSQL rechaza cualquier lectura («materialized view ... has
not been populated») y una instalación recién hecha devolvía 500 en lugar del estado vacío.

Solo se refrescan las que no están pobladas: con datos ya cargados no se toca nada, y en una
base vacía es instantáneo. El orden es el de la sincronización (`engine.sync.mart.MART_VIEWS`),
con los agregados después de los hechos de los que dependen.
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0030"
down_revision: str | None = "0029"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

# Copia fija del orden de engine.sync.mart.MART_VIEWS: una migración no importa código de la
# aplicación, que puede cambiar después. Las vistas que no estén aquí van al final.
ORDEN: tuple[str, ...] = (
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


def _posicion(nombre: str) -> tuple[int, str]:
    return (ORDEN.index(nombre) if nombre in ORDEN else len(ORDEN), nombre)


def upgrade() -> None:
    sin_poblar = (
        op.get_bind()
        .execute(
            sa.text(
                "SELECT matviewname FROM pg_matviews "
                "WHERE schemaname = 'mart' AND NOT ispopulated"
            )
        )
        .scalars()
        .all()
    )
    for nombre in sorted(sin_poblar, key=_posicion):
        op.execute(f'REFRESH MATERIALIZED VIEW mart."{nombre}"')


def downgrade() -> None:
    # Vaciar las vistas devolvería el error que esta migración corrige: no se deshace nada.
    pass
