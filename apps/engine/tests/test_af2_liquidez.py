"""AF2-02: reserva operativa, líneas de crédito y caja restringida, por empresa y con vigencia."""

import uuid
from datetime import date, datetime
from decimal import Decimal
from typing import Any
from zoneinfo import ZoneInfo

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import Engine, text
from sqlalchemy.orm import Session

from engine.af2 import liquidez
from engine.sync.mart import refresh_view
from tests.support.crm import insert

D = Decimal
TODAY = datetime.now(ZoneInfo("Europe/Madrid")).date()


@pytest.fixture
def data(db: tuple[Engine, str]) -> tuple[Engine, str]:
    engine, tenant = db
    for odoo_id, name in ((1, "Matriz"), (2, "Filial")):
        insert(engine, "raw.res_company", tenant_id=tenant, odoo_id=odoo_id, name=name,
               currency_id=1, currency_id_name="EUR")  # fmt: skip
    with Session(engine) as session:
        refresh_view(session, "dim_empresa")
        session.commit()
    return db


def _headers(auth_headers: dict[str, str], tenant: str) -> dict[str, str]:
    return {**auth_headers, "X-Tenant-Id": tenant}


def _add(client: TestClient, headers: dict[str, str], **body: Any) -> Any:
    payload = {"empresa": 1, "vigente_desde": "2026-01-01", **body}
    return client.post("/af2/liquidez", json=payload, headers=headers)


def _get(client: TestClient, headers: dict[str, str], empresa: int = 1) -> dict[str, Any]:
    response = client.get("/af2/liquidez", params={"empresa": empresa}, headers=headers)
    assert response.status_code == 200, response.text
    found: dict[str, Any] = response.json()
    return found


def test_sin_datos_no_hay_ceros_inventados(
    client: TestClient, auth_headers: dict[str, str], data: tuple[Engine, str]
) -> None:
    found = _get(client, _headers(auth_headers, data[1]))
    # Sin reserva ni líneas registradas, no se sabe: null. La caja restringida sí es cero.
    assert found["resumen"] == {
        "reserva": None, "lineas_disponible": None, "lineas": 0, "restringida": "0.00",
    }  # fmt: skip
    assert found["datos"] == []
    assert found["fecha"] == TODAY.isoformat()


def test_reserva_lineas_y_caja_restringida_vigentes_hoy(
    client: TestClient, auth_headers: dict[str, str], data: tuple[Engine, str]
) -> None:
    headers = _headers(auth_headers, data[1])
    assert _add(client, headers, tipo="reserva", nombre="Reserva operativa",
                importe="150000").status_code == 201  # fmt: skip
    # Línea elegible: 100.000 de límite y 25.000,50 dispuestos → 74.999,50 disponibles.
    line = _add(client, headers, tipo="linea", nombre="Póliza Banco Uno", importe="100000",
                dispuesto="25000.50", vigente_hasta="2099-12-31")  # fmt: skip
    assert line.status_code == 201, line.text
    # Línea no elegible (sin comprometer): se ve, pero no cuenta como liquidez.
    _add(client, headers, tipo="linea", nombre="Póliza en negociación", importe="50000",
         elegible=False)  # fmt: skip
    # Línea ya vencida y línea que aún no ha empezado: tampoco cuentan hoy.
    _add(client, headers, tipo="linea", nombre="Póliza vieja", importe="30000",
         vigente_desde="2020-01-01", vigente_hasta="2020-12-31")  # fmt: skip
    _add(client, headers, tipo="linea", nombre="Póliza futura", importe="40000",
         vigente_desde="2099-01-01")  # fmt: skip
    _add(client, headers, tipo="restringida", nombre="Depósito pignorado", importe="80000",
         nota=" Aval del alquiler ")  # fmt: skip
    found = line.json() | _get(client, headers)
    assert found["resumen"] == {
        "reserva": "150000.00", "lineas_disponible": "74999.50", "lineas": 2,
        "restringida": "80000.00",
    }  # fmt: skip
    by_name = {item["nombre"]: item for item in found["datos"]}
    assert by_name["Póliza Banco Uno"] | {"id": 0, "creado": ""} == {
        "id": 0, "tipo": "linea", "nombre": "Póliza Banco Uno", "importe": "100000.00",
        "dispuesto": "25000.50", "disponible": "74999.50", "elegible": True,
        "vigente_desde": "2026-01-01", "vigente_hasta": "2099-12-31", "nota": None,
        "estado": "vigente", "creado": "", "retirado": None,
    }  # fmt: skip
    assert by_name["Póliza en negociación"]["elegible"] is False
    assert by_name["Póliza vieja"]["estado"] == "vencido"
    assert by_name["Póliza futura"]["estado"] == "futuro"
    assert by_name["Depósito pignorado"]["nota"] == "Aval del alquiler"
    assert by_name["Reserva operativa"]["dispuesto"] is None
    assert by_name["Reserva operativa"]["elegible"] is None


def test_una_reserva_nueva_sustituye_a_la_anterior_desde_su_fecha(
    client: TestClient, auth_headers: dict[str, str], data: tuple[Engine, str]
) -> None:
    engine, tenant = data
    headers = _headers(auth_headers, tenant)
    _add(client, headers, tipo="reserva", nombre="Reserva 2026", importe="150000")
    _add(client, headers, tipo="reserva", nombre="Reserva desde julio", importe="200000",
         vigente_desde="2026-07-01")  # fmt: skip
    found = _get(client, headers)
    assert found["resumen"]["reserva"] == "200000.00"
    states = {item["nombre"]: item["estado"] for item in found["datos"]}
    assert states == {"Reserva desde julio": "vigente", "Reserva 2026": "sustituido"}
    # Una ejecución con corte anterior usa la que valía entonces.
    with Session(engine) as session:
        key = uuid.UUID(tenant)
        assert liquidez.at(session, key, 1, date(2026, 6, 30)).reserva == D("150000.00")
        assert liquidez.at(session, key, 1, date(2026, 7, 1)).reserva == D("200000.00")
        assert liquidez.at(session, key, 1, date(2025, 12, 31)).reserva is None


def test_lo_vigente_depende_de_la_fecha(data: tuple[Engine, str]) -> None:
    engine, tenant = data
    key = uuid.UUID(tenant)
    with Session(engine) as session:
        common = {"note": None, "user": None, "eligible": True}
        liquidez.create(session, key, 1, kind="linea", name="A", amount=D("100000"),
                        drawn=D("10000"), since=date(2026, 1, 1), until=date(2026, 3, 31),
                        **common)  # fmt: skip
        liquidez.create(session, key, 1, kind="linea", name="B", amount=D("50000"), drawn=None,
                        since=date(2026, 3, 1), until=None, **common)  # fmt: skip
        liquidez.create(session, key, 1, kind="restringida", name="Aval", amount=D("20000"),
                        drawn=None, since=date(2026, 2, 1), until=date(2026, 2, 28),
                        **common)  # fmt: skip
        session.commit()
        january = liquidez.at(session, key, 1, date(2026, 1, 15))
        assert (january.lineas_disponible, january.restringida) == (D("90000.00"), D(0))
        february = liquidez.at(session, key, 1, date(2026, 2, 15))
        assert (february.lineas_disponible, february.restringida) == (D("90000.00"), D("20000.00"))
        # En marzo conviven las dos líneas; el 31 es el último día de la primera.
        assert liquidez.at(session, key, 1, date(2026, 3, 31)).lineas_disponible == D("140000.00")
        assert liquidez.at(session, key, 1, date(2026, 4, 1)).lineas_disponible == D("50000.00")
        # Antes de la primera línea no hay ninguna: no se sabe, no es cero.
        assert liquidez.at(session, key, 1, date(2025, 12, 31)).lineas_disponible is None


def test_retirar_deja_de_contar_pero_no_borra(
    client: TestClient, auth_headers: dict[str, str], data: tuple[Engine, str]
) -> None:
    engine, tenant = data
    headers = _headers(auth_headers, tenant)
    created = _add(client, headers, tipo="linea", nombre="Póliza", importe="100000").json()
    retired = client.post(f"/af2/liquidez/{created['id']}/retirar", json={}, headers=headers)
    assert retired.status_code == 200
    assert retired.json() == {"id": created["id"], "tipo": "linea", "nombre": "Póliza",
                              "empresa_id": 1}  # fmt: skip
    found = _get(client, headers)
    assert found["resumen"]["lineas_disponible"] is None
    assert [(item["estado"], item["retirado"] is not None) for item in found["datos"]] == [
        ("retirado", True)
    ]
    again = client.post(f"/af2/liquidez/{created['id']}/retirar", json={}, headers=headers)
    assert again.status_code == 409
    with engine.connect() as conn:
        assert conn.execute(text("SELECT count(*) FROM af2_liquidity_items")).scalar_one() == 1


def test_cada_empresa_y_cada_cliente_tienen_lo_suyo(
    client: TestClient, auth_headers: dict[str, str], data: tuple[Engine, str]
) -> None:
    engine, tenant = data
    headers = _headers(auth_headers, tenant)
    created = _add(client, headers, tipo="reserva", nombre="Reserva", importe="150000").json()
    _add(client, headers, empresa=2, tipo="reserva", nombre="Reserva filial", importe="30000")
    assert _get(client, headers, 1)["resumen"]["reserva"] == "150000.00"
    assert _get(client, headers, 2)["resumen"]["reserva"] == "30000.00"
    assert [item["nombre"] for item in _get(client, headers, 2)["datos"]] == ["Reserva filial"]
    with engine.begin() as conn:
        other = str(
            conn.execute(
                text("INSERT INTO tenants (slug, name) VALUES ('otro', 'Otro') RETURNING id")
            ).scalar_one()
        )
    stranger = _headers(auth_headers, other)
    # Otro cliente no ve la empresa ni puede retirar el dato aunque conozca su identificador.
    assert client.get("/af2/liquidez", params={"empresa": 1}, headers=stranger).status_code == 404
    assert client.post(f"/af2/liquidez/{created['id']}/retirar", json={},
                       headers=stranger).status_code == 404  # fmt: skip
    assert _get(client, headers, 1)["resumen"]["reserva"] == "150000.00"


@pytest.mark.parametrize(
    ("body", "status", "message"),
    [
        ({"tipo": "linea", "nombre": "P", "importe": "100", "dispuesto": "100.01"}, 422,
         "entre cero y el límite"),
        ({"tipo": "reserva", "nombre": "R", "importe": "100", "dispuesto": "10"}, 422,
         "Solo una línea"),
        ({"tipo": "linea", "nombre": "P", "importe": "100", "vigente_hasta": "2025-12-31"}, 422,
         "anterior a la de inicio"),
        ({"tipo": "reserva", "nombre": "R", "importe": "100", "empresa": 99}, 404, "no existe"),
        ({"tipo": "reserva", "nombre": "R", "importe": "-1"}, 422, None),
        ({"tipo": "reserva", "nombre": "R", "importe": "100.123"}, 422, None),
        ({"tipo": "reserva", "nombre": "R", "importe": 100.5}, 422, None),  # número, no texto
        ({"tipo": "reserva", "nombre": "R", "importe": "1e5"}, 422, None),
        ({"tipo": "aval", "nombre": "R", "importe": "100"}, 422, None),
        ({"tipo": "reserva", "nombre": "", "importe": "100"}, 422, None),
        ({"tipo": "reserva", "nombre": "R", "importe": "100", "empresa": 0}, 422, None),
        ({"tipo": "reserva", "nombre": "R", "importe": "100", "otro": 1}, 422, None),
    ],
)  # fmt: skip
def test_datos_que_no_se_admiten(
    client: TestClient, auth_headers: dict[str, str], data: tuple[Engine, str],
    body: dict[str, Any], status: int, message: str | None,
) -> None:  # fmt: skip
    engine, tenant = data
    response = _add(client, _headers(auth_headers, tenant), **body)
    assert response.status_code == status, response.text
    if message:
        assert message in response.json()["detail"]
    with engine.connect() as conn:
        assert conn.execute(text("SELECT count(*) FROM af2_liquidity_items")).scalar_one() == 0
