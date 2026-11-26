"""Modelo determinista de escenarios (06a): casos dorados calculados a mano."""

from decimal import Decimal
from typing import Any

import pytest

from engine.bi_plus.escenarios_modelo import (
    Assumptions,
    FieldError,
    add_months,
    run,
)

D = Decimal
MONTHS = [add_months("2025-10", i) for i in range(1, 13)]  # 2025-11 .. 2026-10
ZEROS = ["0.00"] * 12


def make_base(**overrides: Any) -> dict[str, Any]:
    lines = {
        "ingresos": "10000.00", "otros_ingresos": "0.00", "coste_ventas": "4000.00",
        "personal": "2000.00", "otros_gastos_explotacion": "1000.00", "amortizaciones": "500.00",
        "financieros": "-100.00", "otros_resultados": "0.00", "impuestos": "0.00",
    }  # fmt: skip
    opening = {
        "tesoreria": "10000.00", "clientes": "0.00", "existencias": "0.00",
        "otros_activo_corriente": "0.00", "activo_no_corriente": "5000.00",
        "proveedores": "0.00", "pasivo_corriente": "0.00", "deuda_corto_plazo": "0.00",
        "pasivo_no_corriente": "0.00", "patrimonio_neto": "15000.00",
    }  # fmt: skip
    for key, value in overrides.items():
        if key in lines:
            lines[key] = value
        else:
            opening[key] = value
    return {
        "meses": MONTHS,
        "resultado": {line: [value] * 12 for line, value in lines.items()},
        "apertura": opening,
    }


def first(result: dict[str, Any], block: str, key: str) -> str:
    value: str = result[block][key][0]
    return value


def test_caso_a_de_la_especificacion_pyg_balance_y_caja() -> None:
    # Ventas 10.000, coste 4.000, personal 2.000, otros 1.000, amortización 500, interés 100.
    result = run(make_base(), Assumptions())
    assert first(result, "pyg", "ebitda") == "3000.00"
    assert first(result, "pyg", "ebit") == "2500.00"
    assert first(result, "pyg", "bai") == "2400.00"
    assert first(result, "pyg", "resultado") == "2400.00"
    # Sin circulante y con pago inmediato, la caja operativa es 2.900 (interés operativo).
    assert first(result, "caja", "flujo") == "2900.00"
    assert first(result, "caja", "flujo_indirecto") == "2900.00"
    # Apertura caja 10.000, inmovilizado 5.000, PN 15.000 -> cierre 12.900, 4.500 y 17.400.
    assert first(result, "balance", "tesoreria") == "12900.00"
    assert first(result, "balance", "activo_no_corriente") == "4500.00"
    assert first(result, "balance", "patrimonio_neto") == "17400.00"
    assert first(result, "balance", "total_activo") == "17400.00"
    assert first(result, "balance", "total_pasivo_pn") == "17400.00"
    assert result["cuadre"] == {
        "balance_diferencia_maxima": "0.00",
        "caja_directa_indirecta_diferencia_maxima": "0.00",
    }


def test_caso_b_cobro_a_mes_siguiente_sin_adelantar_cobros() -> None:
    base = make_base(
        ingresos="100.00", coste_ventas="0.00", personal="0.00", otros_gastos_explotacion="0.00",
        amortizaciones="0.00", financieros="0.00",
    )  # fmt: skip
    result = run(base, Assumptions(dias_cobro=D(30)))
    # Mes 1: ingreso 100, cliente 100 y cobro 0. Mes 2: cobro 100 y ningún ingreso adicional.
    assert result["pyg"]["ventas"][:2] == ["100.00", "100.00"]
    assert result["balance"]["clientes"][:2] == ["100.00", "100.00"]
    assert result["caja"]["cobros"][:2] == ["0.00", "100.00"]


def test_los_dias_por_defecto_salen_de_la_apertura_y_no_inventan_un_salto_de_caja() -> None:
    # Clientes de apertura = 3 meses de ventas -> 90 días implícitos: el saldo se mantiene.
    base = make_base(clientes="30000.00", patrimonio_neto="45000.00")
    result = run(base, Assumptions())
    assert result["balance"]["clientes"] == ["30000.00"] * 12
    assert result["caja"]["cobros"][0] == "10000.00"
    origin = {row["campo"]: row["origen"] for row in result["supuestos"]}
    assert origin["dias_cobro"] == "cálculo" and origin["margen_bruto_pct"] == "histórico"


def test_caso_d_caja_negativa_es_deficit_explicito_sin_financiacion_ficticia() -> None:
    result = run(make_base(personal="20000.00"), Assumptions())
    codes = {a["codigo"] for a in result["alertas"]}
    assert "deficit_de_caja" in codes
    assert result["metricas"]["primer_deficit"] is not None
    assert Decimal(result["metricas"]["caja_minima"]) < 0
    assert result["balance"]["deuda_corto_plazo"] == ZEROS  # nadie tapa el déficit con deuda
    assert result["cuadre"]["balance_diferencia_maxima"] == "0.00"


def test_caso_f_mismas_entradas_mismos_resultados() -> None:
    a = Assumptions(crecimiento_ventas_pct=D("1.5"), dias_cobro=D(45), tipo_impuesto_pct=D(25))
    assert run(make_base(), a) == run(make_base(), a)
    other = Assumptions(crecimiento_ventas_pct=D("2.0"), dias_cobro=D(45), tipo_impuesto_pct=D(25))
    assert run(make_base(), other) != run(make_base(), a)


def test_redondeo_a_36_meses_cuadra_exactamente() -> None:
    base = make_base(ingresos="10333.33", coste_ventas="4111.11", proveedores="1234.56",
                     patrimonio_neto="13765.44")  # fmt: skip
    a = Assumptions(
        horizonte=36, crecimiento_ventas_pct=D("2.5"), dias_cobro=D(45), dias_pago=D(37),
        tipo_impuesto_pct=D("23.5"), margen_bruto_pct=D("57.3"),
    )  # fmt: skip
    result = run(base, a)
    assert len(result["meses"]) == 36
    assert result["cuadre"]["balance_diferencia_maxima"] == "0.00"
    assert result["cuadre"]["caja_directa_indirecta_diferencia_maxima"] == "0.00"
    assert result["balance"]["total_activo"] == result["balance"]["total_pasivo_pn"]


def test_la_amortizacion_no_supera_el_inmovilizado_y_se_avisa() -> None:
    result = run(make_base(activo_no_corriente="800.00", patrimonio_neto="10800.00"), Assumptions())
    assert result["pyg"]["amortizaciones"][:4] == ["500.00", "300.00", "0.00", "0.00"]
    assert min(Decimal(v) for v in result["balance"]["activo_no_corriente"]) == 0
    assert "amortizacion_limitada" in {a["codigo"] for a in result["alertas"]}


def test_vista_anual_suma_flujos_y_toma_saldos_al_cierre() -> None:
    result = run(make_base(), Assumptions(horizonte=24))
    annual = result["anual"]
    assert annual["meses_por_periodo"] == [12, 12]
    # El inmovilizado (5.000) se amortiza a 500 al mes: 10 meses a 2.400 y 2 a 2.900 el primer año;
    # el segundo, ya sin amortización, 12 meses a 2.900.
    assert annual["pyg"]["resultado"] == ["29800.00", "34800.00"]
    assert annual["balance"]["tesoreria"][0] == result["balance"]["tesoreria"][11]
    assert annual["caja"]["caja_inicial"][1] == annual["caja"]["caja_final"][0]


def test_sin_ventas_en_la_base_no_se_inventa_un_ritmo() -> None:
    with pytest.raises(FieldError) as error:
        run(make_base(ingresos="0.00"), Assumptions())
    assert error.value.field == "base"


def test_supuestos_fuera_de_rango_o_desconocidos_se_rechazan() -> None:
    from pydantic import ValidationError

    for bad in ({"horizonte": 37}, {"dias_cobro": -1}, {"inventado": 1}):
        with pytest.raises(ValidationError):
            Assumptions.model_validate(bad)
