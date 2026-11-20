"""Aplica las migraciones pendientes. Vercel lo ejecuta en cada build del motor."""

import sys
from pathlib import Path

from alembic import command
from alembic.config import Config

from engine.config import get_settings

ROOT = Path(__file__).resolve().parent.parent


def alembic_config() -> Config:
    config = Config(str(ROOT / "alembic.ini"))
    config.set_main_option("script_location", str(ROOT / "migrations"))
    return config


def main() -> int:
    if get_settings().database_url is None:
        print("AVISO: DATABASE_URL no está definida; se omiten las migraciones.")
        return 0
    command.upgrade(alembic_config(), "head")
    print("Migraciones aplicadas.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
