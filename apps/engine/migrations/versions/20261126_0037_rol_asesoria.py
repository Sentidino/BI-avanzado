"""rol de asesoría

Revision ID: 0037
Revises: 0036
Create Date: 2026-11-26 19:00:00.000000

Sentidiño BI+, 05b-2 (decisión D7). La asesoría del cliente consulta como un lector y además
puede configurar la fiscalidad y cargar declaraciones: no cabe en la escala lineal de roles, así
que sus permisos se deciden por capacidad en la interfaz. Aquí solo se admite el valor del rol.
"""

from collections.abc import Sequence

from alembic import op

revision: str = "0037"
down_revision: str | None = "0036"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

OLD = "role IN ('sentidino_admin', 'cliente_admin', 'lector')"
NEW = "role IN ('sentidino_admin', 'cliente_admin', 'asesoria', 'lector')"


def upgrade() -> None:
    op.drop_constraint("ck_users_role", "users", type_="check")
    op.create_check_constraint("ck_users_role", "users", NEW)


def downgrade() -> None:
    # Quien fuera asesoría vuelve a ser lector: conserva la consulta y pierde lo fiscal.
    op.execute("UPDATE users SET role = 'lector' WHERE role = 'asesoria'")
    op.execute("DELETE FROM role_modules WHERE role = 'asesoria'")
    op.drop_constraint("ck_users_role", "users", type_="check")
    op.create_check_constraint("ck_users_role", "users", OLD)
