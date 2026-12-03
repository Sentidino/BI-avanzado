"""altas y bajas de suscripciones: contrato anterior, primer contrato y motivo de cierre

Revision ID: 0059
Revises: 0058
Create Date: 2026-12-03 10:00:00.000000

Solo lectura sobre Odoo. Para separar una suscripción nueva de una renovación hace falta saber de
qué contrato sale cada pedido; para las bajas, el motivo de cierre. Nombres del módulo
`sale_subscription` contrastados con el código de la versión 19 (copia no oficial: el módulo es
Enterprise). Donde no existan, las columnas quedan a NULL.

Lo ya copiado no tiene estos campos: se reinicia el cursor de `sale.order` para releerlo entero.
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0059"
down_revision: str | None = "0058"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

COLUMNS: tuple[tuple[str, sa.types.TypeEngine], ...] = (  # type: ignore[type-arg]
    ("subscription_id", sa.BigInteger()),
    ("origin_order_id", sa.BigInteger()),
    ("close_reason_id", sa.BigInteger()),
    ("close_reason_id_name", sa.Text()),
)


def upgrade() -> None:
    for name, kind in COLUMNS:
        op.add_column("sale_order", sa.Column(name, kind, nullable=True), schema="raw")
    op.execute(
        "UPDATE sync_state SET cursor_write_date = NULL, drain_id = NULL, null_dates_done = false "
        "WHERE model = 'sale.order'"
    )


def downgrade() -> None:
    for name, _ in reversed(COLUMNS):
        op.drop_column("sale_order", name, schema="raw")
