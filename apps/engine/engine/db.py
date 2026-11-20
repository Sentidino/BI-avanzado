"""Acceso a PostgreSQL."""

from collections.abc import Iterator
from functools import lru_cache

from sqlalchemy import Engine, create_engine
from sqlalchemy.orm import Session
from sqlalchemy.pool import NullPool

from engine.config import get_settings, sqlalchemy_url


class DatabaseNotConfiguredError(RuntimeError):
    """Falta DATABASE_URL."""


@lru_cache
def get_engine() -> Engine:
    url = get_settings().database_url
    if url is None:
        raise DatabaseNotConfiguredError("Falta la variable de entorno DATABASE_URL")
    # NullPool: en funciones serverless el pool vive en Neon (pgbouncer), no en el proceso.
    return create_engine(
        sqlalchemy_url(url.get_secret_value()),
        poolclass=NullPool,
        connect_args={"connect_timeout": 10},
    )


def get_session() -> Iterator[Session]:
    with Session(get_engine()) as session:
        yield session
