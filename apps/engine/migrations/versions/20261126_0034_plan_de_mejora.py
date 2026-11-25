"""plan de mejora: acciones con su cuantificación, grupo de solape y verificación

Revision ID: 0034
Revises: 0033
Create Date: 2026-11-26 15:00:00.000000

Sentidiño BI+, fase 04b. Una acción de mejora lleva su hipótesis, su responsable, su plazo y su
cuantificación (importes `NUMERIC`). Las acciones que comparten base de ahorro comparten
`grupo_solape`: el motor no las suma. El resultado verificado se guarda aparte de lo previsto.
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0034"
down_revision: str | None = "0033"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

WHEN = sa.DateTime(timezone=True)
MONEY = sa.Numeric(24, 2)


def upgrade() -> None:
    op.create_table(
        "improvement_actions",
        sa.Column("id", sa.BigInteger(), sa.Identity(always=True), primary_key=True),
        sa.Column(
            "tenant_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("tenants.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("titulo", sa.String(200), nullable=False),
        sa.Column("problema", sa.Text(), nullable=False),
        sa.Column("hipotesis_causal", sa.Text(), nullable=True),
        sa.Column("acciones", sa.Text(), nullable=False),
        sa.Column("hallazgo_id", sa.BigInteger(), nullable=True),
        sa.Column(
            "responsable_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("users.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.Column("vence", sa.Date(), nullable=True),
        sa.Column("prioridad", sa.String(8), nullable=False, server_default="media"),
        sa.Column("esfuerzo", sa.String(8), nullable=False, server_default="medio"),
        sa.Column("confianza", sa.String(8), nullable=False, server_default="media"),
        sa.Column("beneficio_bruto_anual", MONEY, nullable=False, server_default="0"),
        sa.Column("coste_inicial", MONEY, nullable=False, server_default="0"),
        sa.Column("coste_recurrente_anual", MONEY, nullable=False, server_default="0"),
        # Mes natural (1 a 12) desde el que la acción tiene efecto en el primer año.
        sa.Column("mes_inicio_efecto", sa.SmallInteger(), nullable=False, server_default="1"),
        sa.Column("grupo_solape", sa.String(60), nullable=True),
        sa.Column("metrica_validacion", sa.Text(), nullable=True),
        sa.Column("limitaciones", sa.Text(), nullable=True),
        sa.Column("estado", sa.String(12), nullable=False, server_default="propuesta"),
        sa.Column("resultado_verificado", MONEY, nullable=True),
        sa.Column("fecha_verificacion", sa.Date(), nullable=True),
        sa.Column("revision", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("creado", WHEN, server_default=sa.text("now()"), nullable=False),
        sa.Column("actualizado", WHEN, server_default=sa.text("now()"), nullable=False),
        sa.CheckConstraint(
            "prioridad IN ('alta', 'media', 'baja')", name="ck_improvement_actions_prioridad"
        ),
        sa.CheckConstraint(
            "esfuerzo IN ('bajo', 'medio', 'alto')", name="ck_improvement_actions_esfuerzo"
        ),
        sa.CheckConstraint(
            "confianza IN ('alta', 'media', 'baja')", name="ck_improvement_actions_confianza"
        ),
        sa.CheckConstraint(
            "estado IN ('propuesta', 'aprobada', 'en_curso', 'completada', 'verificada', "
            "'descartada')",
            name="ck_improvement_actions_estado",
        ),
        sa.CheckConstraint(
            "mes_inicio_efecto BETWEEN 1 AND 12", name="ck_improvement_actions_mes"
        ),
        sa.CheckConstraint(
            "beneficio_bruto_anual >= 0 AND coste_inicial >= 0 AND coste_recurrente_anual >= 0",
            name="ck_improvement_actions_importes",
        ),
    )
    op.create_index(
        "ix_improvement_actions_tenant", "improvement_actions", ["tenant_id", "estado", "vence"]
    )


def downgrade() -> None:
    op.drop_index("ix_improvement_actions_tenant", table_name="improvement_actions")
    op.drop_table("improvement_actions")
