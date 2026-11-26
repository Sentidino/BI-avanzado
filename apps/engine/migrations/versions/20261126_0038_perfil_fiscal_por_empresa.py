"""perfil fiscal por empresa y fecha de inicio

Revision ID: 0038
Revises: 0037
Create Date: 2026-11-26 20:00:00.000000

Sentidiño BI+, 05b-3 (decisión D8). El territorio y el régimen fiscal dejan de ser del cliente y
pasan a ser de cada empresa de Odoo, con fecha de inicio: un cliente puede tener empresas en
territorios distintos y una empresa puede cambiar de régimen. Lo que el cliente tenía indicado se
copia a todas sus empresas «desde siempre» (1900-01-01), que es como se aplicaba hasta ahora.
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0038"
down_revision: str | None = "0037"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

WHEN = sa.DateTime(timezone=True)
TERRITORIES = "'peninsula_baleares', 'canarias', 'ceuta_melilla', 'alava', 'bizkaia', 'gipuzkoa', 'navarra'"


def _columns() -> list[sa.Column]:  # type: ignore[type-arg]
    return [
        sa.Column("territorio", sa.String(24), nullable=True),
        # NULL en los tres: «sin indicar». Nunca se supone criterio de caja, SII ni prorrata.
        sa.Column("criterio_caja", sa.Boolean(), nullable=True),
        sa.Column("sii", sa.Boolean(), nullable=True),
        sa.Column("prorrata", sa.Boolean(), nullable=True),
        sa.Column("actualizado", WHEN, server_default=sa.text("now()"), nullable=False),
        sa.Column(
            "actualizado_por",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("users.id", ondelete="SET NULL"),
            nullable=True,
        ),
    ]


def upgrade() -> None:
    op.create_table(
        "tax_profiles",
        sa.Column("id", sa.BigInteger(), sa.Identity(always=True), primary_key=True),
        sa.Column(
            "tenant_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("tenants.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("empresa_id", sa.BigInteger(), nullable=False),
        sa.Column("vigente_desde", sa.Date(), nullable=False),
        *_columns(),
        sa.CheckConstraint(
            f"territorio IS NULL OR territorio IN ({TERRITORIES})", name="ck_tax_profiles_territorio"
        ),
        sa.UniqueConstraint("tenant_id", "empresa_id", "vigente_desde", name="uq_tax_profiles"),
    )
    op.execute(
        "INSERT INTO tax_profiles (tenant_id, empresa_id, vigente_desde, territorio, "
        "criterio_caja, sii, prorrata, actualizado, actualizado_por) "
        "SELECT s.tenant_id, c.odoo_id, DATE '1900-01-01', s.territorio, s.criterio_caja, s.sii, "
        "s.prorrata, s.actualizado, s.actualizado_por "
        "FROM tax_settings s JOIN raw.res_company c ON c.tenant_id = s.tenant_id"
    )
    op.drop_table("tax_settings")


def downgrade() -> None:
    op.create_table(
        "tax_settings",
        sa.Column(
            "tenant_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("tenants.id", ondelete="CASCADE"),
            primary_key=True,
        ),
        *_columns(),
        sa.CheckConstraint(
            f"territorio IS NULL OR territorio IN ({TERRITORIES})", name="ck_tax_settings_territorio"
        ),
    )
    # Vuelve el perfil vigente hoy de la primera empresa de cada cliente: el modelo anterior solo
    # admitía uno por cliente.
    op.execute(
        "INSERT INTO tax_settings (tenant_id, territorio, criterio_caja, sii, prorrata, "
        "actualizado, actualizado_por) "
        "SELECT DISTINCT ON (tenant_id) tenant_id, territorio, criterio_caja, sii, prorrata, "
        "actualizado, actualizado_por FROM tax_profiles WHERE vigente_desde <= CURRENT_DATE "
        "ORDER BY tenant_id, empresa_id, vigente_desde DESC"
    )
    op.drop_table("tax_profiles")
