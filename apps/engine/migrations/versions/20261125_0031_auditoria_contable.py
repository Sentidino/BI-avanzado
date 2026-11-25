"""auditoría contable: ejecuciones, resultados por regla, hallazgos, evidencias y eventos

Revision ID: 0031
Revises: 0030
Create Date: 2026-11-25 20:00:00.000000

Sentidiño BI+, fase 03. Una ejecución trabaja sobre la última sincronización completada y no se
repite si nada cambia (clave de idempotencia). Cada regla deja su resultado con la población
elegible, la evaluada y las excepciones; un resultado «conforme» solo existe si la regla se ha
ejecutado. Los hallazgos tienen una huella estable por regla, empresa y objeto, y su historia
queda en eventos que no se pueden modificar.
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0031"
down_revision: str | None = "0030"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def _tenant() -> sa.Column:  # type: ignore[type-arg]
    return sa.Column(
        "tenant_id",
        postgresql.UUID(as_uuid=True),
        sa.ForeignKey("tenants.id", ondelete="CASCADE"),
        nullable=False,
    )


def upgrade() -> None:
    op.create_table(
        "audit_runs",
        sa.Column("id", sa.BigInteger(), sa.Identity(always=True), nullable=False),
        _tenant(),
        sa.Column(
            "sync_run_id",
            sa.BigInteger(),
            sa.ForeignKey("sync_runs.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.Column("clave", sa.Text(), nullable=False),
        sa.Column("corte", sa.Date(), nullable=False),
        sa.Column("version_catalogo", sa.Integer(), nullable=False),
        sa.Column("version_reglas", sa.String(length=40), nullable=False),
        sa.Column("estado", sa.String(length=10), server_default="en_curso", nullable=False),
        sa.Column(
            "iniciado", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.Column("finalizado", sa.DateTime(timezone=True), nullable=True),
        sa.Column(
            "iniciado_por",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("users.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.Column("error", sa.Text(), nullable=True),
        sa.PrimaryKeyConstraint("id"),
        sa.CheckConstraint(
            "estado IN ('en_curso', 'completa', 'error')", name="ck_audit_runs_estado"
        ),
    )
    op.create_index("uq_audit_runs_clave", "audit_runs", ["tenant_id", "clave"], unique=True)
    op.create_index("ix_audit_runs_tenant", "audit_runs", ["tenant_id", "iniciado"])

    op.create_table(
        "audit_rule_results",
        sa.Column("id", sa.BigInteger(), sa.Identity(always=True), nullable=False),
        _tenant(),
        sa.Column(
            "run_id",
            sa.BigInteger(),
            sa.ForeignKey("audit_runs.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("regla", sa.String(length=8), nullable=False),
        sa.Column("version", sa.Integer(), nullable=False),
        sa.Column("estado", sa.String(length=14), nullable=False),
        sa.Column("poblacion", sa.Integer(), nullable=False),
        sa.Column("evaluados", sa.Integer(), nullable=False),
        sa.Column("excepciones", sa.Integer(), nullable=False),
        sa.Column("motivo", sa.Text(), nullable=True),
        sa.PrimaryKeyConstraint("id"),
        sa.CheckConstraint(
            "estado IN ('PASS', 'FAIL', 'REVIEW', 'NOT_TESTED', 'NOT_APPLICABLE')",
            name="ck_audit_rule_results_estado",
        ),
    )
    op.create_index(
        "uq_audit_rule_results_run", "audit_rule_results", ["run_id", "regla"], unique=True
    )

    op.create_table(
        "audit_findings",
        sa.Column("id", sa.BigInteger(), sa.Identity(always=True), nullable=False),
        _tenant(),
        sa.Column("huella", sa.Text(), nullable=False),
        sa.Column("regla", sa.String(length=8), nullable=False),
        sa.Column("regla_version", sa.Integer(), nullable=False),
        sa.Column("empresa_id", sa.BigInteger(), nullable=True),
        sa.Column("titulo", sa.Text(), nullable=False),
        sa.Column("naturaleza", sa.String(length=16), nullable=False),
        sa.Column("severidad", sa.String(length=8), nullable=False),
        sa.Column("confianza", sa.String(length=6), nullable=False),
        sa.Column("estado", sa.String(length=24), server_default="abierto", nullable=False),
        sa.Column("importe_observado", sa.Numeric(24, 2), nullable=True),
        sa.Column("impacto_confirmado", sa.Numeric(24, 2), nullable=True),
        sa.Column("hechos", postgresql.JSONB(), server_default=sa.text("'[]'::jsonb"), nullable=False),
        sa.Column(
            "hipotesis", postgresql.JSONB(), server_default=sa.text("'[]'::jsonb"), nullable=False
        ),
        sa.Column(
            "falta_evidencia",
            postgresql.JSONB(),
            server_default=sa.text("'[]'::jsonb"),
            nullable=False,
        ),
        sa.Column(
            "impacto", postgresql.JSONB(), server_default=sa.text("'[]'::jsonb"), nullable=False
        ),
        sa.Column("propuesta", sa.Text(), nullable=False),
        sa.Column("prueba_cierre", sa.Text(), nullable=False),
        sa.Column("huella_evidencia", sa.String(length=64), nullable=False),
        sa.Column(
            "primera_ejecucion_id",
            sa.BigInteger(),
            sa.ForeignKey("audit_runs.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.Column(
            "ultima_ejecucion_id",
            sa.BigInteger(),
            sa.ForeignKey("audit_runs.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.Column(
            "responsable_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("users.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.Column("vence", sa.Date(), nullable=True),
        sa.Column("revision", sa.Integer(), server_default=sa.text("1"), nullable=False),
        sa.Column(
            "creado", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.Column(
            "actualizado", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.PrimaryKeyConstraint("id"),
        sa.CheckConstraint(
            "naturaleza IN ('error_confirmado', 'anomalia', 'mejora', 'tecnica')",
            name="ck_audit_findings_naturaleza",
        ),
        sa.CheckConstraint(
            "severidad IN ('critica', 'alta', 'media', 'leve')", name="ck_audit_findings_severidad"
        ),
        sa.CheckConstraint(
            "confianza IN ('alta', 'media', 'baja')", name="ck_audit_findings_confianza"
        ),
        sa.CheckConstraint(
            "estado IN ('abierto', 'en_revision', 'confirmado', 'descartado', 'accion_pendiente',"
            " 'pendiente_verificacion', 'cerrado')",
            name="ck_audit_findings_estado",
        ),
    )
    op.create_index("uq_audit_findings_huella", "audit_findings", ["tenant_id", "huella"], unique=True)
    op.create_index("ix_audit_findings_estado", "audit_findings", ["tenant_id", "estado", "severidad"])

    op.create_table(
        "audit_evidence",
        sa.Column("id", sa.BigInteger(), sa.Identity(always=True), nullable=False),
        _tenant(),
        sa.Column(
            "finding_id",
            sa.BigInteger(),
            sa.ForeignKey("audit_findings.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("modelo", sa.String(length=60), nullable=False),
        sa.Column("registro_id", sa.BigInteger(), nullable=False),
        sa.Column("referencia", sa.Text(), nullable=True),
        sa.Column("fecha", sa.Date(), nullable=True),
        sa.Column("importe", sa.Numeric(24, 2), nullable=True),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index(
        "uq_audit_evidence_registro",
        "audit_evidence",
        ["finding_id", "modelo", "registro_id"],
        unique=True,
    )

    op.create_table(
        "audit_finding_events",
        sa.Column("id", sa.BigInteger(), sa.Identity(always=True), nullable=False),
        _tenant(),
        sa.Column(
            "finding_id",
            sa.BigInteger(),
            sa.ForeignKey("audit_findings.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column(
            "fecha", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.Column(
            "actor_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("users.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.Column("tipo", sa.String(length=12), nullable=False),
        sa.Column("estado_anterior", sa.String(length=24), nullable=True),
        sa.Column("estado_nuevo", sa.String(length=24), nullable=True),
        sa.Column("motivo", sa.Text(), nullable=True),
        sa.Column(
            "run_id",
            sa.BigInteger(),
            sa.ForeignKey("audit_runs.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.PrimaryKeyConstraint("id"),
        sa.CheckConstraint(
            "tipo IN ('detectado', 'reaparece', 'estado')", name="ck_audit_finding_events_tipo"
        ),
    )
    op.create_index("ix_audit_finding_events_finding", "audit_finding_events", ["finding_id", "id"])
    # La historia de un hallazgo no se reescribe: solo se añaden eventos. Borrar sigue siendo
    # posible (al borrar el hallazgo o el cliente), modificar no.
    op.execute(
        "CREATE FUNCTION audit_finding_events_inmutable() RETURNS trigger AS $$ "
        "BEGIN RAISE EXCEPTION 'Los eventos de un hallazgo no se pueden modificar'; END; "
        "$$ LANGUAGE plpgsql"
    )
    op.execute(
        "CREATE TRIGGER audit_finding_events_no_update BEFORE UPDATE ON audit_finding_events "
        "FOR EACH ROW EXECUTE FUNCTION audit_finding_events_inmutable()"
    )


def downgrade() -> None:
    op.execute("DROP TRIGGER IF EXISTS audit_finding_events_no_update ON audit_finding_events")
    op.execute("DROP FUNCTION IF EXISTS audit_finding_events_inmutable()")
    op.drop_table("audit_finding_events")
    op.drop_table("audit_evidence")
    op.drop_table("audit_findings")
    op.drop_table("audit_rule_results")
    op.drop_table("audit_runs")
