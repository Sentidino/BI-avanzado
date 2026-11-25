"""generador de publicaciones de LinkedIn: autores y borradores

Revision ID: 0024
Revises: 0023
Create Date: 2026-11-25 18:00:00.000000

Cada cliente configura sus autores (personas o la página de la empresa) con su voz. Cada
generación guarda los tres borradores de Claude, el elegido, su texto editado, versión, estado y,
si se publica, el enlace y la campaña. Nada se publica desde la app.
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0024"
down_revision: str | None = "0023"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def _tenant() -> sa.Column:  # type: ignore[type-arg]
    return sa.Column(
        "tenant_id",
        postgresql.UUID(as_uuid=True),
        sa.ForeignKey("tenants.id", ondelete="CASCADE"),
        nullable=False,
    )


def _created() -> sa.Column:  # type: ignore[type-arg]
    return sa.Column(
        "created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
    )


def upgrade() -> None:
    op.create_table(
        "linkedin_authors",
        sa.Column("id", sa.BigInteger(), sa.Identity(always=True), primary_key=True),
        _tenant(),
        sa.Column("nombre", sa.String(length=120), nullable=False),
        sa.Column("tipo", sa.String(length=10), nullable=False),
        sa.Column("voz", sa.Text(), server_default="", nullable=False),
        sa.Column("activo", sa.Boolean(), server_default=sa.text("true"), nullable=False),
        _created(),
        sa.CheckConstraint("tipo IN ('persona', 'empresa')", name="ck_linkedin_authors_tipo"),
    )
    op.create_table(
        "linkedin_drafts",
        sa.Column("id", sa.BigInteger(), sa.Identity(always=True), primary_key=True),
        _tenant(),
        sa.Column(
            "user_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("users.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.Column(
            "author_id",
            sa.BigInteger(),
            sa.ForeignKey("linkedin_authors.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.Column("entrada", postgresql.JSONB(), nullable=False),
        sa.Column("salida", postgresql.JSONB(), nullable=False),
        sa.Column("estado", sa.String(length=12), server_default="borrador", nullable=False),
        sa.Column("elegido", sa.SmallInteger(), nullable=True),
        sa.Column("texto_final", sa.Text(), nullable=True),
        sa.Column("version", sa.Integer(), server_default=sa.text("1"), nullable=False),
        sa.Column("enlace", sa.String(length=500), nullable=True),
        sa.Column("campana", sa.String(length=120), nullable=True),
        sa.Column("model", sa.String(length=100), nullable=False),
        _created(),
        sa.Column(
            "updated_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.CheckConstraint(
            "estado IN ('borrador', 'elegido', 'publicado', 'descartado')",
            name="ck_linkedin_drafts_estado",
        ),
    )
    op.create_index("ix_linkedin_drafts_tenant", "linkedin_drafts", ["tenant_id", "created_at"])


def downgrade() -> None:
    op.drop_index("ix_linkedin_drafts_tenant", table_name="linkedin_drafts")
    op.drop_table("linkedin_drafts")
    op.drop_table("linkedin_authors")
