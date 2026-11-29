"""Desviaciones y previsión al cierre (PRO-5): valor ganado calculado a mano."""

from datetime import date, timedelta
from decimal import Decimal
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import Engine, text

from tests.support.crm import insert
from tests.test_proyectos_economia import _data

D = Decimal
TODAY = date.today()


def _day(offset: int) -> date:
    return TODAY + timedelta(days=offset)


@pytest.fixture
def data(db: tuple[Engine, str]) -> tuple[Engine, str]:
    engine, tenant = db
    _data(engine, tenant)
    with engine.begin() as conn:
        conn.execute(
            text("UPDATE raw.project_project SET date_start = :s, date = :e WHERE odoo_id = 1"),
            {"s": _day(-100), "e": _day(-20)},
        )
    # Una tarea hecha de 16 h y otra abierta de 24 h: avance por tareas = 16 / 40 = 40 %.
    for odoo_id, state, hours in ((1, "1_done", "16"), (2, "01_in_progress", "24")):
        insert(
            engine, "raw.project_task", tenant_id=tenant, odoo_id=odoo_id, project_id=1,
            name=f"T{odoo_id}", state=state, allocated_hours=D(hours), active=True,
        )  # fmt: skip
    return engine, tenant


def _budget(client: TestClient, headers: dict[str, str], tenant: str, **values: str) -> None:
    body = {"ingresos": "10000", "personal": "800", "compras": "1000", "otros": "200", **values}
    response = client.put(
        "/proyectos/p-1/presupuesto", json=body, headers={**headers, "X-Tenant-Id": tenant}
    )
    assert response.status_code == 200


def _get(client: TestClient, headers: dict[str, str], tenant: str, key: str = "p-1") -> Any:
    return client.get(f"/proyectos/{key}/desviaciones", headers={**headers, "X-Tenant-Id": tenant})


def test_valor_ganado_a_mano(
    client: TestClient, auth_headers: dict[str, str], data: tuple[Engine, str]
) -> None:
    _budget(client, auth_headers, data[1])
    body = _get(client, auth_headers, data[1]).json()
    evm = body["valor_ganado"]
    # BAC 2.000 (800 + 1.000 + 200); avance 40 %; el calendario ya debería estar al 100 %.
    assert body["avance_referencia_pct"] == "40.00" and body["avance_esperado_pct"] == "100.00"
    assert evm["presupuesto_costes"] == "2000.00"
    assert evm["valor_ganado"] == "800.00" and evm["valor_planificado"] == "2000.00"
    # Coste real 2.980 (personal 980, compras 1.500, otros 500).
    assert evm["coste_real"] == "2980.00"
    assert evm["desviacion_de_coste"] == "-2180.00" and evm["desviacion_de_plazo"] == "-1200.00"
    assert evm["indice_de_coste"] == "0.268" and evm["indice_de_plazo"] == "0.400"
    # EAC = 2.000 por 2.980 / 800 = 7.450.
    assert evm["estimable"] is True
    assert evm["coste_previsto_al_cierre"] == "7450.00"
    assert evm["coste_pendiente"] == "4470.00" and evm["desviacion_al_cierre"] == "-5450.00"


def test_la_desviacion_por_tipo_suma_la_total(
    client: TestClient, auth_headers: dict[str, str], data: tuple[Engine, str]
) -> None:
    _budget(client, auth_headers, data[1])
    body = _get(client, auth_headers, data[1]).json()
    rows = {r["tipo"]: r for r in body["por_tipo"]}
    # Ganado por tipo = presupuesto por 40 %: 320, 400 y 80; real 980, 1.500 y 500.
    assert (rows["personal"]["ganado"], rows["personal"]["desviacion"]) == ("320.00", "-660.00")
    assert (rows["compras"]["ganado"], rows["compras"]["desviacion"]) == ("400.00", "-1100.00")
    assert (rows["otros_gastos"]["ganado"], rows["otros_gastos"]["desviacion"]) == (
        "80.00",
        "-420.00",
    )
    total = sum((Decimal(r["desviacion"]) for r in body["por_tipo"]), Decimal(0))
    assert total == Decimal(body["valor_ganado"]["desviacion_de_coste"])


def test_margen_previsto_y_su_desviacion(
    client: TestClient, auth_headers: dict[str, str], data: tuple[Engine, str]
) -> None:
    _budget(client, auth_headers, data[1])
    margin = _get(client, auth_headers, data[1]).json()["margen"]
    assert margin["teorico"] == "8000.00" and margin["teorico_pct"] == "80.00"
    assert margin["previsto_al_cierre"] == "2550.00" and margin["previsto_al_cierre_pct"] == "25.50"
    # Con los mismos ingresos teóricos, la desviación es toda la del coste al cierre.
    assert margin["desviacion"] == "-5450.00"


def test_facturacion_frente_a_avance(
    client: TestClient, auth_headers: dict[str, str], data: tuple[Engine, str]
) -> None:
    _budget(client, auth_headers, data[1])
    billing = _get(client, auth_headers, data[1]).json()["facturacion_frente_a_avance"]
    # Trabajo hecho: 40 % de 10.000 = 4.000; facturado 9.700: se ha facturado por delante.
    assert billing == {"trabajo_hecho": "4000.00", "facturado": "9700.00", "diferencia": "-5700.00"}


def test_curva_s(
    client: TestClient, auth_headers: dict[str, str], data: tuple[Engine, str]
) -> None:
    _budget(client, auth_headers, data[1])
    curve = _get(client, auth_headers, data[1]).json()["curva"]
    assert curve, "hay curva"
    months = [p["mes"] for p in curve]
    assert months == sorted(months)
    # Lo previsto acumulado crece hasta el presupuesto y termina en él.
    planned = [Decimal(p["coste_previsto"]) for p in curve]
    assert planned == sorted(planned) and planned[-1] == Decimal("2000.00")
    # Lo real acumulado sale de los apuntes: enero 2.100, febrero 2.980.
    real = {p["mes"]: p["coste_real"] for p in curve if p["coste_real"] is not None}
    assert real["2026-01"] == "2100.00" and real["2026-02"] == "2980.00"


def test_poco_avance_no_se_proyecta(
    client: TestClient, auth_headers: dict[str, str], data: tuple[Engine, str]
) -> None:
    engine, tenant = data
    with engine.begin() as conn:
        conn.execute(text("UPDATE raw.project_task SET state = '01_in_progress' WHERE odoo_id = 1"))
        conn.execute(
            text(
                "UPDATE raw.project_task SET state = '1_done', allocated_hours = 2 WHERE odoo_id = 2"
            )
        )
        conn.execute(text("UPDATE raw.project_task SET allocated_hours = 98 WHERE odoo_id = 1"))
    _budget(client, auth_headers, tenant)
    body = _get(client, auth_headers, tenant).json()
    # 2 de 100 horas hechas: 2 % de avance, por debajo del mínimo del 10 %.
    assert body["avance_referencia_pct"] == "2.00"
    assert body["valor_ganado"]["estimable"] is False
    assert body["valor_ganado"]["coste_previsto_al_cierre"] is None
    assert any("aún no estimable" in n for n in body["notas"])


def test_sin_presupuesto_ni_avance_no_se_inventa_nada(
    client: TestClient, auth_headers: dict[str, str], data: tuple[Engine, str]
) -> None:
    tenant = data[1]
    # Proyecto sin presupuesto de costes: sin valor ganado y con su explicación.
    body = _get(client, auth_headers, tenant, "p-2").json()
    assert body["valor_ganado"]["valor_ganado"] is None
    assert body["valor_ganado"]["coste_previsto_al_cierre"] is None
    assert any("Sin presupuesto de costes" in n for n in body["notas"])
    account = _get(client, auth_headers, tenant, "c-9").json()
    assert (
        account["avance_referencia_pct"] is None and account["margen"]["previsto_al_cierre"] is None
    )


def test_presupuesto_parcial_se_avisa(
    client: TestClient, auth_headers: dict[str, str], data: tuple[Engine, str]
) -> None:
    # Sin presupuesto propio manda el derivado de Odoo, al que le faltan los otros gastos.
    body = _get(client, auth_headers, data[1]).json()
    assert body["presupuesto"]["fuente"] == "derivado" and body["presupuesto"]["completo"] is False
    assert any("parcial" in n for n in body["notas"])


def test_ambito_y_aislamiento(
    client: TestClient, auth_headers: dict[str, str], data: tuple[Engine, str]
) -> None:
    tenant = data[1]
    headers = {**auth_headers, "X-Tenant-Id": tenant}
    assert (
        client.get(
            "/proyectos/p-1/desviaciones", params={"responsable": 8}, headers=headers
        ).status_code
        == 404
    )
    other = {**auth_headers, "X-Tenant-Id": "00000000-0000-0000-0000-00000000beef"}
    assert client.get("/proyectos/p-1/desviaciones", headers=other).status_code == 404
