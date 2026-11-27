"""CAPEX y préstamos de los escenarios (06d): casos dorados de la especificación y cifras a mano."""

from decimal import Decimal
from typing import Any

import pytest
from fastapi.testclient import TestClient
from pydantic import ValidationError

from engine.bi_plus.escenarios_financiacion import (
    CapexItem,
    LoanItem,
    capex_schedule,
    loan_calendar,
)
from engine.bi_plus.escenarios_modelo import Assumptions, run
from tests.test_bi_plus_escenarios import Ledger, api, freeze, ledger, post  # noqa: F401
from tests.test_bi_plus_escenarios_modelo import make_base

D = Decimal


def capex(**over: Any) -> dict[str, Any]:
    return {
        "nombre": "Maquinaria", "importe": "6000", "mes": 1, "puesta_en_servicio_mes": 2,
        "vida_util_meses": 120, **over,
    }  # fmt: skip


def loan(**over: Any) -> dict[str, Any]:
    return {
        "nombre": "Préstamo", "importe": "4000", "mes_disposicion": 1, "tipo_interes_pct": "0",
        "plazo_meses": 48, **over,
    }  # fmt: skip


def scenario(**assumptions: Any) -> dict[str, Any]:
    return run(make_base(), Assumptions.model_validate(assumptions))


def first(result: dict[str, Any], block: str, key: str) -> str:
    value: str = result[block][key][0]
    return value


def test_caso_a_de_la_especificacion_con_capex_de_6000_y_prestamo_de_4000() -> None:
    result = scenario(capex=[capex()], prestamos=[loan()])
    # Caja operativa 2.900; CAPEX 6.000 y préstamo 4.000: la caja sube 900 hasta 10.900.
    assert first(result, "caja", "flujo_operativo") == "2900.00"
    assert first(result, "caja", "inversion") == "6000.00"
    assert first(result, "caja", "disposicion_prestamos") == "4000.00"
    assert first(result, "caja", "flujo") == "900.00" == first(result, "caja", "flujo_indirecto")
    assert first(result, "balance", "tesoreria") == "10900.00"
    # Inmovilizado 5.000 - 500 + 6.000 = 10.500 (el CAPEX se amortiza desde el mes 2).
    assert first(result, "balance", "activo_no_corriente") == "10500.00"
    assert first(result, "balance", "prestamos_saldo") == "4000.00"
    assert first(result, "balance", "patrimonio_neto") == "17400.00"
    assert first(result, "balance", "total_activo") == "21400.00"
    assert first(result, "balance", "total_pasivo_pn") == "21400.00"
    # Ni el CAPEX ni el préstamo tocan el resultado del mes: EBITDA 3.000, resultado 2.400.
    assert first(result, "pyg", "ebitda") == "3000.00"
    assert first(result, "pyg", "resultado") == "2400.00"
    debt = D(first(result, "balance", "deuda_corto_plazo")) + D(
        first(result, "balance", "pasivo_no_corriente")
    )
    assert debt == D("4000.00")


def test_caso_c_interes_cero_cuota_exacta_y_ultima_ajustada() -> None:
    rows = loan_calendar(LoanItem.model_validate(loan()))
    principal = [r["principal"] for r in rows]
    assert sum(principal, D(0)) == D("4000.00")
    assert principal[1] == D("83.33") and principal[47] == D("83.33")
    assert principal[48] == D("83.49")  # 4.000 - 47 x 83,33: la última absorbe el redondeo
    assert rows[-1]["saldo"] == 0 and all(r["interes"] == 0 for r in rows)
    assert rows[0]["disposicion"] == D("4000") and rows[0]["saldo"] == D("4000")


def test_prestamo_con_interes_cuota_francesa_calculada_a_mano() -> None:
    # 12.000 al 12 % anual (1 % al mes) a 12 meses: cuota de 1.066,19.
    rows = loan_calendar(
        LoanItem.model_validate(loan(importe="12000", tipo_interes_pct="12", plazo_meses=12))
    )
    assert rows[0]["interes"] == 0  # el mes de la disposición no devenga
    assert (rows[1]["interes"], rows[1]["principal"], rows[1]["saldo"]) == (
        D("120.00"),
        D("946.19"),
        D("11053.81"),
    )
    assert (rows[2]["interes"], rows[2]["principal"]) == (D("110.54"), D("955.65"))
    assert sum((r["principal"] for r in rows), D(0)) == D("12000.00") and rows[-1]["saldo"] == 0
    last_payment = rows[-1]["principal"] + rows[-1]["interes"]
    assert abs(last_payment - D("1066.19")) < D("0.10")  # la última se ajusta unos céntimos


def test_la_carencia_es_solo_de_principal() -> None:
    rows = loan_calendar(
        LoanItem.model_validate(
            loan(importe="6000", tipo_interes_pct="12", plazo_meses=12, carencia_meses=3)
        )
    )
    assert [r["principal"] for r in rows[1:4]] == [D(0)] * 3  # tres meses solo de intereses
    assert [r["interes"] for r in rows[1:4]] == [D("60.00")] * 3
    assert rows[4]["principal"] > 0
    assert sum((r["principal"] for r in rows), D(0)) == D("6000.00")


def test_la_comision_de_apertura_va_a_resultado_financiero_y_a_caja_el_mes_de_la_disposicion() -> (
    None
):
    result = scenario(prestamos=[loan(importe="5000", comision_apertura_pct="1")])
    assert first(result, "pyg", "comisiones_prestamos") == "50.00"
    assert first(result, "pyg", "financiero") == "-150.00"  # -100 del histórico y -50 de comisión
    assert first(result, "pyg", "resultado") == "2350.00"
    assert first(result, "caja", "flujo") == "7850.00"  # 2.900 - 50 + 5.000


def test_el_saldo_se_divide_en_corto_y_largo_plazo_con_el_calendario_completo() -> None:
    result = scenario(prestamos=[loan(plazo_meses=48)])
    # Al cierre del mes 1 vencen en los 12 meses siguientes 12 x 83,33 = 999,96.
    assert first(result, "balance", "deuda_corto_plazo") == "999.96"
    assert first(result, "balance", "pasivo_no_corriente") == "3000.04"
    # Un préstamo más largo que el horizonte sigue en el balance, con su saldo íntegro.
    long = scenario(prestamos=[loan(plazo_meses=120)])
    assert long["balance"]["prestamos_saldo"][-1] != "0.00"
    total = D(long["balance"]["deuda_corto_plazo"][-1]) + D(
        long["balance"]["pasivo_no_corriente"][-1]
    )
    assert total == D(long["balance"]["prestamos_saldo"][-1])


def test_amortizacion_del_capex_lineal_con_residual_y_ultima_cuota_ajustada() -> None:
    plan = capex_schedule(
        [
            CapexItem.model_validate(
                capex(importe="1200", mes=1, puesta_en_servicio_mes=1, vida_util_meses=12)
            )
        ],
        12,
    )
    assert plan.payments[0] == D("1200") and plan.amortization == [D("100.00")] * 12
    residual = capex_schedule(
        [
            CapexItem.model_validate(
                capex(
                    importe="1200",
                    mes=1,
                    puesta_en_servicio_mes=1,
                    vida_util_meses=12,
                    valor_residual="120",
                )
            )
        ],
        12,
    )
    assert residual.amortization == [D("90.00")] * 12  # 1.080 / 12
    odd = capex_schedule(
        [
            CapexItem.model_validate(
                capex(importe="1000", mes=1, puesta_en_servicio_mes=1, vida_util_meses=3)
            )
        ],
        3,
    )
    assert odd.amortization == [D("333.33"), D("333.33"), D("333.34")]  # suma exacta 1.000
    late = capex_schedule(
        [
            CapexItem.model_validate(
                capex(importe="600", mes=1, puesta_en_servicio_mes=4, vida_util_meses=6)
            )
        ],
        6,
    )
    assert (
        late.amortization == [D(0)] * 3 + [D("100.00")] * 3
    )  # no amortiza hasta ponerse en servicio


def test_el_capex_no_es_gasto_y_solo_su_amortizacion_toca_el_resultado() -> None:
    base = scenario()
    with_capex = scenario(
        capex=[capex(importe="1200", mes=1, puesta_en_servicio_mes=1, vida_util_meses=12)]
    )
    assert with_capex["pyg"]["ebitda"] == base["pyg"]["ebitda"]
    # Resultado del mes 1: 2.400 menos 100 de amortización del CAPEX.
    assert first(with_capex, "pyg", "resultado") == "2300.00"
    assert first(with_capex, "caja", "flujo") == "1700.00"  # 2.900 - 1.200 pagados de golpe


def test_sin_financiacion_el_deficit_es_explicito_y_no_se_inventa_deuda() -> None:
    result = scenario(capex=[capex(importe="500000", puesta_en_servicio_mes=1)])
    assert "deficit_de_caja" in {a["codigo"] for a in result["alertas"]}
    assert result["balance"]["prestamos_saldo"] == ["0.00"] * 12
    assert result["balance"]["deuda_corto_plazo"] == ["0.00"] * 12


def test_cuadre_exacto_a_36_meses_con_capex_prestamo_carencia_y_comision() -> None:
    result = scenario(
        horizonte=36, crecimiento_ventas_pct="1.5", dias_cobro="45", dias_pago="30",
        tipo_impuesto_pct="23.5",
        capex=[capex(importe="48333.33", mes=3, puesta_en_servicio_mes=5, vida_util_meses=84, valor_residual="1200")],
        prestamos=[loan(importe="30000", mes_disposicion=2, tipo_interes_pct="6.35", plazo_meses=60, carencia_meses=6, comision_apertura_pct="0.75")],
    )  # fmt: skip
    assert result["cuadre"]["balance_diferencia_maxima"] == "0.00"
    assert result["cuadre"]["caja_directa_indirecta_diferencia_maxima"] == "0.00"
    assert result["balance"]["total_activo"] == result["balance"]["total_pasivo_pn"]
    assert D(result["metricas"]["inversion_horizonte"]) == D("48333.33")
    assert D(result["metricas"]["intereses_horizonte"]) > 0


def test_validaciones_de_capex_y_prestamos() -> None:
    bad: list[dict[str, Any]] = [
        {"capex": [capex(mes=13)]},  # fuera del horizonte de 12 meses
        {"capex": [capex(valor_residual="7000")]},
        {"capex": [capex(mes=3, puesta_en_servicio_mes=2)]},
        {"capex": [capex(importe="0")]},
        {"prestamos": [loan(mes_disposicion=13)]},
        {"prestamos": [loan(plazo_meses=12, carencia_meses=12)]},
        {"prestamos": [loan(tipo_interes_pct="101")]},
        {"capex": [capex()] * 11},
    ]
    for assumptions in bad:
        with pytest.raises(ValidationError):
            Assumptions.model_validate(assumptions)


def test_endpoint_con_capex_y_prestamo_y_error_claro_fuera_del_horizonte(
    api: tuple[Ledger, TestClient, dict[str, str]],  # noqa: F811
) -> None:
    _, client, headers = api
    base_id = freeze(client, headers).json()["id"]
    created = post(
        client, headers, "", base_id=base_id, nombre="Con inversión",
        supuestos={"capex": [capex(importe="6000")], "prestamos": [loan()]},
    )  # fmt: skip
    assert created.status_code == 200, created.text
    body = created.json()
    table = {row["campo"] for row in body["resultados"]["supuestos"]}
    assert {"capex.1", "prestamo.1"} <= table
    assert body["resultados"]["metricas"]["inversion_horizonte"] == "6000.00"
    assert body["resultados"]["cuadre"]["balance_diferencia_maxima"] == "0.00"
    bad = post(
        client, headers, "", base_id=base_id, nombre="Fuera del horizonte",
        supuestos={"capex": [capex(mes=20, puesta_en_servicio_mes=20)]},
    )  # fmt: skip
    assert bad.status_code == 422
    assert "fuera del horizonte" in bad.json()["detail"] and "Maquinaria" in bad.json()["detail"]
