"""Avance, plazo y alertas de los proyectos (PRO-4): medidas calculadas a mano y umbrales."""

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
    # El proyecto 1 empezó hace 100 días y acababa hace 20 (fuera de plazo); 40 h asignadas.
    with engine.begin() as conn:
        conn.execute(
            text(
                "UPDATE raw.project_project SET date_start = :s, date = :e WHERE odoo_id = 1"
                " AND tenant_id = :t"
            ),
            {"s": _day(-100), "e": _day(-20), "t": tenant},
        )
    # Tareas: A hecha (16 h), B abierta y vencida hace 5 días (20 h), C abierta sin fecha (4 h),
    # D cancelada (30 h, no cuenta) y E archivada.
    for odoo_id, name, state, hours, deadline, active in (
        (1, "Análisis", "1_done", "16", _day(-30), True),
        (2, "Desarrollo", "01_in_progress", "20", _day(-5), True),
        (3, "Pruebas", "01_in_progress", "4", None, True),
        (4, "Descartada", "1_canceled", "30", _day(-50), True),
        (5, "Archivada", "01_in_progress", "9", _day(-9), False),
    ):
        insert(
            engine, "raw.project_task", tenant_id=tenant, odoo_id=odoo_id, project_id=1, name=name,
            state=state, allocated_hours=D(hours), date_deadline=deadline, active=active,
        )  # fmt: skip
    # Hitos: uno cumplido, uno vencido sin cumplir y uno futuro.
    for odoo_id, name, deadline, reached in (
        (1, "Diseño", _day(-60), True), (2, "Entrega", _day(-10), False),
        (3, "Cierre", _day(30), False),
    ):  # fmt: skip
        insert(
            engine, "raw.project_milestone", tenant_id=tenant, odoo_id=odoo_id, project_id=1,
            name=name, deadline=deadline, is_reached=reached,
        )  # fmt: skip
    insert(
        engine, "raw.project_update", tenant_id=tenant, odoo_id=1, project_id=1, name="Semana 12",
        status="at_risk", progress=70, date=_day(-3), user_id_name="Jefa 7",
    )  # fmt: skip
    return engine, tenant


def _get(client: TestClient, headers: dict[str, str], tenant: str, path: str, **kw: Any) -> Any:
    return client.get(path, params=kw, headers={**headers, "X-Tenant-Id": tenant})


def test_las_cuatro_medidas_de_avance(
    client: TestClient, auth_headers: dict[str, str], data: tuple[Engine, str]
) -> None:
    body = _get(client, auth_headers, data[1], "/proyectos/p-1/avance").json()
    advance = body["avance"]
    # Por tareas: la hecha pesa 16 de 40 h (la cancelada no cuenta): 40 %.
    assert (
        advance["por_tareas_pct"] == "40.00" and advance["ponderacion_tareas"] == "horas asignadas"
    )
    assert advance["tareas"] == {"hechas": 1, "abiertas": 2, "canceladas": 1, "total": 3}
    # Por horas: 26 h imputadas sobre 40 asignadas: 65 %. Por hitos: 1 de 3.
    assert advance["por_horas_pct"] == "65.00"
    assert advance["por_hitos_pct"] == "33.33"
    assert advance["horas"] == {
        "asignadas": "40.00", "realizadas": "26.00", "restantes": "14.00", "sobreconsumo": None,
    }  # fmt: skip
    # La referencia es la de tareas; lo declarado (70 %) es opinión y se enseña aparte.
    assert advance["referencia_pct"] == "40.00" and advance["referencia_base"] == "tareas"
    assert advance["declarado"]["avance_pct"] == 70 and advance["declarado"]["estado"] == "at_risk"
    # 40 y 65 se separan más de 15 puntos: se avisa.
    assert advance["medidas_discrepan"] is True


def test_plazo_hitos_y_tareas_vencidas(
    client: TestClient, auth_headers: dict[str, str], data: tuple[Engine, str]
) -> None:
    body = _get(client, auth_headers, data[1], "/proyectos/p-1/avance").json()
    # Acababa hace 20 días y no está terminado; el avance esperado por calendario es el 100 %.
    assert body["plazo"]["dias_de_retraso"] == 20 and body["plazo"]["dias_hasta_fin"] == -20
    assert body["plazo"]["avance_esperado_pct"] == "100.00"
    assert body["plazo"]["desfase_puntos"] == "-60.00"
    milestones = body["hitos"]
    assert (milestones["cumplidos"], milestones["total"], milestones["vencidos"]) == (1, 3, 1)
    assert milestones["proximo"]["nombre"] == "Cierre"
    assert [(h["nombre"], h["vencido"]) for h in milestones["lista"]] == [
        ("Diseño", False), ("Entrega", True), ("Cierre", False),
    ]  # fmt: skip
    # Solo la tarea abierta y con la fecha pasada: ni la hecha, ni la cancelada, ni la archivada.
    late = body["tareas_vencidas"]
    assert late["total"] == 1
    assert (late["lista"][0]["nombre"], late["lista"][0]["dias_de_retraso"]) == ("Desarrollo", 5)


def test_alertas_frente_a_los_umbrales_iniciales(
    client: TestClient, auth_headers: dict[str, str], data: tuple[Engine, str]
) -> None:
    body = _get(client, auth_headers, data[1], "/proyectos/p-1/avance").json()
    by_code = {a["codigo"]: a for a in body["alertas"]}
    # 20 días de retraso con umbral de 7: más del doble, crítica.
    assert by_code["retraso"]["gravedad"] == "critica"
    assert by_code["retraso"]["valor"] == 20 and by_code["retraso"]["umbral"] == 7
    assert (
        by_code["hitos_vencidos"]["gravedad"] == "aviso"
        and by_code["tareas_vencidas"]["valor"] == 1
    )
    assert by_code["medidas_discrepan"]["gravedad"] == "info"
    # El margen real es del 69,28 %, muy por encima del 15 %: no avisa. Las horas no se pasan.
    assert "margen" not in by_code and "horas" not in by_code
    # Va de más grave a menos y el proyecto lleva la gravedad de su peor alerta.
    assert body["gravedad"] == "critica"
    assert [a["gravedad"] for a in body["alertas"]] == sorted(
        (a["gravedad"] for a in body["alertas"]), key={"critica": 0, "aviso": 1, "info": 2}.get
    )
    assert body["umbrales"]["personalizados"] is False


def test_los_umbrales_cambian_las_alertas(
    client: TestClient, auth_headers: dict[str, str], data: tuple[Engine, str]
) -> None:
    tenant = data[1]
    put = client.put(
        "/proyectos/ajustes",
        json={"margen_minimo_pct": "80", "retraso_dias": 30, "sobrecoste_pct": "5"},
        headers={**auth_headers, "X-Tenant-Id": tenant},
    )
    assert put.status_code == 200 and put.json()["personalizados"] is True
    body = _get(client, auth_headers, tenant, "/proyectos/p-1/avance").json()
    by_code = {a["codigo"]: a for a in body["alertas"]}
    # 20 días ya no superan los 30; el margen del 69,28 % queda por debajo del nuevo mínimo del 80 %.
    assert "retraso" not in by_code
    assert by_code["margen"]["gravedad"] == "aviso" and by_code["margen"]["umbral"] == "80.00"
    assert _get(client, auth_headers, tenant, "/proyectos/ajustes").json()["retraso_dias"] == 30


def test_sobrecoste_y_horas_pasadas(
    client: TestClient, auth_headers: dict[str, str], data: tuple[Engine, str]
) -> None:
    engine, tenant = data
    headers = {**auth_headers, "X-Tenant-Id": tenant}
    # Presupuesto propio de costes 2.000 frente a 2.980 reales: un 49 % de más (umbral del 10 %).
    client.put(
        "/proyectos/p-1/presupuesto",
        json={"ingresos": "10000", "personal": "800", "compras": "1000", "otros": "200"},
        headers=headers,
    )
    # Y 20 h más de partes: 46 h sobre 40 asignadas.
    insert(
        engine, "raw.account_analytic_line", tenant_id=tenant, odoo_id=900, company_id=1,
        account_id=7, general_account_id=None, amount=D("-600"), date=_day(-1), project_id=1,
        unit_amount=D("20"),
    )  # fmt: skip
    body = client.get("/proyectos/p-1/avance", headers=headers).json()
    by_code = {a["codigo"]: a for a in body["alertas"]}
    assert by_code["sobrecoste"]["gravedad"] == "critica"
    assert (
        by_code["horas"]["valor"] == "15.00" and body["avance"]["horas"]["sobreconsumo"] == "6.00"
    )


def test_sin_dato_no_se_inventa_y_cuentas_sin_proyecto(
    client: TestClient, auth_headers: dict[str, str], data: tuple[Engine, str]
) -> None:
    engine, tenant = data
    # Con 40 h asignadas y ninguna imputada el avance por horas es un 0 real, no «no medible».
    started = _get(client, auth_headers, tenant, "/proyectos/p-2/avance").json()
    assert started["avance"]["referencia_pct"] == "0.00"
    assert started["avance"]["referencia_base"] == "horas"
    # Sin tareas, ni hitos, ni horas asignadas no hay nada que medir: no se inventa un cero.
    with engine.begin() as conn:
        conn.execute(
            text("UPDATE raw.project_project SET allocated_hours = NULL WHERE odoo_id = 2")
        )
    empty = _get(client, auth_headers, tenant, "/proyectos/p-2/avance").json()
    assert empty["avance"]["referencia_pct"] is None and empty["avance"]["referencia_base"] is None
    assert any(a["codigo"] == "sin_horas" for a in empty["alertas"])
    codes = {a["codigo"] for a in empty["alertas"]}
    assert {"sin_presupuesto"} <= codes
    account = _get(client, auth_headers, tenant, "/proyectos/c-9/avance").json()
    assert account["hitos"]["total"] == 0 and account["plazo"]["fin"] is None
    assert account["avance"]["referencia_pct"] is None


def test_cartera_de_alertas_ambito_y_aislamiento(
    client: TestClient, auth_headers: dict[str, str], data: tuple[Engine, str]
) -> None:
    tenant = data[1]
    everyone = _get(client, auth_headers, tenant, "/proyectos/alertas").json()
    assert everyone["resumen"]["critica"] >= 1
    ids = [p["proyecto_id"] for p in everyone["proyectos"]]
    assert "p-1" in ids
    # De más a menos grave, y a igual gravedad por nombre.
    order = {"critica": 0, "aviso": 1, "info": 2}
    keys = [(order[p["gravedad"]], p["proyecto"]) for p in everyone["proyectos"]]
    assert keys == sorted(keys)
    mine = _get(client, auth_headers, tenant, "/proyectos/alertas", responsable=8).json()
    assert {p["proyecto_id"] for p in mine["proyectos"]} <= {"p-2"}
    assert (
        _get(client, auth_headers, tenant, "/proyectos/p-1/avance", responsable=8).status_code
        == 404
    )
    other = "00000000-0000-0000-0000-00000000beef"
    assert _get(client, auth_headers, other, "/proyectos/alertas").json()["proyectos"] == []
    assert _get(client, auth_headers, other, "/proyectos/p-1/avance").status_code == 404


def test_validacion_de_los_umbrales(
    client: TestClient, auth_headers: dict[str, str], data: tuple[Engine, str]
) -> None:
    headers = {**auth_headers, "X-Tenant-Id": data[1]}
    for body in (
        {"margen_minimo_pct": "101"}, {"margen_minimo_pct": "-1"}, {"retraso_dias": 400},
        {"sobrecoste_pct": "501"}, {"sobrecoste_pct": "1e2"}, {"user_id": "no-es-uuid"},
    ):  # fmt: skip
        assert client.put("/proyectos/ajustes", json=body, headers=headers).status_code == 422, body
