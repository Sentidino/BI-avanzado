"""previsiones por empresa

Revision ID: 0059
Revises: 0058
Create Date: 2026-11-29 21:00:00.000000

Multiempresa, MULTI-2b. Las previsiones se guardaban una por cliente; con varias empresas en
Odoo hace falta una por empresa. `company_id` es la empresa de Odoo, y 0 la previsión de todas
las empresas juntas (la que ya existía: las filas actuales pasan a valer 0 sin tocarlas).
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0059"
down_revision: str | None = "0058"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        "forecasts",
        sa.Column("company_id", sa.Integer(), server_default="0", nullable=False),
    )
    op.drop_constraint("forecasts_pkey", "forecasts", type_="primary")
    op.create_primary_key("forecasts_pkey", "forecasts", ["tenant_id", "company_id", "kind", "key"])


def downgrade() -> None:
    # Solo la previsión de todas las empresas cabe en el modelo anterior.
    op.execute("DELETE FROM forecasts WHERE company_id <> 0")
    op.drop_constraint("forecasts_pkey", "forecasts", type_="primary")
    op.create_primary_key("forecasts_pkey", "forecasts", ["tenant_id", "kind", "key"])
    op.drop_column("forecasts", "company_id")
