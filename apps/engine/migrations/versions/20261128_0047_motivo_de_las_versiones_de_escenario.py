"""motivo de cada versión de un escenario

Revision ID: 0047
Revises: 0046
Create Date: 2026-11-28 12:00:00.000000

Sentidiño BI+, 06b. Editar los supuestos de un escenario nunca modifica una versión publicada: crea
una revisión nueva. El motivo dice qué se quiso probar con ella.
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0047"
down_revision: str | None = "0046"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column("scenario_versions", sa.Column("motivo", sa.Text(), nullable=True))
    op.create_check_constraint(
        "ck_scenario_versions_motivo",
        "scenario_versions",
        "motivo IS NULL OR length(trim(motivo)) >= 3",
    )


def downgrade() -> None:
    op.drop_constraint("ck_scenario_versions_motivo", "scenario_versions", type_="check")
    op.drop_column("scenario_versions", "motivo")
