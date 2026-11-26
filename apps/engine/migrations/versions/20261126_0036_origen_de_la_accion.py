"""origen de una acción del plan de mejora: la recomendación de la que nace

Revision ID: 0036
Revises: 0035
Create Date: 2026-11-26 18:00:00.000000

Sentidiño BI+, TAB-2. Una acción creada desde el tablero de recomendaciones guarda de cuál nace
(`REC-…:empresa`) para no proponerla dos veces. Las acciones escritas a mano no tienen origen.
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0036"
down_revision: str | None = "0035"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column("improvement_actions", sa.Column("origen", sa.String(80), nullable=True))
    op.create_index(
        "ix_improvement_actions_origen",
        "improvement_actions",
        ["tenant_id", "origen"],
        postgresql_where=sa.text("origen IS NOT NULL"),
    )


def downgrade() -> None:
    op.drop_index("ix_improvement_actions_origen", table_name="improvement_actions")
    op.drop_column("improvement_actions", "origen")
