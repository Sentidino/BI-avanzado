"""reparar objetivos e instantáneas si la 0017 no llegó a aplicarse

Revision ID: 0020
Revises: 0019
Create Date: 2026-11-25 10:00:00.000000

En producción, la vista previa de una rama sin fusionar aplicó otra migración con el mismo
número 0017 sobre la base compartida. Nuestra 0017 se dio por aplicada sin crear
`sales_targets` ni `pipeline_snapshots`, y la 0018 y la 0019 se aplicaron encima.

Esta migración crea las dos tablas si faltan, exactamente como lo hace la 0017. En una base
sana no hace nada.
"""

import importlib.util
from collections.abc import Sequence
from pathlib import Path

from alembic import op
from sqlalchemy import text

revision: str = "0020"
down_revision: str | None = "0019"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

TABLES = ("sales_targets", "pipeline_snapshots")


def _missing() -> list[str]:
    bind = op.get_bind()
    return [
        table
        for table in TABLES
        if bind.execute(text("SELECT to_regclass(:name)"), {"name": f"public.{table}"}).scalar()
        is None
    ]


def upgrade() -> None:
    missing = _missing()
    if not missing:
        return
    if len(missing) != len(TABLES):
        raise RuntimeError(
            f"Solo falta parte de la migración 0017 ({', '.join(missing)}): revisar a mano."
        )
    # La definición es la de la 0017: se reutiliza para que no haya dos versiones distintas.
    path = Path(__file__).with_name("20261124_0017_objetivos_e_instantaneas.py")
    spec = importlib.util.spec_from_file_location("migracion_0017", path)
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    module.upgrade()


def downgrade() -> None:
    # Las tablas pertenecen a la 0017: se quitan al deshacer aquella, no esta.
    pass
