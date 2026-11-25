"""asignación de responsable y vencimiento de los hallazgos

Revision ID: 0033
Revises: 0032
Create Date: 2026-11-26 12:00:00.000000

Sentidiño BI+, fase 03c. Un hallazgo puede tener responsable y fecha de vencimiento; cada cambio
queda en su cronología, que solo admite altas, con un nuevo tipo de evento.
"""

from collections.abc import Sequence

from alembic import op

revision: str = "0033"
down_revision: str | None = "0032"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.drop_constraint("ck_audit_finding_events_tipo", "audit_finding_events", type_="check")
    op.create_check_constraint(
        "ck_audit_finding_events_tipo",
        "audit_finding_events",
        "tipo IN ('detectado', 'reaparece', 'estado', 'asignacion')",
    )


def downgrade() -> None:
    op.execute("DELETE FROM audit_finding_events WHERE tipo = 'asignacion'")
    op.drop_constraint("ck_audit_finding_events_tipo", "audit_finding_events", type_="check")
    op.create_check_constraint(
        "ck_audit_finding_events_tipo",
        "audit_finding_events",
        "tipo IN ('detectado', 'reaparece', 'estado')",
    )
