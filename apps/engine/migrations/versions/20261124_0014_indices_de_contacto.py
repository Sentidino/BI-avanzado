"""índices para volumen: contactos, rango de fechas y saldos pendientes

Revision ID: 0014
Revises: 0013
Create Date: 2026-11-24 19:00:00.000000

Las vistas de clientes y proveedores buscan, para cada contacto, si tiene facturas o pedidos.
Sin estos índices recorren todos los asientos una vez por contacto: con 5 millones de apuntes
y 2.000 contactos tardaban tres minutos cada una; con ellos, centésimas.

En el modelo analítico, la primera y la última fecha con apuntes (300 ms con 5 millones) y la
suma de lo pendiente de cobro o de pago (180 ms) pasan a resolverse con el índice, en 1-2 ms.
"""

from collections.abc import Sequence

from alembic import op

revision: str = "0014"
down_revision: str | None = "0013"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.execute("CREATE INDEX ix_fact_asientos_dia ON mart.fact_asientos (tenant_id, fecha)")
    # La condición «pendiente distinto de cero» llega como parámetro: el índice es de expresión.
    op.execute(
        "CREATE INDEX ix_fact_facturas_pendiente "
        "ON mart.fact_facturas (tenant_id, tipo, (pendiente <> 0)) INCLUDE (pendiente)"
    )
    op.create_index(
        "ix_raw_am_contacto",
        "account_move",
        ["tenant_id", "partner_id", "move_type"],
        schema="raw",
    )
    op.create_index("ix_raw_so_contacto", "sale_order", ["tenant_id", "partner_id"], schema="raw")
    op.create_index(
        "ix_raw_po_contacto", "purchase_order", ["tenant_id", "partner_id"], schema="raw"
    )


def downgrade() -> None:
    op.execute("DROP INDEX mart.ix_fact_facturas_pendiente")
    op.execute("DROP INDEX mart.ix_fact_asientos_dia")
    op.drop_index("ix_raw_po_contacto", table_name="purchase_order", schema="raw")
    op.drop_index("ix_raw_so_contacto", table_name="sale_order", schema="raw")
    op.drop_index("ix_raw_am_contacto", table_name="account_move", schema="raw")
