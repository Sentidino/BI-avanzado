"""narrativa verificada de los informes de BI+

Revision ID: 0049
Revises: 0048
Create Date: 2026-11-29 14:00:00.000000

Sentidiño BI+, 07c. Claude redacta, a petición, la narrativa de un informe solo con los resultados
del motor y la app la verifica antes de guardarla. Aquí queda lo que pasó la verificación, con la
huella de los datos sobre los que se escribió: si los datos cambian, la narrativa se marca como
desfasada en lugar de enseñarse como actual. Lo suprimido se guarda sin su texto, solo con el motivo.
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0049"
down_revision: str | None = "0048"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "report_narratives",
        sa.Column("id", sa.BigInteger(), sa.Identity(always=True), primary_key=True),
        sa.Column(
            "tenant_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("tenants.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("report_slug", sa.String(60), nullable=False),
        sa.Column(
            "user_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("users.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.Column("alcance", postgresql.JSONB(), nullable=False),
        sa.Column("corte", sa.String(40), nullable=True),
        sa.Column("huella_datos", sa.String(64), nullable=False),
        sa.Column("contenido", postgresql.JSONB(), nullable=False),
        sa.Column("model", sa.String(100), nullable=False),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.CheckConstraint("length(huella_datos) = 64", name="ck_report_narratives_huella"),
    )
    op.create_index(
        "ix_report_narratives_informe", "report_narratives", ["tenant_id", "report_slug", "id"]
    )


def downgrade() -> None:
    op.drop_index("ix_report_narratives_informe", table_name="report_narratives")
    op.drop_table("report_narratives")
