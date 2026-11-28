"""Modelo del simulador (SIM-2): cifras hechas a mano, cuadre de caja, palancas y descomposición.

El plan de referencia es deliberadamente sencillo para poder comprobarlo de cabeza:

    ventas 10.000,00 al mes con un coste del 60 %           -> margen 4.000,00
    un puesto de 24.000 al año, 12 pagas y 30 % de empresa  -> 2.000 x 1,30 = 2.600,00 al mes
    un gasto fijo de 1.000,00 al mes
    EBITDA mensual 400,00; en 12 meses 4.800,00; caja inicial 5.000,00 -> caja final 9.800,00
"""

from decimal import Decimal
from typing import Any

import pytest
from pydantic import ValidationError

from engine.simulador.modelo import Palancas, Plan, descomponer, simular

D = Decimal


def sales(**extra: Any) -> dict[str, Any]:
    return {
        "id": "venta",
        "nombre": "Venta",
        "metodo": "importe",
        "importe_mensual": "10000.00",
        "coste_pct": "60",
        **extra,
    }


def position(**extra: Any) -> dict[str, Any]:
    return {
        "id": "ana",
        "nombre": "Administrativa",
        "personas": 1,
        "sueldo_bruto_anual": "24000.00",
        "pagas": 12,
        "coste_empresa_pct": "30",
        **extra,
    }


def plan(**extra: Any) -> Plan:
    data: dict[str, Any] = {
        "anio": 2027,
        "mes_inicio": 1,
        "horizonte": 12,
        "ventas": [sales()],
        "puestos": [position()],
        "gastos_fijos": [{"id": "alquiler", "nombre": "Alquiler", "importe_mensual": "1000.00"}],
        "caja_inicial": "5000.00",
        **extra,
    }
    return Plan.model_validate(data)


def levers(**extra: Any) -> Palancas:
    return Palancas.model_validate(extra)


def total(result: dict[str, Any], key: str) -> Decimal:
    return D(result["pyg_totales"][key])


def indicator(result: dict[str, Any], key: str) -> Decimal:
    return D(result["indicadores"][key])


# ------------------------------------------------------------------------------ el plan de base


def test_el_plan_de_referencia_da_las_cifras_hechas_a_mano() -> None:
    result = simular(plan())
    assert result["meses"][0] == "2027-01" and result["meses"][-1] == "2027-12"
    for key, expected in (
        ("ventas", "10000.00"), ("coste_ventas", "6000.00"), ("margen_bruto", "4000.00"),
        ("personal", "2600.00"), ("gastos_fijos", "1000.00"), ("ebitda", "400.00"),
    ):  # fmt: skip
        assert set(result["pyg"][key]) == {expected}, key
    assert total(result, "ventas") == D("120000.00")
    assert total(result, "ebitda") == D("4800.00")
    assert total(result, "resultado") == D("4800.00")
    assert indicator(result, "caja_final") == D("9800.00")
    assert result["indicadores"]["caja_minima"] == {"importe": "5400.00", "mes": "2027-01"}
    assert result["indicadores"]["meses_en_deficit"] == [] and result["alertas"] == []


def test_el_punto_de_equilibrio_sale_de_la_estructura_y_el_margen() -> None:
    be = simular(plan())["indicadores"]["punto_de_equilibrio"]
    # Estructura 2.600 + 1.000 = 3.600 al mes; margen del 40 %: hacen falta 9.000 de ventas.
    assert be == {
        "evaluable": True,
        "ventas_mensuales_necesarias": "9000.00",
        "ventas_mensuales_medias": "10000.00",
        "margen_de_seguridad": "1000.00",
        "margen_bruto_pct": "40.00",
        "estructura_mensual": "3600.00",
    }
    # Si vender cuesta más de lo que se cobra, no hay equilibrio que calcular, y se dice por qué.
    losing = simular(plan(ventas=[sales(coste_pct="100")]))["indicadores"]["punto_de_equilibrio"]
    assert losing["evaluable"] is False and "no hay margen" in losing["motivo"]
    empty = simular(plan(ventas=[]))["indicadores"]["punto_de_equilibrio"]
    assert empty == {"evaluable": False, "motivo": "El plan no tiene ventas."}


def test_el_impuesto_es_el_tipo_del_usuario_sobre_el_bai_positivo_de_cada_mes() -> None:
    result = simular(plan(tipo_impuesto_pct="25"))
    assert set(result["pyg"]["impuestos"]) == {"100.00"}  # 25 % de 400
    assert total(result, "resultado") == D("3600.00")
    assert indicator(result, "caja_final") == D("8600.00")  # el impuesto también sale de caja
    # Con pérdidas no hay impuesto (ni devolución).
    assert (
        total(
            simular(plan(tipo_impuesto_pct="25", puestos=[position(sueldo_bruto_anual="60000")])),
            "impuestos",
        )
        == 0
    )


# ------------------------------------------------------------------------------ líneas de venta


def test_unidades_por_precio_con_crecimiento_y_coste_unitario() -> None:
    line = {
        "id": "u", "nombre": "Unidades", "metodo": "unidades_precio", "unidades_mes": "100",
        "precio": "50.00", "crecimiento_mensual_pct": "10", "coste_unitario": "30.00",
    }  # fmt: skip
    result = simular(plan(ventas=[line], puestos=[], gastos_fijos=[]))
    # Mes 1: 100 uds x 50 = 5.000; mes 2: 110 uds = 5.500; mes 3: 121 uds = 6.050. Coste = uds x 30.
    assert result["pyg"]["ventas"][:3] == ["5000.00", "5500.00", "6050.00"]
    assert result["pyg"]["coste_ventas"][:3] == ["3000.00", "3300.00", "3630.00"]
    assert result["pyg"]["margen_bruto"][:3] == ["2000.00", "2200.00", "2420.00"]


def test_una_serie_mes_a_mes_se_usa_tal_cual() -> None:
    series = [str(1000 * (i + 1)) for i in range(12)]
    result = simular(plan(ventas=[sales(metodo="serie", serie=series, importe_mensual=None)]))
    assert result["pyg"]["ventas"][0] == "1000.00" and result["pyg"]["ventas"][11] == "12000.00"
    assert total(result, "ventas") == D("78000.00")  # 1.000 x (1 + 2 + ... + 12)


# --------------------------------------------------------------------------------------- personal


def test_con_14_pagas_las_extras_caen_en_junio_y_diciembre_y_el_total_es_exacto() -> None:
    result = simular(plan(puestos=[position(pagas=14)]))
    staff = [D(v) for v in result["pyg"]["personal"]]
    # Mes normal: 24.000 / 14 x 1,30 = 2.228,5714... -> 2.228,57. Junio y diciembre llevan dos pagas.
    assert staff[0] == D("2228.57") and staff[4] == D("2228.57")
    assert staff[5] == D("4457.14") and staff[11] == D("4457.14")
    # El redondeo acumulado no pierde ni un céntimo: 24.000 x 1,30 = 31.200 exactos en el año.
    assert sum(staff) == D("31200.00")


def test_con_15_pagas_hay_extra_en_marzo_junio_y_diciembre() -> None:
    result = simular(plan(puestos=[position(pagas=15, coste_empresa_pct="0")]))
    staff = [D(v) for v in result["pyg"]["personal"]]
    assert staff[0] == D("1600.00") and staff[2] == D("3200.00")  # 24.000 / 15 = 1.600
    assert staff[5] == D("3200.00") and staff[11] == D("3200.00")
    assert sum(staff) == D("24000.00")


def test_un_puesto_nuevo_y_una_baja_cambian_el_personal_solo_desde_su_mes() -> None:
    hire = {
        "tipo": "puesto_nuevo",
        "puesto": position(
            id="luis",
            nombre="Comercial",
            sueldo_bruto_anual="12000",
            coste_empresa_pct="0",
            desde_mes=4,
        ),
    }
    base = D("2600.00") * 12
    with_hire = simular(plan(), levers(sucesos=[hire]))
    assert D(with_hire["pyg"]["personal"][2]) == D("2600.00")  # antes de contratar
    assert D(with_hire["pyg"]["personal"][3]) == D("3600.00")  # 2.600 + 12.000 / 12
    assert total(with_hire, "personal") == base + D("1000.00") * 9
    leave = simular(
        plan(), levers(sucesos=[{"tipo": "baja_puesto", "puesto": "ana", "desde_mes": 7}])
    )
    assert total(leave, "personal") == D("2600.00") * 6  # trabaja hasta el mes 6
    gone = simular(
        plan(), levers(sucesos=[{"tipo": "baja_puesto", "puesto": "ana", "desde_mes": 1}])
    )
    assert total(gone, "personal") == 0


def test_la_palanca_de_personal_escala_los_sueldos() -> None:
    result = simular(plan(), levers(personal_pct="10"))
    assert total(result, "personal") == D("34320.00")  # 31.200 x 1,10


# --------------------------------------------------------------------------------- gastos fijos


def test_un_gasto_fijo_sube_cada_ano_desde_el_mes_13() -> None:
    big = plan(
        horizonte=24,
        gastos_fijos=[
            {
                "id": "alquiler",
                "nombre": "Alquiler",
                "importe_mensual": "1000.00",
                "subida_anual_pct": "10",
            }
        ],
    )
    fixed = simular(big)["pyg"]["gastos_fijos"]
    assert fixed[11] == "1000.00" and fixed[12] == "1100.00" and fixed[23] == "1100.00"


def test_un_gasto_puntual_resta_del_resultado_y_de_la_caja_en_su_mes() -> None:
    one_off = {"tipo": "gasto_unico", "nombre": "Reforma", "importe": "1000.00", "mes": 3}
    result = simular(plan(), levers(sucesos=[one_off]))
    assert result["pyg"]["gastos_puntuales"][2] == "1000.00"
    assert total(result, "resultado") == D("3800.00")
    assert D(result["caja"]["caja_final"][2]) == D("5000.00") + D("400.00") * 3 - D("1000.00")


# ------------------------------------------------------------------------------------- palancas


def test_el_volumen_arrastra_el_coste_y_el_precio_no() -> None:
    volume = simular(plan(), levers(volumen_pct="10"))
    assert total(volume, "ventas") == D("132000.00")
    assert total(volume, "coste_ventas") == D(
        "79200.00"
    )  # el coste sigue al volumen: 60 % de 132.000
    price = simular(plan(), levers(precio_pct="10"))
    assert total(price, "ventas") == D("132000.00")
    assert total(price, "coste_ventas") == D(
        "72000.00"
    )  # subir el precio no encarece lo que cuesta
    assert total(price, "resultado") == D("4800.00") + D("12000.00")


def test_una_subida_de_proveedor_afecta_solo_desde_su_mes_y_a_sus_lineas() -> None:
    tagged = plan(
        ventas=[
            sales(proveedor="alfa"),
            sales(id="otra", nombre="Otra", importe_mensual="1000", proveedor="beta"),
        ]
    )
    base = simular(tagged)
    rise = simular(tagged, levers(proveedores=[{"proveedor": "alfa", "pct": "10", "desde_mes": 7}]))
    # Solo la línea de alfa (6.000 de coste al mes) sube un 10 % durante 6 meses: 600 x 6 = 3.600.
    assert D(rise["pyg"]["coste_ventas"][5]) == D(base["pyg"]["coste_ventas"][5])
    assert D(rise["pyg"]["coste_ventas"][6]) == D(base["pyg"]["coste_ventas"][6]) + D("600.00")
    assert total(rise, "resultado") == total(base, "resultado") - D("3600.00")
    general = simular(tagged, levers(proveedores=[{"pct": "10", "desde_mes": 7}]))
    assert total(general, "resultado") == total(base, "resultado") - D("3600.00") - D("60.00") * 6


def test_una_subida_a_un_proveedor_que_no_existe_se_avisa() -> None:
    result = simular(plan(), levers(proveedores=[{"proveedor": "fantasma", "pct": "10"}]))
    assert [a["codigo"] for a in result["alertas"]] == ["proveedor_sin_efecto"]
    assert total(result, "resultado") == D("4800.00")  # y no cambia nada


def test_perder_a_un_cliente_resta_sus_ventas_y_su_margen_desde_su_mes() -> None:
    lost = {
        "tipo": "perdida_ventas",
        "nombre": "Pierdo al mayor cliente",
        "pct": "50",
        "desde_mes": 4,
    }
    result = simular(plan(), levers(sucesos=[lost]))
    assert result["pyg"]["ventas"][2] == "10000.00" and result["pyg"]["ventas"][3] == "5000.00"
    assert total(result, "ventas") == D("75000.00")
    assert total(result, "resultado") == D("4800.00") - D(
        "18000.00"
    )  # 5.000 x 9 meses x 40 % de margen
    # Es un déficit de caja: se enseña, con el mes en que empieza, y no se cubre con deuda.
    assert indicator(result, "caja_final") == D("-8200.00")
    assert result["indicadores"]["meses_en_deficit"][0] == "2027-07"
    assert result["indicadores"]["caja_minima"] == {"importe": "-8200.00", "mes": "2027-12"}
    assert [a["codigo"] for a in result["alertas"]] == ["deficit_de_caja"]


def test_cobrar_mas_tarde_cambia_la_caja_pero_no_el_resultado() -> None:
    result = simular(plan(), levers(dias_cobro="30"))
    assert total(result, "resultado") == D("4800.00")
    # Con 30 días, al acabar el año quedan por cobrar las ventas de un mes entero: 10.000.
    assert indicator(result, "caja_final") == D("-200.00")
    assert result["caja"]["cobros"][0] == "0.00"
    # Y pagar más tarde a proveedores alivia la caja sin tocar el resultado: 6.000 sin pagar.
    kinder = simular(plan(), levers(dias_cobro="30", dias_pago="30"))
    assert indicator(kinder, "caja_final") == D("5800.00")


def test_los_saldos_de_apertura_entran_en_los_cobros_del_primer_mes() -> None:
    result = simular(plan(dias_cobro="30", clientes_inicial="10000.00"))
    # Se cobra lo del mes anterior (10.000) y queda por cobrar lo de este mes: la caja no se mueve.
    assert result["caja"]["cobros"][0] == "10000.00"
    assert indicator(result, "caja_final") == D("9800.00")


# --------------------------------------------------------------------- inversión y financiación


def test_un_capex_sale_de_caja_en_su_mes_y_se_amortiza_sin_ser_gasto() -> None:
    capex = {
        "tipo": "capex",
        "item": {"nombre": "Furgoneta", "importe": "6000.00", "mes": 1, "vida_util_meses": 60},
    }
    result = simular(plan(), levers(sucesos=[capex]))
    assert result["caja"]["inversion"][0] == "6000.00"
    assert total(result, "amortizaciones") == D("1200.00")  # 6.000 / 60 meses x 12
    assert total(result, "ebitda") == D("4800.00")  # no es gasto de explotación
    assert total(result, "resultado") == D("3600.00")
    assert indicator(result, "caja_final") == D("9800.00") - D("6000.00")


def test_un_prestamo_entra_en_caja_y_su_interes_va_a_resultados_cuadrando_la_caja() -> None:
    loan = {
        "tipo": "prestamo",
        "item": {
            "nombre": "Banco",
            "importe": "12000.00",
            "mes_disposicion": 1,
            "tipo_interes_pct": "6",
            "plazo_meses": 24,
        },
    }
    result = simular(plan(), levers(sucesos=[loan]))
    assert result["caja"]["disposicion_prestamos"][0] == "12000.00"
    assert D(result["pyg"]["financiero"][1]) < 0  # intereses desde el mes siguiente
    assert total(result, "resultado") < D("4800.00")
    assert result["caja"]["flujo"] == result["caja"]["flujo_indirecto"]  # directa == indirecta


def test_el_capex_fuera_del_plan_se_rechaza() -> None:
    capex = {
        "tipo": "capex",
        "item": {"nombre": "Nave", "importe": "1000", "mes": 20, "vida_util_meses": 12},
    }
    with pytest.raises(ValueError, match="fuera de los 12 meses"):
        simular(plan(), levers(sucesos=[capex]))


# ------------------------------------------------------------------------- cuadre y determinismo


def test_la_caja_directa_y_la_indirecta_coinciden_en_cada_mes_con_todo_activado() -> None:
    busy = plan(
        dias_cobro="45", dias_pago="20", clientes_inicial="7000.00", proveedores_inicial="2000.00",
        tipo_impuesto_pct="25", puestos=[position(pagas=14)],
        ventas=[sales(crecimiento_mensual_pct="1.5", proveedor="alfa")],
    )  # fmt: skip
    everything = levers(
        volumen_pct="7", precio_pct="3", personal_pct="2.5", gastos_fijos_pct="-4", dias_cobro="60",
        proveedores=[{"proveedor": "alfa", "pct": "8", "desde_mes": 5}],
        sucesos=[
            {"tipo": "perdida_ventas", "nombre": "Cliente", "pct": "30", "desde_mes": 6},
            {"tipo": "gasto_unico", "nombre": "Reforma", "importe": "2500.50", "mes": 9},
            {"tipo": "prestamo", "item": {"nombre": "B", "importe": "9999.99", "mes_disposicion": 2, "tipo_interes_pct": "5.25", "plazo_meses": 18, "carencia_meses": 3}},
            {"tipo": "capex", "item": {"nombre": "C", "importe": "7777.77", "mes": 3, "vida_util_meses": 40, "valor_residual": "777.77"}},
        ],
    )  # fmt: skip
    result = simular(busy, everything)
    assert result["caja"]["flujo"] == result["caja"]["flujo_indirecto"]
    # Y la caja final es la inicial más todos los flujos, a céntimos.
    flows = sum((D(v) for v in result["caja"]["flujo"]), D(0))
    assert (
        D(result["indicadores"]["caja_final"]) == D(result["indicadores"]["caja_inicial"]) + flows
    )


def test_las_mismas_entradas_dan_el_mismo_resultado_y_la_misma_huella() -> None:
    first = simular(plan(), levers(volumen_pct="5"))
    again = simular(plan(), levers(volumen_pct="5"))
    assert first == again and len(first["hash_entradas"]) == 64
    assert simular(plan(), levers(volumen_pct="6"))["hash_entradas"] != first["hash_entradas"]
    assert (
        simular(plan(caja_inicial="5000.01"), levers(volumen_pct="5"))["hash_entradas"]
        != first["hash_entradas"]
    )


def test_sin_palancas_el_escenario_es_el_plan() -> None:
    assert simular(plan()) == simular(plan(), Palancas())


# ----------------------------------------------------------------------------- descomposición


def test_la_descomposicion_suma_exactamente_el_cambio_total() -> None:
    scenario = levers(
        volumen_pct="10", precio_pct="5", personal_pct="3", gastos_fijos_pct="-2", dias_cobro="30", dias_pago="15",
        proveedores=[{"proveedor": None, "pct": "6", "desde_mes": 4}],
        sucesos=[
            {"tipo": "perdida_ventas", "nombre": "Cliente grande", "pct": "20", "desde_mes": 5},
            {"tipo": "gasto_unico", "nombre": "Reforma", "importe": "1500.00", "mes": 8},
        ],
    )  # fmt: skip
    result = descomponer(plan(), scenario)
    effects = result["efectos"]
    assert [e["palanca"] for e in effects] == [
        "volumen", "precio", "proveedor_1", "personal", "gastos_fijos", "suceso_1", "suceso_2", "dias_cobro", "dias_pago",
    ]  # fmt: skip
    assert sum(D(e["efecto_resultado"]) for e in effects) == D(result["total"]["resultado"])
    assert sum(D(e["efecto_caja_final"]) for e in effects) == D(result["total"]["caja_final"])
    # Y el total es lo que cambia de verdad entre el plan y el escenario.
    base, final = simular(plan()), simular(plan(), scenario)
    assert D(result["total"]["resultado"]) == indicator(final, "resultado_total") - indicator(
        base, "resultado_total"
    )
    assert D(result["total"]["caja_final"]) == indicator(final, "caja_final") - indicator(
        base, "caja_final"
    )


def test_cada_palanca_aporta_lo_que_se_espera_de_ella() -> None:
    result = descomponer(plan(), levers(precio_pct="10", dias_cobro="30"))
    by_name = {e["palanca"]: e for e in result["efectos"]}
    # Subir el precio un 10 % da 12.000 de más de resultado y de caja (con cobro al contado).
    assert by_name["precio"]["efecto_resultado"] == "12000.00"
    # Cobrar a 30 días no cambia el resultado y retrasa el cobro de un mes entero de ventas
    # (con el precio nuevo: 11.000 al mes).
    assert by_name["dias_cobro"]["efecto_resultado"] == "0.00"
    assert by_name["dias_cobro"]["efecto_caja_final"] == "-11000.00"


def test_una_palanca_sin_tocar_no_aparece_en_la_descomposicion() -> None:
    assert descomponer(plan(), Palancas())["efectos"] == []
    only_price = descomponer(plan(), levers(precio_pct="1"))["efectos"]
    assert [e["palanca"] for e in only_price] == ["precio"]


# ------------------------------------------------------------------------------ validación


def test_los_importes_en_coma_flotante_se_rechazan() -> None:
    with pytest.raises(ValidationError, match="como texto"):
        plan(ventas=[sales(importe_mensual=10000.5)])
    with pytest.raises(ValidationError, match="como texto"):
        Palancas.model_validate({"volumen_pct": 5.5})


@pytest.mark.parametrize(
    ("overrides", "message"),
    [
        ({"ventas": [sales(), sales()]}, "dos líneas de venta"),
        ({"ventas": [sales(metodo="serie", serie=["1"], importe_mensual=None)]}, "tiene 1 importes"),
        ({"ventas": [sales(importe_mensual=None)]}, "necesita su importe al mes"),
        ({"ventas": [sales(coste_unitario="3")]}, "no puede tener coste en porcentaje y coste por unidad"),
        ({"puestos": [position(desde_mes=5, hasta_mes=2)]}, "termina antes de empezar"),
        ({"puestos": [position(desde_mes=13)]}, "empieza después de acabar el plan"),
        ({"gastos_fijos": [{"id": "g", "nombre": "G", "importe_mensual": "1", "serie": ["1"] * 12}]}, "o un importe al mes o uno para cada mes"),
        ({"horizonte": 37}, "less than or equal to 36"),
        ({"mes_inicio": 13}, "less than or equal to 12"),
    ],
)  # fmt: skip
def test_un_plan_incoherente_se_rechaza_con_un_mensaje_que_nombra_el_elemento(
    overrides: dict[str, Any], message: str
) -> None:
    with pytest.raises(ValidationError, match=message):
        plan(**overrides)


@pytest.mark.parametrize(
    ("scenario", "message"),
    [
        ({"sucesos": [{"tipo": "perdida_ventas", "nombre": "X", "linea": "no_existe", "pct": "10", "desde_mes": 2}]}, "línea de venta que no existe"),
        ({"sucesos": [{"tipo": "baja_puesto", "puesto": "nadie", "desde_mes": 2}]}, "puesto que no existe"),
        ({"sucesos": [{"tipo": "gasto_unico", "nombre": "X", "importe": "5", "mes": 13}]}, "fuera de los 12 meses"),
        ({"proveedores": [{"pct": "5", "desde_mes": 20}]}, "fuera del plan"),
    ],
)  # fmt: skip
def test_una_palanca_que_no_cuadra_con_el_plan_se_rechaza(
    scenario: dict[str, Any], message: str
) -> None:
    with pytest.raises(ValueError, match=message):
        simular(plan(), levers(**scenario))
