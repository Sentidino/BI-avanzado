from datetime import datetime

import pytest
from alembic.script import ScriptDirectory
from fastapi.testclient import TestClient
from pydantic import SecretStr
from sqlalchemy import Engine

from engine import __version__
from engine.config import get_settings, sqlalchemy_url
from engine.migrate import alembic_config


def test_health_es_publica(client: TestClient) -> None:
    response = client.get("/health")
    assert response.status_code == 200
    assert response.json() == {"status": "ok"}


def test_status_sin_cabecera_devuelve_401(client: TestClient) -> None:
    assert client.get("/status").status_code == 401


def test_status_con_secreto_incorrecto_devuelve_401(client: TestClient) -> None:
    response = client.get("/status", headers={"X-Engine-Secret": "otro"})
    assert response.status_code == 401


def test_motor_sin_secreto_configurado_no_atiende(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(get_settings(), "engine_shared_secret", None)
    # Ni siquiera una cabecera vacía debe valer cuando falta el secreto.
    assert client.get("/status", headers={"X-Engine-Secret": ""}).status_code == 503


def test_la_documentacion_no_se_publica(client: TestClient) -> None:
    for path in ("/docs", "/redoc", "/openapi.json"):
        assert client.get(path).status_code in (401, 404)


def test_status_devuelve_version_base_de_datos_y_hora(
    client: TestClient, auth_headers: dict[str, str], migrated_db: Engine
) -> None:
    response = client.get("/status", headers=auth_headers)
    assert response.status_code == 200
    body = response.json()
    assert body["version"] == __version__
    assert datetime.fromisoformat(body["time"]).tzinfo is not None
    assert body["database"]["connected"] is True
    assert (
        body["database"]["migration"]
        == ScriptDirectory.from_config(alembic_config()).get_current_head()
    )
    assert body["database"]["server_version"]
    assert body["database"]["error"] is None


def test_status_informa_si_la_base_de_datos_no_responde(
    client: TestClient, auth_headers: dict[str, str], monkeypatch: pytest.MonkeyPatch
) -> None:
    from engine.db import get_engine

    monkeypatch.setattr(
        get_settings(),
        "database_url",
        SecretStr("postgresql://usuario:clave-secreta@127.0.0.1:1/nada"),
    )
    get_engine.cache_clear()
    try:
        response = client.get("/status", headers=auth_headers)
    finally:
        get_engine.cache_clear()
    assert response.status_code == 200
    database = response.json()["database"]
    assert database["connected"] is False
    # El error no debe filtrar credenciales ni el host.
    assert "clave-secreta" not in response.text
    assert "127.0.0.1" not in response.text


@pytest.mark.parametrize(
    ("raw", "expected"),
    [
        ("postgres://u:p@host/db", "postgresql+psycopg://u:p@host/db"),
        (
            "postgresql://u:p@host/db?sslmode=require",
            "postgresql+psycopg://u:p@host/db?sslmode=require",
        ),
        ("postgresql+psycopg://u:p@host/db", "postgresql+psycopg://u:p@host/db"),
    ],
)
def test_sqlalchemy_url(raw: str, expected: str) -> None:
    assert sqlalchemy_url(raw) == expected


def test_sqlalchemy_url_rechaza_otros_motores() -> None:
    with pytest.raises(ValueError, match="PostgreSQL"):
        sqlalchemy_url("mysql://u:p@host/db")
