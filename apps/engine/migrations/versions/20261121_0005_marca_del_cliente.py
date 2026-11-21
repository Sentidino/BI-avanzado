"""marca del cliente

Revision ID: 0005
Revises: 0004
Create Date: 2026-11-21 11:00:00.000000
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0005"
down_revision: str | None = "0004"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    # Marca configurable por cliente: nombre visible, color de acento y logotipo.
    op.add_column("tenants", sa.Column("brand_name", sa.String(length=60), nullable=True))
    op.add_column("tenants", sa.Column("brand_color", sa.String(length=7), nullable=True))
    # Logotipo pequeño guardado como data URL (PNG, JPEG o WebP).
    op.add_column("tenants", sa.Column("brand_logo", sa.Text(), nullable=True))
    op.create_check_constraint(
        "ck_tenants_brand_color", "tenants", "brand_color IS NULL OR brand_color ~ '^#[0-9a-f]{6}$'"
    )
    op.create_check_constraint(
        "ck_tenants_brand_logo", "tenants", "brand_logo IS NULL OR length(brand_logo) <= 200000"
    )


def downgrade() -> None:
    op.drop_constraint("ck_tenants_brand_logo", "tenants", type_="check")
    op.drop_constraint("ck_tenants_brand_color", "tenants", type_="check")
    op.drop_column("tenants", "brand_logo")
    op.drop_column("tenants", "brand_color")
    op.drop_column("tenants", "brand_name")
