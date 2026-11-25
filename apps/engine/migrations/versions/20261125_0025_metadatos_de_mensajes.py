"""metadatos de los mensajes de las oportunidades y usuarios internos

Revision ID: 0025
Revises: 0024
Create Date: 2026-11-25 20:00:00.000000

Para la salud de las propuestas (informe 14) hace falta saber cuándo se manifestó el comprador y
cuándo el comercial. Decisión de Sentidiño: de los mensajes de Odoo solo se copian metadatos
(fecha, tipo, autor y si es nota interna); el asunto y el cuerpo nunca. Los usuarios internos
(share = False) sirven para saber si el autor es de la casa.
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0025"
down_revision: str | None = "0024"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

WHEN = sa.DateTime(timezone=True)

FACT_MESSAGES = """
    SELECT m.tenant_id, m.odoo_id AS mensaje_id, m.res_id AS oportunidad_id, m.date AS fecha,
           m.message_type AS tipo, m.author_id AS autor_id,
           (COALESCE(m.is_internal, false)
               OR lower(COALESCE(m.subtype_id_name, '')) IN ('note', 'nota')) AS interna,
           CASE
               WHEN m.message_type = 'out_of_office' THEN 'automatica'
               WHEN m.message_type = 'email_outgoing' THEN 'comercial'
               WHEN EXISTS (SELECT 1 FROM raw.res_users u WHERE u.tenant_id = m.tenant_id
                              AND u.partner_id = m.author_id AND NOT COALESCE(u.share, false))
                   THEN 'comercial'
               WHEN m.message_type = 'email' THEN 'comprador'
               -- Un comentario de alguien que no es usuario interno solo se puede atribuir al
               -- comprador si se conocen los usuarios; si no, se trata como gestión interna.
               WHEN m.message_type = 'comment' AND EXISTS (
                   SELECT 1 FROM raw.res_users u WHERE u.tenant_id = m.tenant_id) THEN 'comprador'
               ELSE 'comercial'
           END AS parte
      FROM raw.mail_message m
     WHERE m.model = 'crm.lead' AND m.res_id IS NOT NULL
"""


def _base_columns() -> list[sa.Column]:  # type: ignore[type-arg]
    return [
        sa.Column("tenant_id", sa.UUID(), nullable=False),
        sa.Column("odoo_id", sa.BigInteger(), autoincrement=False, nullable=False),
        sa.Column("company_id", sa.BigInteger(), nullable=True),
        sa.Column("create_date", WHEN, nullable=True),
        sa.Column("write_date", WHEN, nullable=True),
        sa.Column("synced_at", WHEN, server_default=sa.text("now()"), nullable=False),
    ]


def _keys() -> list[sa.Constraint]:
    return [
        sa.ForeignKeyConstraint(["tenant_id"], ["tenants.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("tenant_id", "odoo_id"),
    ]


def upgrade() -> None:
    op.create_table(
        "res_users",
        *_base_columns(),
        sa.Column("name", sa.Text(), nullable=True),
        sa.Column("partner_id", sa.BigInteger(), nullable=True),
        sa.Column("share", sa.Boolean(), nullable=True),
        sa.Column("active", sa.Boolean(), nullable=True),
        *_keys(),
        schema="raw",
    )
    op.create_table(
        "mail_message",
        *_base_columns(),
        sa.Column("model", sa.Text(), nullable=True),
        sa.Column("res_id", sa.BigInteger(), nullable=True),
        sa.Column("date", WHEN, nullable=True),
        sa.Column("message_type", sa.Text(), nullable=True),
        sa.Column("author_id", sa.BigInteger(), nullable=True),
        sa.Column("subtype_id", sa.BigInteger(), nullable=True),
        sa.Column("subtype_id_name", sa.Text(), nullable=True),
        sa.Column("is_internal", sa.Boolean(), nullable=True),
        *_keys(),
        schema="raw",
    )
    op.create_index(
        "ix_raw_message_target", "mail_message", ["tenant_id", "model", "res_id"], schema="raw"
    )
    op.execute(f"CREATE MATERIALIZED VIEW mart.fact_mensajes AS {FACT_MESSAGES}")
    op.execute(
        "CREATE UNIQUE INDEX uq_fact_mensajes ON mart.fact_mensajes (tenant_id, mensaje_id)"
    )
    op.execute(
        "CREATE INDEX ix_fact_mensajes_oportunidad ON mart.fact_mensajes "
        "(tenant_id, oportunidad_id, fecha)"
    )


def downgrade() -> None:
    op.execute("DROP MATERIALIZED VIEW IF EXISTS mart.fact_mensajes")
    op.drop_index("ix_raw_message_target", table_name="mail_message", schema="raw")
    op.drop_table("mail_message", schema="raw")
    op.drop_table("res_users", schema="raw")
