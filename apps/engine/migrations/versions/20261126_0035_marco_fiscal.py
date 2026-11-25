"""marco fiscal: ajustes por cliente y registro de reglas normativas verificables

Revision ID: 0035
Revises: 0034
Create Date: 2026-11-26 18:00:00.000000

Sentidiño BI+, fase 05a. El territorio fiscal de cada cliente decide qué reglas pueden aplicarse
(no se supone nada: sin territorio, todo queda en revisión humana). El registro de reglas
normativas guarda su base legal, fuente oficial, artículo y vigencia; solo una regla `verified`,
con revisor y fecha, puede activar un cálculo jurídico. La base de datos lo garantiza.
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0035"
down_revision: str | None = "0034"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

WHEN = sa.DateTime(timezone=True)
TERRITORIES = "'peninsula_baleares', 'canarias', 'ceuta_melilla', 'alava', 'bizkaia', 'gipuzkoa', 'navarra'"


def _tenant() -> sa.Column:  # type: ignore[type-arg]
    return sa.Column(
        "tenant_id",
        postgresql.UUID(as_uuid=True),
        sa.ForeignKey("tenants.id", ondelete="CASCADE"),
        nullable=False,
    )


def upgrade() -> None:
    op.create_table(
        "tax_settings",
        sa.Column(
            "tenant_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("tenants.id", ondelete="CASCADE"),
            primary_key=True,
        ),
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
        sa.CheckConstraint(
            f"territorio IS NULL OR territorio IN ({TERRITORIES})", name="ck_tax_settings_territorio"
        ),
    )
    op.create_table(
        "tax_rules",
        sa.Column("id", sa.BigInteger(), sa.Identity(always=True), primary_key=True),
        _tenant(),
        sa.Column("rule_id", sa.String(40), nullable=False),
        sa.Column("version", sa.Integer(), nullable=False),
        sa.Column("jurisdiction", sa.String(24), nullable=False),
        sa.Column("tax", sa.String(16), nullable=False),
        sa.Column("legal_basis", sa.Text(), nullable=True),
        sa.Column("official_url", sa.Text(), nullable=True),
        sa.Column("article", sa.Text(), nullable=True),
        sa.Column("publication_date", sa.Date(), nullable=True),
        sa.Column("effective_from", sa.Date(), nullable=True),
        sa.Column("effective_to", sa.Date(), nullable=True),
        sa.Column("entity_conditions", sa.Text(), nullable=True),
        sa.Column("exceptions", sa.Text(), nullable=True),
        sa.Column("transition_rules", sa.Text(), nullable=True),
        sa.Column("evidence_requirements", sa.Text(), nullable=True),
        sa.Column("reviewer", sa.String(200), nullable=True),
        sa.Column("approved_at", WHEN, nullable=True),
        sa.Column(
            "approved_by",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("users.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.Column("status", sa.String(10), nullable=False, server_default="draft"),
        sa.Column("creado", WHEN, server_default=sa.text("now()"), nullable=False),
        sa.Column("actualizado", WHEN, server_default=sa.text("now()"), nullable=False),
        sa.CheckConstraint(
            f"jurisdiction IN ({TERRITORIES})", name="ck_tax_rules_jurisdiction"
        ),
        sa.CheckConstraint(
            "tax IN ('iva', 'is', 'retenciones', 'irpf', 'otros')", name="ck_tax_rules_tax"
        ),
        sa.CheckConstraint("status IN ('draft', 'verified', 'retired')", name="ck_tax_rules_status"),
        sa.CheckConstraint("version >= 1", name="ck_tax_rules_version"),
        sa.CheckConstraint(
            "effective_to IS NULL OR effective_from IS NULL OR effective_to >= effective_from",
            name="ck_tax_rules_vigencia",
        ),
        # Solo una regla con fuente, artículo, vigencia, revisor y fecha de aprobación puede estar
        # verificada. Si falta algo, no se puede activar ningún cálculo jurídico.
        sa.CheckConstraint(
            "status <> 'verified' OR (legal_basis IS NOT NULL AND official_url IS NOT NULL "
            "AND article IS NOT NULL AND effective_from IS NOT NULL AND reviewer IS NOT NULL "
            "AND approved_at IS NOT NULL)",
            name="ck_tax_rules_verificada_completa",
        ),
    )
    op.create_index("uq_tax_rules_version", "tax_rules", ["tenant_id", "rule_id", "version"], unique=True)


def downgrade() -> None:
    op.drop_index("uq_tax_rules_version", table_name="tax_rules")
    op.drop_table("tax_rules")
    op.drop_table("tax_settings")
