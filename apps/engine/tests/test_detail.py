"""Detalle de apuntes frente al libro de tests/support/ledger.py."""

from decimal import Decimal
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import Engine, text

D = Decimal
Q1 = {"desde": "2026-01-01", "hasta": "2026-03-31"}


@pytest.fixture
def api(
    client: TestClient, ledger_db: tuple[Engine, str], auth_headers: dict[str, str]
) -> TestClient:
    client.headers.update({**auth_headers, "X-Tenant-Id": ledger_db[1]})
    return client


def entries(api: TestClient, **body: Any) -> dict[str, Any]:
    response = api.post("/reports/entries", json={"periodo": Q1, **body})
    assert response.status_code == 200, response.text
    return response.json()


def test_los_apuntes_de_ingresos_suman_la_metrica(api: TestClient) -> None:
    data = entries(api, filtros={"empresa": [1], "linea": ["ingresos"]})
    # 1000 + 500 - 100 de enero y 2000 de febrero: 3400 de ingresos (saldo acreedor).
    assert data["total"] == {"filas": 4, "debe": "100", "haber": "3500", "saldo": "-3400"}
    assert len(data["filas"]) == 4 and data["metadatos"]["truncado"] is False
    first = data["filas"][0]
    assert first["fecha"] == "2026-02-10" and first["haber"] == "2000"
    assert first["cuenta_codigo"] == "700000" and first["linea_nombre"] == "Ingresos de explotación"
    assert first["contacto"] == "Cliente A" and first["empresa"] == "Empresa Demo"
    assert first["url_odoo"] is None  # sin conexión guardada no hay enlace


def test_no_incluye_borradores_ni_otras_fechas(api: TestClient) -> None:
    data = entries(
        api, filtros={"cuenta": [700000]}, periodo={"desde": "2026-03-01", "hasta": "2026-03-31"}
    )
    assert data["total"]["filas"] == 0 and data["filas"] == []


def test_orden_busqueda_y_paginacion(api: TestClient) -> None:
    by_amount = entries(api, filtros={"empresa": [1]}, orden="importe", limite=2)
    assert [row["saldo"] for row in by_amount["filas"]] == ["2420", "-2000"]
    assert by_amount["metadatos"]["truncado"] is True
    page2 = entries(api, filtros={"empresa": [1]}, orden="importe", limite=2, desplazamiento=2)
    assert page2["filas"][0]["apunte_id"] not in {r["apunte_id"] for r in by_amount["filas"]}
    found = entries(api, busqueda="cliente b")
    assert found["total"]["filas"] == 3 and {r["contacto"] for r in found["filas"]} == {"Cliente B"}
    assert entries(api, busqueda="%' OR 1=1 --")["total"]["filas"] == 0


def test_enlace_a_odoo(api: TestClient, ledger_db: tuple[Engine, str]) -> None:
    engine, tenant = ledger_db
    with engine.begin() as conn:
        conn.execute(
            text(
                "INSERT INTO odoo_connections (tenant_id, url, database, login) VALUES (:t, 'https://demo.odoo.com/', 'demo', 'u')"
            ),
            {"t": tenant},
        )
    try:
        row = entries(api, filtros={"linea": ["ingresos"]}, limite=1)["filas"][0]
        assert (
            row["url_odoo"]
            == f"https://demo.odoo.com/web#id={row['asiento_id']}&model=account.move&view_type=form"
        )
    finally:
        with engine.begin() as conn:
            conn.execute(text("DELETE FROM odoo_connections WHERE tenant_id = :t"), {"t": tenant})


def test_validacion(api: TestClient) -> None:
    for bad in (
        {"filtros": {"sql": [1]}},
        {"filtros": {"linea": ["inventada"]}},
        {"filtros": {"empresa": ["1; DROP TABLE"]}},
        {"filtros": {"empresa": []}},
        {"orden": "f.saldo; DROP"},
        {"limite": 5000},
        {"inventado": 1},
    ):
        assert api.post("/reports/entries", json={"periodo": Q1, **bad}).status_code == 422, bad


def test_otro_tenant_no_ve_nada(
    client: TestClient, auth_headers: dict[str, str], ledger_db: tuple[Engine, str]
) -> None:
    headers = {**auth_headers, "X-Tenant-Id": "00000000-0000-0000-0000-000000000009"}
    data = client.post("/reports/entries", json={"periodo": Q1}, headers=headers).json()
    assert data["total"]["filas"] == 0


def test_empresas(api: TestClient) -> None:
    assert api.get("/reports/companies").json() == [
        {"id": 1, "nombre": "Empresa Demo", "moneda": "EUR"},
        {"id": 2, "nombre": "Filial Lisboa", "moneda": "EUR"},
    ]
