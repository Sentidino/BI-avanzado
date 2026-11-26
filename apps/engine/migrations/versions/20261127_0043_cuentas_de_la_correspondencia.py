"""cuentas del libro en la correspondencia entre libro y declaración

Revision ID: 0043
Revises: 0042
Create Date: 2026-11-27 12:00:00.000000

Sentidiño BI+, 05b-9. Para conciliar las retenciones con los modelos 111 y 115 no basta con saber
qué casillas suman: el plan de cuentas no distingue por sí solo qué retenciones van a cada modelo.
La correspondencia guarda también los prefijos de las cuentas del libro, que indica el cliente.
En el 303 (cuenta 477) no hace falta: queda a NULL.
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0043"
down_revision: str | None = "0042"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column("tax_box_map", sa.Column("cuentas", postgresql.JSONB(), nullable=True))
    op.create_check_constraint(
        "ck_tax_box_map_cuentas",
        "tax_box_map",
        "cuentas IS NULL OR jsonb_array_length(cuentas) > 0",
    )


def downgrade() -> None:
    op.drop_constraint("ck_tax_box_map_cuentas", "tax_box_map", type_="check")
    op.drop_column("tax_box_map", "cuentas")
