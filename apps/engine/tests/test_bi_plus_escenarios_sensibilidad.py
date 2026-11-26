"""Sensibilidad de escenarios (06c): matriz y tornado con cifras calculadas a mano."""

from typing import Any

import pytest
from fastapi.testclient import TestClient

from engine.bi_plus import escenarios_modelo as modelo
from engine.bi_plus.escenarios_sensibilidad import SensitivityError, analyse
from tests.test_bi_plus_escenarios import (  # noqa: F401
    Ledger,
    api,
    freeze,
    ledger,
    post,
    scenario,
)
from tests.test_bi_plus_escenarios_modelo import make_base


def run_analysis(
    x: str, y: str | None = None, metric: str = "ebitda_horizonte", **overrides: Any
) -> dict[str, Any]:
    base = make_base(**overrides)
    assumptions = modelo.Assumptions()
    results = modelo.run(base, assumptions)
    return analyse(base, assumptions.model_dump(mode="json"), results, x, y, metric)


def test_matriz_de_una_variable_con_cifras_a_mano() -> None:
    # EBITDA mensual 10.000 - 4.000 - 2.000 - 1.000 = 3.000. El personal a -20, -10, 0, +10, +20 %
    # cuesta 1.600, 1.800, 2.000, 2.200 y 2.400: EBITDA mensual 3.400 ... 2.600, por 12 meses.
    result = run_analysis("personal_variacion_pct")
    assert result["x"]["valores"] == ["-20", "-10", "0", "10", "20"]
    assert result["celdas"] == [["40800.00", "38400.00", "36000.00", "33600.00", "31200.00"]]
    assert result["valor_del_escenario"] == "36000.00" and result["y"] is None


def test_matriz_de_dos_variables_cruza_margen_y_personal() -> None:
    result = run_analysis("personal_variacion_pct", "margen_bruto_pct")
    assert result["y"]["valores"] == ["50", "55", "60", "65", "70"]
    middle = result["celdas"][2]  # margen 60 % = el del escenario
    assert middle == ["40800.00", "38400.00", "36000.00", "33600.00", "31200.00"]
    # Margen 70 % (coste 3.000) y personal igual: EBITDA mensual 4.000.
    assert result["celdas"][4][2] == "48000.00"
    # Margen 50 % (coste 5.000) y personal igual: EBITDA mensual 2.000.
    assert result["celdas"][0][2] == "24000.00"


def test_una_celda_fuera_de_rango_queda_sin_valor_y_no_se_recorta() -> None:
    result = run_analysis("tipo_impuesto_pct")  # centro 0, paso 5: -10 y -5 no son válidos
    assert result["x"]["valores"] == ["-10", "-5", "0", "5", "10"]
    assert result["celdas"][0][:2] == [None, None]
    assert result["celdas"][0][2:] == ["36000.00"] * 3  # el impuesto no toca el EBITDA


def test_tornado_ordena_por_amplitud_con_efectos_aislados() -> None:
    result = run_analysis("personal_variacion_pct")
    tornado = {t["campo"]: t for t in result["tornado"]}
    assert result["tornado"][0]["campo"] == "margen_bruto_pct"  # la variable que más pesa
    assert tornado["margen_bruto_pct"]["bajo"]["diferencia"] == "-12000.00"
    assert tornado["margen_bruto_pct"]["alto"]["diferencia"] == "12000.00"
    assert tornado["margen_bruto_pct"]["amplitud"] == "24000.00"
    assert tornado["personal_variacion_pct"]["amplitud"] == "9600.00"
    # Los días de cobro y de pago valen 0 (la apertura no tiene clientes ni proveedores): su lado
    # bajo (-30 días) sale del rango admitido, así que no hay amplitud; el lado alto no afecta
    # al EBITDA.
    assert tornado["dias_cobro"]["bajo"]["metrica"] is None
    assert tornado["dias_cobro"]["alto"]["diferencia"] == "0.00"
    assert tornado["dias_cobro"]["amplitud"] is None and tornado["dias_pago"]["amplitud"] is None
    assert any("no aditivos" in note for note in result["notas"])


def test_la_metrica_cambia_el_resultado_y_las_peticiones_invalidas_se_rechazan() -> None:
    cash = run_analysis("personal_variacion_pct", metric="caja_minima")
    assert cash["metrica"]["nombre"] == "Caja mínima" and cash["celdas"][0][2] != "36000.00"
    with pytest.raises(SensitivityError, match="distintas"):
        run_analysis("dias_cobro", "dias_cobro")
    with pytest.raises(SensitivityError, match="métrica"):
        run_analysis("dias_cobro", metric="inventada")
    with pytest.raises(SensitivityError, match="variable"):
        run_analysis("inventada")


def test_sin_compras_no_hay_dias_de_pago_que_variar() -> None:
    with pytest.raises(SensitivityError, match="dias_pago"):
        run_analysis("dias_pago", coste_ventas="0.00", otros_gastos_explotacion="0.00")


def test_endpoint_sobre_una_version_concreta(
    api: tuple[Ledger, TestClient, dict[str, str]],  # noqa: F811
) -> None:
    _, client, headers = api
    base_id = freeze(client, headers).json()["id"]
    first = scenario(client, headers, base_id, "Escenario base")
    url = f"/bi-plus/escenarios/{first['id']}/sensibilidad"
    params = {"x": "personal_variacion_pct", "y": "margen_bruto_pct", "metrica": "ebitda_horizonte"}
    response = client.get(url, headers=headers, params=params)
    assert response.status_code == 200, response.text
    body = response.json()
    # Ventas 10.000, coste 4.000 y personal 2.000: EBITDA mensual 4.000 (48.000 al año).
    assert body["valor_del_escenario"] == "48000.00"
    assert body["celdas"][2] == ["52800.00", "50400.00", "48000.00", "45600.00", "43200.00"]
    assert body["etiqueta"] == "SIMULACIÓN — NO REAL" and body["version"] == 1
    assert body["hash_inputs"] == first["version"]["hash_inputs"]
    # Una revisión posterior no cambia la sensibilidad de la versión 1.
    client.post(
        f"/bi-plus/escenarios/{first['id']}/versiones", headers=headers,
        json={"supuestos": {"personal_variacion_pct": "10"}, "motivo": "Subida salarial"},
    )  # fmt: skip
    again = client.get(url, headers=headers, params={**params, "version": 1}).json()
    assert again["celdas"] == body["celdas"] and again["version"] == 1
    latest = client.get(url, headers=headers, params=params).json()
    assert latest["version"] == 2 and latest["valor_del_escenario"] == "45600.00"


def test_endpoint_rechaza_variables_repetidas_y_nombres_desconocidos(
    api: tuple[Ledger, TestClient, dict[str, str]],  # noqa: F811
) -> None:
    _, client, headers = api
    base_id = freeze(client, headers).json()["id"]
    first = scenario(client, headers, base_id, "Escenario base")
    url = f"/bi-plus/escenarios/{first['id']}/sensibilidad"
    same = client.get(url, headers=headers, params={"x": "dias_cobro", "y": "dias_cobro"})
    assert same.status_code == 422 and "distintas" in same.json()["detail"]
    assert client.get(url, headers=headers, params={"x": "inventada"}).status_code == 422
    assert (
        client.get(
            "/bi-plus/escenarios/9999/sensibilidad", headers=headers, params={"x": "dias_cobro"}
        ).status_code
        == 404
    )
    assert post(client, headers, "", base_id=base_id, nombre="Otro").status_code == 200
