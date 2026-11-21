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


def invoices(api: TestClient, **body: Any) -> dict[str, Any]:
    response = api.post("/reports/invoices", json={"periodo": Q1, **body})
    assert response.status_code == 200, response.text
    return response.json()


def test_las_facturas_de_venta_suman_la_facturacion(api: TestClient) -> None:
    data = invoices(api, tipo="venta", filtros={"empresa": [1]})
    # 1000 + 500 - 100 de enero y 2000 de febrero. El borrador de marzo no cuenta.
    assert data["total"]["filas"] == 4 and data["total"]["base"] == "3400"
    assert data["total"]["pendiente"] == "3025"
    numbers = [row["numero"] for row in data["filas"]]
    assert numbers == ["F0010", "F0003", "F0002", "F0001"]  # de la más reciente a la más antigua
    refund = next(row for row in data["filas"] if row["numero"] == "F0003")
    assert refund["rectificativa"] is True and refund["base"] == "-100"


def test_facturas_pendientes_y_dias_de_retraso(api: TestClient) -> None:
    data = invoices(api, tipo="venta", pendientes=True, filtros={"empresa": [1]}, orden="pendiente")
    assert [(r["contacto"], r["pendiente"]) for r in data["filas"]] == [
        ("Cliente A", "2420"),
        ("Cliente B", "605"),
    ]
    assert [r["dias_vencida"] for r in data["filas"]] == [0, 10]
    purchases = invoices(api, tipo="compra", pendientes=True)
    # La factura de proveedor de 2025 lleva 45 días vencida.
    assert purchases["total"]["pendiente"] == "544.5"  # en positivo, como en la métrica
    assert max(r["dias_vencida"] for r in purchases["filas"]) == 45


def test_facturas_filtros_y_validacion(api: TestClient) -> None:
    assert invoices(api, tipo="venta", filtros={"contacto": [11]})["total"]["filas"] == 1
    assert invoices(api, tipo="venta", busqueda="cliente b")["total"]["filas"] == 1
    for bad in (
        {"tipo": "otra"},
        {"tipo": "venta", "filtros": {"linea": [1]}},
        {"tipo": "venta", "orden": "x"},
        {},
    ):
        assert api.post("/reports/invoices", json={"periodo": Q1, **bad}).status_code == 422, bad


def test_valores_de_dimension(api: TestClient) -> None:
    def values(**body: Any) -> list[dict[str, Any]]:
        response = api.post("/reports/dimension-values", json=body)
        assert response.status_code == 200, response.text
        return response.json()["valores"]

    assert values(dimension="contacto", busqueda="cliente a") == [{"id": 10, "nombre": "Cliente A"}]
    assert [v["nombre"] for v in values(dimension="contacto", busqueda="CLIENTE")] == [
        "Cliente A",
        "Cliente B",
        "Cliente C",
    ]
    assert values(dimension="cuenta", busqueda="banco") == [
        {"id": 572000, "nombre": "572000 Bancos"}
    ]
    assert values(dimension="linea", busqueda="personal") == [
        {"id": "personal", "nombre": "Gastos de personal"}
    ]
    assert values(dimension="categoria", busqueda="torni") == [{"id": 1, "nombre": "Tornillería"}]
    assert len(values(dimension="contacto", limite=2)) == 2
    assert values(dimension="contacto", busqueda="%' OR 1=1 --") == []
    for bad in (
        {"dimension": "tenants"},
        {"dimension": "contacto", "limite": 500},
        {"dimension": "contacto", "x": 1},
    ):
        assert api.post("/reports/dimension-values", json=bad).status_code == 422, bad


def pending(api: TestClient, **body: Any) -> dict[str, Any]:
    response = api.post("/reports/pending-invoices", json=body)
    assert response.status_code == 200, response.text
    return response.json()


def test_resumen_de_pendientes_de_cobro(api: TestClient) -> None:
    data = pending(api, tipo="venta")
    listed = invoices(api, tipo="venta", pendientes=True)
    assert data["total"]["facturas"] == listed["total"]["filas"]
    assert D(data["total"]["pendiente"]) == D(listed["total"]["pendiente"])
    buckets = {b["id"]: b for b in data["tramos"]}
    assert list(buckets) == ["0_no_vencido", "1_0_30", "2_31_60", "3_61_90", "4_mas_90"]
    # Vencida hace 10 días (605) y hace 100 días (121).
    assert D(buckets["1_0_30"]["pendiente"]) == D("605") and buckets["1_0_30"]["facturas"] == 1
    assert D(buckets["4_mas_90"]["pendiente"]) == D("121")
    assert D(data["total"]["vencido"]) == D("726") and data["total"]["facturas_vencidas"] == 2
    assert data["total"]["max_dias_vencida"] == 100
    # Vence dentro de 5 días.
    assert D(data["total"]["vence_en_7_dias"]) == D("2420")
    assert sum(D(b["pendiente"]) for b in data["tramos"]) == D(data["total"]["pendiente"])
    assert sum(D(c["pendiente"]) for c in data["contactos"]) == D(data["total"]["pendiente"])
    top = data["contactos"][0]
    assert D(top["pendiente"]) >= D(data["contactos"][-1]["pendiente"])


def test_pendientes_por_tramo_y_por_contacto(api: TestClient) -> None:
    old = pending(api, tipo="venta", tramos=["4_mas_90"])
    assert D(old["total"]["pendiente"]) == D("121") and old["total"]["facturas"] == 1
    # El desglose por antigüedad sigue completo: sirve para cambiar de tramo.
    assert D({b["id"]: b for b in old["tramos"]}["1_0_30"]["pendiente"]) == D("605")
    rows = invoices(api, tipo="venta", pendientes=True, tramos=["4_mas_90"])
    assert [r["dias_vencida"] for r in rows["filas"]] == [100]
    assert rows["filas"][0]["pendiente"] == "121"
    contact = old["contactos"][0]["id"]
    one = pending(api, tipo="venta", filtros={"contacto": [contact]})
    assert one["total"]["contactos"] == 1


def test_resumen_de_pendientes_de_pago(api: TestClient) -> None:
    data = pending(api, tipo="compra")
    assert D(data["total"]["pendiente"]) == D("544.50")
    buckets = {b["id"]: D(b["pendiente"]) for b in data["tramos"]}
    assert buckets["2_31_60"] == D("363") and buckets["0_no_vencido"] == D("181.50")
    assert data["contactos"][0]["max_dias_vencida"] == 45


def test_pendientes_validacion(api: TestClient) -> None:
    assert (
        api.post("/reports/pending-invoices", json={"tipo": "venta", "tramos": ["x"]}).status_code
        == 422
    )
    assert (
        api.post(
            "/reports/pending-invoices", json={"tipo": "venta", "filtros": {"cuenta": [1]}}
        ).status_code
        == 422
    )


def test_comerciales_para_asignar_carteras(api: TestClient) -> None:
    people = api.get("/reports/salespeople")
    assert people.status_code == 200
    assert {"id": 7, "nombre": "Comercial Uno"} in people.json()
