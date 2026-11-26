"""qué casillas de una declaración corresponden a cada concepto

Revision ID: 0042
Revises: 0041
Create Date: 2026-11-27 09:00:00.000000

Sentidiño BI+, 05b-8. Para conciliar el libro con una declaración hay que saber qué casillas del
modelo suman un concepto (por ejemplo, la cuota devengada del 303). Esa correspondencia depende del
formulario y de su versión, y no se escribe de memoria: la indica el cliente o su asesoría, con
fecha de inicio, y queda registrada.
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0042"
down_revision: str | None = "0041"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "tax_box_map",
        sa.Column("id", sa.BigInteger(), sa.Identity(always=True), primary_key=True),
        sa.Column(
            "tenant_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("tenants.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("modelo", sa.String(4), nullable=False),
        sa.Column("concepto", sa.String(30), nullable=False),
        sa.Column("casillas", postgresql.JSONB(), nullable=False),
        sa.Column("vigente_desde", sa.Date(), nullable=False),
        sa.Column(
            "actualizado", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False
        ),
        sa.Column(
            "actualizado_por",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("users.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.CheckConstraint("jsonb_array_length(casillas) > 0", name="ck_tax_box_map_casillas"),
        sa.UniqueConstraint("tenant_id", "modelo", "concepto", "vigente_desde", name="uq_tax_box_map"),
    )


def downgrade() -> None:
    op.drop_table("tax_box_map")
