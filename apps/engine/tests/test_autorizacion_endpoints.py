"""Autorización de TODAS las rutas del motor (08a): secreto compartido y cliente de la sesión.

El motor solo lo llama la interfaz, ya autenticada: cada petición lleva `X-Engine-Secret` y el
cliente en `X-Tenant-Id`. Estas pruebas recorren las rutas reales de la aplicación, así que una ruta
nueva queda cubierta sin tocar nada, y una ruta que no exija el secreto o el cliente falla aquí."""

import re
import uuid
from typing import Any

import pytest
from fastapi.routing import APIRoute
from fastapi.testclient import TestClient
from sqlalchemy import Engine

from engine.main import app
from engine.routers.odoo import tenant_id

PUBLIC = {("GET", "/health")}  # la usan las comprobaciones de disponibilidad: no devuelve datos
# Rutas que exigen el secreto pero no son de ningún cliente, con el motivo.
WITHOUT_TENANT: dict[tuple[str, str], str] = {
    (
        "GET",
        "/status",
    ): "estado del motor (versión, base de datos, hora): infraestructura, sin datos de cliente; "
    "los errores salen sin host ni usuario",
    ("GET", "/templates"): "catálogo común de plantillas por sector (YAML del repositorio)",
    (
        "GET",
        "/odoo/models",
    ): "lista fija de los modelos y campos de Odoo que copia la app, para decir el alcance",
}


def _walk(routes: Any, prefix: str = "") -> dict[tuple[str, str], APIRoute]:
    """Rutas efectivas. FastAPI anida los routers incluidos: se recorren con su prefijo."""
    found: dict[tuple[str, str], APIRoute] = {}
    for route in routes:
        if isinstance(route, APIRoute):
            for method in (route.methods or set()) - {"HEAD", "OPTIONS"}:
                found[(method, prefix + route.path)] = route
        elif hasattr(route, "original_router"):
            inner = prefix + (route.include_context.prefix or "")
            found |= _walk(route.original_router.routes, inner)
    return found


BY_ROUTE = _walk(app.routes)
ROUTES = sorted(BY_ROUTE)
PROTECTED = [route for route in ROUTES if route not in PUBLIC]
BI_PLUS_READS = [(m, p) for m, p in PROTECTED if p.startswith("/bi-plus") and m == "GET"]


def url(path: str) -> str:
    """Una ruta con valores cualquiera en sus parámetros de ruta."""
    return re.sub(r"\{[^}]+\}", "1", path)


def needs_tenant(path: str, method: str) -> bool:
    route = BY_ROUTE[(method, path)]

    def walk(dependant: Any) -> bool:
        return any(dep.call is tenant_id or walk(dep) for dep in dependant.dependencies)

    return walk(route.dependant)


def call(client: TestClient, method: str, path: str, headers: dict[str, str]) -> Any:
    body: dict[str, Any] | None = {} if method in {"POST", "PUT", "PATCH"} else None
    return client.request(method, url(path), headers=headers, json=body)


def test_se_recorren_las_rutas_reales() -> None:
    # Si el recuento cayera a cero, el resto de pruebas de este archivo no vigilaría nada.
    assert len(ROUTES) > 100
    assert len([p for _, p in ROUTES if p.startswith("/bi-plus")]) >= 50
    assert set(ROUTES) >= PUBLIC


@pytest.mark.parametrize(("method", "path"), PROTECTED, ids=[f"{m} {p}" for m, p in PROTECTED])
def test_toda_ruta_protegida_exige_el_secreto(client: TestClient, method: str, path: str) -> None:
    tenant = {"X-Tenant-Id": str(uuid.uuid4())}
    assert call(client, method, path, tenant).status_code == 401
    assert (
        call(client, method, path, {**tenant, "X-Engine-Secret": "no-es-el-secreto"}).status_code
        == 401
    )


@pytest.mark.parametrize(("method", "path"), PROTECTED, ids=[f"{m} {p}" for m, p in PROTECTED])
def test_toda_ruta_exige_el_cliente_de_la_sesion(
    client: TestClient, auth_headers: dict[str, str], method: str, path: str
) -> None:
    if (method, path) in WITHOUT_TENANT:
        assert not needs_tenant(path, method)
        return
    assert needs_tenant(path, method), (
        f"{method} {path} no pide X-Tenant-Id: añádela a WITHOUT_TENANT con su motivo"
    )
    assert call(client, method, path, auth_headers).status_code == 400
    assert (
        call(client, method, path, {**auth_headers, "X-Tenant-Id": "no-es-un-uuid"}).status_code
        == 400
    )


def test_health_no_devuelve_datos(client: TestClient) -> None:
    response = client.get("/health")
    assert response.status_code == 200 and response.json() == {"status": "ok"}


def test_la_documentacion_automatica_no_se_publica(
    client: TestClient, auth_headers: dict[str, str]
) -> None:
    for path in ("/docs", "/redoc", "/openapi.json"):
        assert client.get(path).status_code == 404
        assert client.get(path, headers=auth_headers).status_code == 404


@pytest.mark.parametrize(
    ("method", "path"), BI_PLUS_READS, ids=[f"{m} {p}" for m, p in BI_PLUS_READS]
)
def test_un_cliente_sin_datos_no_rompe_ni_ve_nada_ajeno(
    migrated_db: Engine, client: TestClient, auth_headers: dict[str, str], method: str, path: str
) -> None:
    """Con un cliente que no existe, ninguna lectura de BI+ da error de servidor ni devuelve datos."""
    response = call(client, method, path, {**auth_headers, "X-Tenant-Id": str(uuid.uuid4())})
    assert response.status_code < 500, (method, path, response.text[:200])
    if response.status_code == 200:
        text = response.text
        # Un cliente nuevo no tiene filas: ni importes ni nombres propios en lo que devuelve.
        assert "Empresa Demo" not in text


@pytest.mark.parametrize(
    ("method", "path"), sorted(WITHOUT_TENANT), ids=[f"{m} {p}" for m, p in sorted(WITHOUT_TENANT)]
)
def test_las_rutas_sin_cliente_dan_lo_mismo_a_todos_y_no_llevan_datos_de_nadie(
    client: TestClient, auth_headers: dict[str, str], method: str, path: str
) -> None:
    first = call(client, method, path, {**auth_headers, "X-Tenant-Id": str(uuid.uuid4())})
    second = call(client, method, path, {**auth_headers, "X-Tenant-Id": str(uuid.uuid4())})
    assert first.status_code == 200
    if path == "/status":  # la hora cambia entre llamadas: se comprueba la forma, no el valor
        assert set(first.json()) == {"version", "time", "database", "catalog_metrics"}
    else:
        assert first.json() == second.json()
    # Ninguna de ellas puede llevar correos ni identificadores de cliente.
    assert "@" not in first.text
    assert not re.search(
        r"[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}", first.text
    )
