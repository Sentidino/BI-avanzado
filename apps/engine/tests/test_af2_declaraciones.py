"""Declaraciones del usuario (AF2-07): se guardan aparte, con su cantidad, y no cambian las cifras."""

import uuid
from collections.abc import Iterator
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import Engine, text
from sqlalchemy.exc import DBAPIError

from engine.af2 import plantillas
from tests.test_af2_ejecuciones import TEST, _company, _headers, _run


@pytest.fixture
def data(db: tuple[Engine, str]) -> Iterator[tuple[Engine, str]]:
    _company(*db)
    yield db


def _user(engine: Engine, tenant: str) -> str:
    """Un usuario real del cliente: las declaraciones son de quien las dice."""
    with engine.begin() as conn:
        found = conn.execute(
            text(
                "INSERT INTO users (tenant_id, email, name, password_hash, role)"
                " VALUES (:t, :e, 'Ana', 'x', 'cliente_admin') RETURNING id"
            ),
            {"t": tenant, "e": f"{uuid.uuid4()}@ejemplo.test"},
        ).scalar_one()
    return str(found)


@pytest.fixture
def activa(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(plantillas, "TEMPLATES", {**plantillas.TEMPLATES, TEST.id: TEST})


def _ejecutar(client: TestClient, headers: dict[str, str]) -> dict[str, Any]:
    response = _run(client, headers)
    assert response.status_code == 201, response.text
    package: dict[str, Any] = response.json()
    return package


def _declaracion(user: str, **changes: Any) -> dict[str, Any]:
    body: dict[str, Any] = {
        "user_id": user,
        "texto": "Pagan la factura grande el 20.",
        "magnitud": "40000.00",
        "unidad": "moneda",
        "fecha_referida": "2027-01-20",
        "alcance": "conversacion",
    }
    body.update(changes)
    return body


def test_guarda_la_declaracion_con_su_cantidad_y_se_lee_de_vuelta(
    client: TestClient, auth_headers: dict[str, str], data: tuple[Any, str], activa: None
) -> None:
    engine, tenant = data
    headers = _headers(auth_headers, tenant)
    run = _ejecutar(client, headers)
    user = _user(engine, tenant)
    url = f"/af2/run/{run['run_id']}/declaraciones"
    saved = client.post(url, json=_declaracion(user), headers=headers)
    assert saved.status_code == 201, saved.text
    body = saved.json()
    assert (body["magnitud"], body["unidad"], body["alcance"]) == (
        "40000.00",
        "moneda",
        "conversacion",
    )
    assert body["fecha_referida"] == "2027-01-20"
    listed = client.get(url, headers=headers).json()["declaraciones"]
    assert [item["id"] for item in listed] == [body["id"]]


def test_una_declaracion_solo_de_texto_no_lleva_cantidad(
    client: TestClient, auth_headers: dict[str, str], data: tuple[Any, str], activa: None
) -> None:
    engine, tenant = data
    headers = _headers(auth_headers, tenant)
    run = _ejecutar(client, headers)
    body = client.post(
        f"/af2/run/{run['run_id']}/declaraciones",
        json={"user_id": _user(engine, tenant), "texto": "El cliente prefiere pagar en mayo."},
        headers=headers,
    ).json()
    assert (body["magnitud"], body["unidad"]) == (None, None)


@pytest.mark.parametrize(
    "changes",
    [
        {"magnitud": 40000.5},  # coma flotante: el importe viaja como texto
        {"magnitud": "40.000,50"},  # formato español: se normaliza en la interfaz, no aquí
        {"magnitud": "-5.00"},  # un cobro negativo no es una declaración
        {"unidad": None},  # cantidad sin unidad
        {"magnitud": None, "unidad": "moneda"},  # unidad sin cantidad
        {"unidad": "fecha", "fecha_referida": None},  # fecha sin fecha
        {"alcance": "memoria"},  # alcance que no existe
        {"texto": ""},
    ],
)
def test_una_declaracion_incoherente_no_se_guarda(
    client: TestClient, auth_headers: dict[str, str], data: tuple[Any, str], activa: None,
    changes: dict[str, Any],
) -> None:  # fmt: skip
    engine, tenant = data
    headers = _headers(auth_headers, tenant)
    run = _ejecutar(client, headers)
    response = client.post(
        f"/af2/run/{run['run_id']}/declaraciones",
        json=_declaracion(_user(engine, tenant), **changes),
        headers=headers,
    )
    assert response.status_code == 422, response.text


def test_otro_cliente_no_ve_ni_añade_declaraciones_de_este_analisis(
    client: TestClient, auth_headers: dict[str, str], data: tuple[Any, str], activa: None
) -> None:
    engine, tenant = data
    headers = _headers(auth_headers, tenant)
    run = _ejecutar(client, headers)
    url = f"/af2/run/{run['run_id']}/declaraciones"
    client.post(url, json=_declaracion(_user(engine, tenant)), headers=headers)
    other = {**auth_headers, "X-Tenant-Id": str(uuid.uuid4())}
    assert client.get(url, headers=other).status_code == 404
    assert (
        client.post(url, json=_declaracion(_user(engine, tenant)), headers=other).status_code == 404
    )


def test_una_declaracion_no_se_modifica(
    client: TestClient, auth_headers: dict[str, str], data: tuple[Any, str], activa: None
) -> None:
    engine, tenant = data
    headers = _headers(auth_headers, tenant)
    run = _ejecutar(client, headers)
    client.post(
        f"/af2/run/{run['run_id']}/declaraciones",
        json=_declaracion(_user(engine, tenant)),
        headers=headers,
    )
    with pytest.raises(DBAPIError, match="solo crece"), engine.begin() as conn:
        conn.execute(
            text("UPDATE af2_statements SET texto = 'otra' WHERE tenant_id = :t"), {"t": tenant}
        )


def test_el_limite_por_analisis_se_aplica(
    client: TestClient, auth_headers: dict[str, str], data: tuple[Any, str], activa: None
) -> None:
    engine, tenant = data
    headers = _headers(auth_headers, tenant)
    run = _ejecutar(client, headers)
    url = f"/af2/run/{run['run_id']}/declaraciones"
    user = _user(engine, tenant)
    for _ in range(50):
        assert (
            client.post(url, json=_declaracion(user, texto="Una más."), headers=headers).status_code
            == 201
        )
    response = client.post(url, json=_declaracion(user, texto="Demasiadas."), headers=headers)
    assert response.status_code == 422
    assert "50 declaraciones" in response.json()["detail"]
