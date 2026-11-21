"""Estado del motor: versión, conexión a base de datos y hora."""

from datetime import UTC, datetime
from time import perf_counter

from fastapi import APIRouter
from pydantic import BaseModel
from sqlalchemy import text
from sqlalchemy.exc import SQLAlchemyError

from engine import __version__
from engine.db import DatabaseNotConfiguredError, get_engine
from engine.metrics.catalog import get_catalog

router = APIRouter()


class DatabaseStatus(BaseModel):
    connected: bool
    latency_ms: int | None = None
    server_version: str | None = None
    migration: str | None = None
    error: str | None = None


class EngineStatus(BaseModel):
    version: str
    time: datetime
    database: DatabaseStatus
    # Métricas disponibles; None si el catálogo no se ha podido cargar.
    catalog_metrics: int | None = None


def count_metrics() -> int | None:
    try:
        return len(get_catalog().metricas)
    except (OSError, ValueError, KeyError):
        return None


def check_database() -> DatabaseStatus:
    try:
        engine = get_engine()
        started = perf_counter()
        with engine.connect() as conn:
            server_version = conn.execute(text("SHOW server_version")).scalar_one()
            has_alembic = conn.execute(text("SELECT to_regclass('alembic_version')")).scalar_one()
            migration = (
                conn.execute(text("SELECT version_num FROM alembic_version")).scalar_one_or_none()
                if has_alembic
                else None
            )
        latency_ms = round((perf_counter() - started) * 1000)
    except DatabaseNotConfiguredError as exc:
        return DatabaseStatus(connected=False, error=str(exc))
    except SQLAlchemyError as exc:
        # Solo el tipo de error: el mensaje del driver puede incluir el host o el usuario.
        return DatabaseStatus(connected=False, error=f"No se pudo conectar ({type(exc).__name__}).")
    return DatabaseStatus(
        connected=True,
        latency_ms=latency_ms,
        server_version=str(server_version),
        migration=migration,
    )


@router.get("/status")
def status() -> EngineStatus:
    return EngineStatus(
        version=__version__,
        time=datetime.now(UTC),
        database=check_database(),
        catalog_metrics=count_metrics(),
    )
