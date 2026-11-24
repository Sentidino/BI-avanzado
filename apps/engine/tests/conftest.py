"""Fixtures comunes. Los tests de base de datos usan un PostgreSQL real (TEST_DATABASE_URL)."""

import os
from collections.abc import Iterator

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import Engine, text

TEST_SECRET = "secreto-de-pruebas"
DEFAULT_TEST_DB = "postgresql://postgres@localhost:5433/sentidino_test"

# Se fijan antes de importar el motor para que la configuración las lea.
os.environ["DATABASE_URL"] = os.environ.get("TEST_DATABASE_URL", DEFAULT_TEST_DB)
os.environ["ENGINE_SHARED_SECRET"] = TEST_SECRET
# Clave de cifrado solo para pruebas (32 bytes a cero).
os.environ["CREDENTIALS_ENCRYPTION_KEY"] = "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA="


@pytest.fixture
def client() -> TestClient:
    from engine.main import app

    return TestClient(app)


@pytest.fixture
def auth_headers() -> dict[str, str]:
    return {"X-Engine-Secret": TEST_SECRET}


@pytest.fixture
def clean_db() -> Iterator[Engine]:
    """Base de datos vacía, sin tablas, antes y después de cada test de migraciones."""
    from engine.db import get_engine

    engine = get_engine()

    def reset() -> None:
        with engine.begin() as conn:
            for schema in ("mart", "raw", "public"):
                conn.execute(text(f"DROP SCHEMA IF EXISTS {schema} CASCADE"))
            conn.execute(text("CREATE SCHEMA public"))

    reset()
    yield engine
    reset()


@pytest.fixture
def migrated_db(clean_db: Engine) -> Engine:
    from alembic import command

    from engine.migrate import alembic_config

    command.upgrade(alembic_config(), "head")
    return clean_db


@pytest.fixture(scope="module")
def ledger_db() -> Iterator[tuple[Engine, str]]:
    """El libro se carga una vez para todo el módulo: los tests solo leen."""
    from alembic import command

    from engine.db import get_engine
    from engine.migrate import alembic_config

    engine = get_engine()

    def reset() -> None:
        with engine.begin() as conn:
            for schema in ("mart", "raw", "public"):
                conn.execute(text(f"DROP SCHEMA IF EXISTS {schema} CASCADE"))
            conn.execute(text("CREATE SCHEMA public"))

    reset()
    command.upgrade(alembic_config(), "head")
    with engine.begin() as conn:
        tenant = str(
            conn.execute(
                text("INSERT INTO tenants (slug, name) VALUES ('demo', 'Demo') RETURNING id")
            ).scalar_one()
        )
    from tests.support.ledger import load_ledger

    load_ledger(engine, tenant)
    yield engine, tenant
    reset()


@pytest.fixture
def db(migrated_db: Engine) -> Iterator[tuple[Engine, str]]:
    """Base migrada con un cliente vacío, para los tests del CRM."""
    with migrated_db.begin() as conn:
        tenant = str(
            conn.execute(
                text("INSERT INTO tenants (slug, name) VALUES ('crm', 'CRM') RETURNING id")
            ).scalar_one()
        )
    yield migrated_db, tenant
