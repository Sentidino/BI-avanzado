"""Informe de flujo de caja libre frente a cifras calculadas a mano (tests/support/ledger.py)."""

from datetime import date
from decimal import Decimal
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import Engine

from engine.reports.projection import Assumptions, Baseline, project, scenarios

D = Decimal
Q1 = {"desde": "2026-01-01", "hasta": "2026-03-31"}
JAN = {"desde": "2026-01-01", "hasta": "2026-01-31"}


@pytest.fixture
def api(
    client: TestClient, ledger_db: tuple[Engine, str], auth_headers: dict[str, str]
) -> TestClient:
    client.headers.update({**auth_headers, "X-Tenant-Id": ledger_db[1]})
    return client


def report(api: TestClient, period: dict[str, str] = Q1, **extra: Any) -> dict[str, Any]:
    response = api.post("/reports/cash-flow", json={"periodo": period, "empresas": [1], **extra})
    assert response.status_code == 200, response.text
    return response.json()


def test_indicadores_del_trimestre(api: TestClient) -> None:
    kpis = {k["id"]: k for k in report(api)["indicadores"]}
    assert kpis["flujo_caja_libre"]["valor"] == "-315"
    assert kpis["flujo_caja_operativo"]["valor"] == "285"
    assert kpis["ebitda"]["valor"] == "2610"
    assert kpis["inversiones"]["valor"] == "600"
    assert kpis["variacion_tesoreria"]["valor"] == "1665"
    assert D(kpis["conversion_caja"]["valor"]) == (D(-315) / D(2610) * 100).quantize(D("1e-10"))
    # El trimestre anterior no tuvo actividad: hay diferencia, pero no porcentaje.
    assert kpis["ebitda"]["anterior"] == "0" and kpis["ebitda"]["variacion_pct"] is None
    assert kpis["flujo_caja_libre"]["sentido"] == "sube_bueno"
    assert len(kpis["flujo_caja_libre"]["descripcion"]) > 40


def test_el_puente_explica_la_variacion_de_caja_al_centimo(api: TestClient) -> None:
    bridge = report(api)["puente"]
    steps = {s["id"]: (s["tipo"], D(s["valor"])) for s in bridge["pasos"]}
    assert steps["ebitda"] == ("inicio", D("2610"))
    assert steps["impuestos"] == ("paso", D("-25"))
    assert steps["clientes"] == ("paso", D("-3025"))  # el saldo de clientes sube: absorbe caja
    assert steps["existencias"] == ("paso", D("-80"))
    assert steps["proveedores"] == ("paso", D("181.5"))  # se debe más: libera caja
    assert steps["otro_circulante"] == ("paso", D("623.5"))  # -115,50 de IVA soportado + 739
    assert steps["flujo_caja_operativo"] == ("subtotal", D("285"))
    assert steps["inversiones"] == ("paso", D("-600"))
    assert steps["flujo_caja_libre"] == ("subtotal", D("-315"))
    assert steps["financiero"] == ("paso", D("-20"))
    assert steps["financiacion"] == ("paso", D("2000"))
    assert steps["variacion_tesoreria"] == ("total", D("1665"))
    assert "otros_resultados" not in steps, "un paso sin importe no se dibuja"
    assert "sin_clasificar" not in steps and bridge["cuadra"] is True
    # Los pasos entre subtotales suman exactamente.
    operating = sum(
        v
        for k, (t, v) in steps.items()
        if k in {"ebitda", "impuestos", "clientes", "existencias", "proveedores", "otro_circulante"}
    )
    assert operating == steps["flujo_caja_operativo"][1]
    assert D(bridge["caja_inicial"]) + steps["variacion_tesoreria"][1] == D(bridge["caja_final"])
    assert (bridge["caja_inicial"], bridge["caja_final"]) == ("11210", "12875")


def test_si_una_cuenta_queda_sin_linea_el_puente_lo_delata(api: TestClient) -> None:
    api.put("/mapping/472000", json={"linea": None})
    try:
        data = report(api, JAN)
        steps = {s["id"]: D(s["valor"]) for s in data["puente"]["pasos"]}
        assert data["puente"]["cuadra"] is False
        assert steps["sin_clasificar"] == D("-115.5")  # el IVA soportado de enero
        assert "sin_clasificar" in {d["id"] for d in data["decisiones"]}
    finally:
        api.delete("/mapping/472000")
    assert report(api, JAN)["puente"]["cuadra"] is True


def test_evolucion_mensual(api: TestClient) -> None:
    rows = report(api)["evolucion"]
    assert len(rows) == 12
    assert (rows[0]["mes"], rows[-1]["mes"]) == ("2025-04-01", "2026-03-01")
    by_month = {r["mes"]: r for r in rows}
    assert by_month["2026-01-01"]["flujo_caja_libre"] == "-350"
    assert by_month["2026-02-01"]["flujo_caja_libre"] == "635"
    assert by_month["2026-03-01"]["flujo_caja_libre"] == "-600"
    assert [by_month[m]["tesoreria"] for m in ("2026-01-01", "2026-02-01", "2026-03-01")] == [
        "10840",
        "11475",
        "12875",
    ]
    assert by_month["2025-05-01"]["tesoreria"] == "1210"  # antes del capital de junio
    assert by_month["2025-12-01"]["flujo_caja_libre"] == "0"


def test_circulante(api: TestClient) -> None:
    wc = report(api)["circulante"]
    assert wc["pendiente_cobro"] == "3025" and wc["pendiente_pago"] == "544.5"
    assert {r["id"]: r["valor"] for r in wc["antiguedad_cobro"]} == {
        "0_no_vencido": "2420",
        "1_0_30": "605",
    }
    assert [(r["nombre"], r["valor"]) for r in wc["mayores_deudores"]] == [
        ("Cliente A", "2420"),
        ("Cliente B", "605"),
    ]
    assert D(wc["periodo_medio_cobro"]) == (D(3025) / D(3400) * 90).quantize(D("1e-10"))


def test_caja_y_punto_de_partida(api: TestClient) -> None:
    data = report(api)
    assert data["metadatos"]["periodo_referencia"] == Q1  # los tres últimos meses completos
    assert data["metadatos"]["meses_de_historia"] == 15
    assert data["metadatos"]["datos"] == {"desde": "2025-01-20", "hasta": "2026-03-31"}
    assert data["metadatos"]["empresas"] == [
        {"id": 1, "nombre": "Empresa Demo", "moneda": "EUR"},
        {"id": 2, "nombre": "Filial Lisboa", "moneda": "EUR"},
    ]
    cash = data["caja"]
    assert cash["actual"] == "12875"
    assert cash["flujo_caja_libre_mensual"] == "-105"  # -315 / 3
    assert D(cash["autonomia_meses"]) == (D(12875) / D(105)).quantize(D("1e-10"))
    base = data["proyeccion"]["base"]
    assert base["caja"] == "12875"
    assert D(base["ingresos_mensuales"]) == (D(3430) / 3).quantize(D("1e-10"))
    assert D(base["gastos_mensuales"]) == (D(500) / 3).quantize(D("1e-10"))
    assert base["inversiones_mensuales"] == "200"


def test_proyeccion_esperada_sin_cambiar_supuestos(api: TestClient) -> None:
    """Al ritmo actual: EBITDA de 870 al mes, 200 de inversión, saldos estables."""
    projection = report(api)["proyeccion"]
    assert projection["horizonte_meses"] == 12
    expected = next(s for s in projection["escenarios"] if s["id"] == "esperado")
    months = expected["meses"]
    assert (months[0]["mes"], months[-1]["mes"]) == ("2026-04-01", "2027-03-01")
    assert D(months[0]["ebitda"]) == D("870")
    assert D(months[0]["flujo_caja_libre"]) == D("670")
    assert D(months[0]["caja"]) == D("13545")
    assert D(expected["caja_final"]) == D("20915")  # 12875 + 12 x 670
    assert expected["mes_ruptura"] is None
    ids = [s["id"] for s in projection["escenarios"]]
    assert ids == ["prudente", "esperado", "optimista"]
    finals = [D(s["caja_final"]) for s in projection["escenarios"]]
    assert finals[0] < finals[1] < finals[2]


def test_un_gasto_nuevo_adelanta_la_ruptura_de_caja(api: TestClient) -> None:
    data = report(api, supuestos={"gasto_mensual_nuevo": 2000})
    expected = next(s for s in data["proyeccion"]["escenarios"] if s["id"] == "esperado")
    # 670 - 2000 = -1330 al mes: 12875 / 1330 = 9,7 meses. Se rompe en el décimo.
    assert D(expected["meses"][0]["flujo_caja_libre"]) == D("-1330")
    assert expected["mes_ruptura"] == "2027-01-01"
    assert D(expected["caja_minima"]) == D("12875") - 12 * D("1330")
    decision = next(d for d in data["decisiones"] if d["id"] == "ruptura_esperada")
    assert decision["severidad"] == "critica"
    assert {"etiqueta": "Mes de ruptura", "valor": "2027-01-01", "unidad": "mes"} in decision[
        "cifras"
    ]
    assert data["decisiones"][0]["severidad"] == "critica", "lo crítico va primero"


def test_financiacion_e_inversion_puntuales(api: TestClient) -> None:
    data = report(
        api,
        supuestos={
            "gasto_mensual_nuevo": 2000,
            "financiacion_puntual": 5000,
            "mes_financiacion": 2,
            "inversion_puntual": 1000,
            "mes_inversion": 3,
        },
    )
    months = next(s for s in data["proyeccion"]["escenarios"] if s["id"] == "esperado")["meses"]
    assert D(months[0]["caja"]) == D("11545")  # 12875 - 1330
    assert D(months[1]["caja"]) == D("15215")  # - 1330 + 5000
    assert D(months[2]["flujo_caja_libre"]) == D("-2330")  # con la inversión de 1000
    assert data["proyeccion"]["supuestos"]["financiacion_puntual"] == "5000"


def test_cobrar_antes_libera_caja(api: TestClient) -> None:
    base_days = D(3025) / D(3400) * 90
    data = report(api, supuestos={"dias_cobro": str(base_days / 2)})
    first = next(s for s in data["proyeccion"]["escenarios"] if s["id"] == "esperado")["meses"][0]
    # Con la mitad de días, el saldo de clientes baja a la mitad: 1512,50 más de caja el primer mes.
    assert abs(D(first["flujo_caja_libre"]) - (D("670") + D("1512.5"))) < D("0.0001")


def test_decisiones_del_trimestre(api: TestClient) -> None:
    decisions = {d["id"]: d for d in report(api)["decisiones"]}
    assert set(decisions) == {"conversion", "cobros_vencidos"}
    conversion = decisions["conversion"]
    assert "clientes" in conversion["detalle"]
    assert {"etiqueta": "EBITDA", "valor": "2610", "unidad": "moneda"} in conversion["cifras"]
    overdue = decisions["cobros_vencidos"]
    assert overdue["severidad"] == "aviso"  # 605 de 3025: el 20 %
    labels = {c["etiqueta"]: c["valor"] for c in overdue["cifras"]}
    assert labels["Vencido"] == "605" and labels["Mayor deudor: Cliente A"] == "2420"
    for decision in decisions.values():
        assert decision["accion"] and decision["cifras"], "toda recomendación enseña sus cifras"


def test_sin_datos_no_inventa_nada(
    client: TestClient, auth_headers: dict[str, str], ledger_db: tuple[Engine, str]
) -> None:
    headers = {**auth_headers, "X-Tenant-Id": "00000000-0000-0000-0000-000000000009"}
    data = client.post("/reports/cash-flow", json={"periodo": Q1}, headers=headers).json()
    assert data["metadatos"]["con_datos"] is False
    assert set(data) == {"metadatos"}


def test_validacion_de_supuestos(api: TestClient) -> None:
    for bad in (
        {"crecimiento_ingresos_pct": 500},
        {"mes_inversion": 13},
        {"dias_cobro": -1},
        {"inventado": 1},
    ):
        response = api.post("/reports/cash-flow", json={"periodo": Q1, "supuestos": bad})
        assert response.status_code == 422, bad
    assert api.post("/reports/cash-flow", json={"periodo": Q1, "sql": "x"}).status_code == 422
    client_without = api.post(
        "/reports/cash-flow", json={"periodo": Q1}, headers={"X-Engine-Secret": "x"}
    )
    assert client_without.status_code == 401


# --- Modelo de proyección, aislado ---------------------------------------------------------


def _base(**changes: Any) -> Baseline:
    values: dict[str, Any] = dict(
        start=date(2026, 1, 1), cash=D(10000), receivables=D(2000), payables=D(500),
        monthly_revenue=D(1000), monthly_cost_of_sales=D(400), monthly_overheads=D(300),
        monthly_external_overheads=D(100), monthly_capex=D(0), collection_days=D(60), payment_days=D(30),
    )  # fmt: skip
    return Baseline(**{**values, **changes})


def test_proyeccion_estable_al_ritmo_actual() -> None:
    points = project(_base(), Assumptions())
    assert len(points) == 12
    assert all(p.ebitda == D(300) and p.free_cash_flow == D(300) for p in points)
    assert points[-1].cash == D(13600)
    assert points[0].month == date(2026, 1, 1) and points[-1].month == date(2026, 12, 1)


def test_crecer_consume_caja_al_principio() -> None:
    """Vender más aumenta el saldo de clientes antes de cobrarlo."""
    flat = project(_base(), Assumptions())[0]
    growing = project(_base(), Assumptions(crecimiento_ingresos_pct=D(10)))[0]
    assert growing.ebitda > flat.ebitda
    # +100 de ingresos: +60 de margen, -200 de clientes y +40 de proveedores (compras de 540).
    assert growing.free_cash_flow == D(300) + D(60) - D(200) + D(40)


def test_punto_de_equilibrio_y_margen() -> None:
    base = _base()
    assert base.gross_margin == D("0.6")
    assert base.break_even_revenue == D(500)  # 300 de estructura / 60 % de margen
    assert _base(monthly_revenue=D(0)).break_even_revenue is None
    assert _base(monthly_cost_of_sales=D(1000)).break_even_revenue is None


def test_sin_ingresos_no_divide_entre_cero() -> None:
    points = project(
        _base(monthly_revenue=D(0), monthly_cost_of_sales=D(0)),
        Assumptions(crecimiento_ingresos_pct=D(10)),
    )
    assert all(p.revenue == 0 and p.ebitda == D(-300) for p in points)
    assert scenarios(_base(monthly_revenue=D(0)), Assumptions())[1].shortfall_month is None


def test_escenarios_ordenados_y_ruptura() -> None:
    result = scenarios(_base(cash=D(1000), monthly_overheads=D(800)), Assumptions())
    assert [s.id for s in result] == ["prudente", "esperado", "optimista"]
    assert result[0].final_cash < result[1].final_cash < result[2].final_cash
    # EBITDA de -200 al mes con 1000 en caja: se rompe en el sexto mes.
    assert result[1].shortfall_month == date(2026, 6, 1)
    assert result[1].lowest.month == date(2026, 12, 1)


def test_la_conversion_no_se_da_con_ebitda_negativo(api: TestClient) -> None:
    # Marzo: EBITDA de 0 y caja libre de -600. Un porcentaje ahí no significa nada.
    kpis = {
        k["id"]: k
        for k in report(api, {"desde": "2026-03-01", "hasta": "2026-03-31"})["indicadores"]
    }
    assert kpis["ebitda"]["valor"] == "0"
    assert kpis["conversion_caja"]["valor"] is None


def test_la_evolucion_no_pasa_del_ultimo_mes_con_datos(api: TestClient) -> None:
    rows = report(api, {"desde": "2026-01-01", "hasta": "2026-12-31"})["evolucion"]
    assert (rows[0]["mes"], rows[-1]["mes"]) == ("2025-04-01", "2026-03-01")


def test_el_plazo_de_un_escenario_llega_poco_a_poco() -> None:
    """Prudente: 15 días más de cobro, repartidos en tres meses (5, 10 y 15)."""
    base = _base()
    flat = project(base, Assumptions())
    late = project(base, Assumptions(), collection_days_shift=D(15))
    # 60 días son 2000 de saldo: cada 5 días de más retienen 166,67 de caja.
    step = D(2000) * 5 / 60
    for month in range(3):
        assert abs((flat[month].free_cash_flow - late[month].free_cash_flow) - step) < D("0.0001")
    assert late[3].free_cash_flow == flat[3].free_cash_flow
