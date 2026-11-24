"""Acceso a PostgreSQL."""

from collections.abc import Iterator
from functools import lru_cache

from sqlalchemy import Engine, create_engine, text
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
        # Un error de base de datos no arrastra al registro los valores de la consulta
        # (nombres de clientes, texto buscado).
        hide_parameters=True,
    )


# Tope de una consulta de lectura. La sincronización no lo usa: refrescar las vistas tarda más.
READ_TIMEOUT_SECONDS = 30


def limit_statement_time(db: Session, seconds: int = READ_TIMEOUT_SECONDS) -> None:
    """Corta en el servidor las consultas de esta transacción que tarden más de la cuenta.

    Es SET LOCAL: vale hasta el final de la transacción, así que no se cuela en otras peticiones
    aunque la conexión pase por un pool.
    """
    db.execute(text(f"SET LOCAL statement_timeout = {int(seconds) * 1000}"))


def get_session() -> Iterator[Session]:
    with Session(get_engine()) as session:
        yield session
