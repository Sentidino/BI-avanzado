"""Entorno de Alembic: la URL sale de DATABASE_URL, nunca de alembic.ini."""

from logging.config import fileConfig

from alembic import context

from engine.db import get_engine
from engine.models import Base
from engine.sync import tables as _raw_tables  # noqa: F401 - registra las tablas raw

config = context.config
if config.config_file_name is not None:
    # Sin desactivar los loggers ya creados: al migrar dentro de la app o de los tests,
    # el resto de registros debe seguir funcionando.
    fileConfig(config.config_file_name, disable_existing_loggers=False)

target_metadata = Base.metadata


def _include_name(name: str | None, type_: str, parent_names: object) -> bool:
    return name in (None, "raw") if type_ == "schema" else True


def run_migrations_online() -> None:
    with get_engine().connect() as connection:
        context.configure(
            connection=connection,
            target_metadata=target_metadata,
            compare_type=True,
            # Además de `public`, las tablas del esquema `raw`. Las vistas de `mart` se
            # escriben a mano en las migraciones.
            include_schemas=True,
            include_name=_include_name,
            compare_server_default=True,
        )
        with context.begin_transaction():
            context.run_migrations()


if context.is_offline_mode():
    raise RuntimeError("Las migraciones se ejecutan siempre contra una base de datos real.")

run_migrations_online()
