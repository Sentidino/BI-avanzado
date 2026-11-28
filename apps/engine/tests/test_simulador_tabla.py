"""Simulador (SIM-5a): la tabla mes a mes, la importación con errores por celda y el reparto."""

from decimal import Decimal
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import Engine

from engine.simulador.modelo import Plan
from engine.simulador.tabla import importar, month_text, repartir, tabla_de

D = Decimal
Grid = list[list[str | None]]


def plan_of(horizon: int = 12, **extra: Any) -> Plan:
    serie = [f"{1000 + i * 100}.00" for i in range(12)]
    return Plan.model_validate(
        {
            "anio": 2027, "mes_inicio": 1, "horizonte": horizon,
            "ventas": [
                {"id": "v_a", "nombre": "Servicios", "metodo": "importe",
                 "importe_mensual": "10000.00", "coste_pct": "40"},
                {"id": "v_b", "nombre": "Producto", "metodo": "unidades_precio",
                 "unidades_mes": "40", "precio": "120.00", "coste_unitario": "60.00"},
                {"id": "v_c", "nombre": "Año pasado", "metodo": "serie",
                 "serie": serie[:horizon], "coste_pct": "30"},
            ],
            "gastos_fijos": [
                {"id": "g_a", "nombre": "Alquiler", "importe_mensual": "500.00", "desde_mes": 3},
                {"id": "g_b", "nombre": "Seguros", "serie": ["100.00"] * horizon},
            ],
            **extra,
        }
    )  # fmt: skip


def es(value: str) -> str:
    """«10000.00» -> «10.000,00»: como lo escribiría quien usa Excel en español."""
    whole, cents = value.split(".")
    sign, digits = ("-", whole[1:]) if whole.startswith("-") else ("", whole)
    return f"{sign}{int(digits):,}".replace(",", ".") + f",{cents}"


def template(plan: Plan, labels: str = "text") -> Grid:
    table = tabla_de(plan)
    head: list[str | None] = ["Tipo", "Concepto"]
    head += [month_text(m) if labels == "text" else m for m in table["meses"]]
    rows: Grid = [
        ["Ventas" if r["tipo"] == "ventas" else "Gasto fijo", r["nombre"], *map(es, r["valores"])]
        for r in table["filas"]
    ]
    return [head, *rows]


# --------------------------------------------------------------------------------------- tabla


def test_la_tabla_enseña_lo_que_se_simula_mes_a_mes() -> None:
    table = tabla_de(plan_of())
    assert table["meses"][0] == "2027-01" and table["meses"][-1] == "2027-12"
    rows = {r["id"]: r for r in table["filas"]}
    assert rows["v_a"]["valores"] == ["10000.00"] * 12 and rows["v_a"]["convierte"] is True
    assert rows["v_b"]["valores"] == ["4800.00"] * 12  # 40 unidades x 120 €
    assert rows["v_c"]["valores"][:3] == ["1000.00", "1100.00", "1200.00"]
    assert rows["v_c"]["convierte"] is False
    # Un gasto que empieza en el mes 3 no cuenta antes.
    assert rows["g_a"]["valores"][:4] == ["0.00", "0.00", "500.00", "500.00"]
    assert rows["g_b"]["metodo"] == "serie" and rows["g_b"]["convierte"] is False
    # Los totales los da el motor: 12 x 10.000, 12 x 4.800, 10 meses de alquiler (del 3 al 12) y 12 x 100.
    assert (rows["v_a"]["total"], rows["v_b"]["total"]) == ("120000.00", "57600.00")
    assert (rows["g_a"]["total"], rows["g_b"]["total"]) == ("5000.00", "1200.00")


def test_subir_otra_vez_la_plantilla_sin_tocar_nada_no_cambia_nada() -> None:
    plan = plan_of()
    out = importar(plan, template(plan))
    assert out["errores"] == [] and out["aplicable"] is False and out["sin_cambios"] is True
    assert {r["accion"] for r in out["filas"]} == {"sin_cambios"}
    # Las líneas de importe y de unidades siguen siéndolo: no se convierten sin motivo.
    assert out["plan"]["ventas"][0]["metodo"] == "importe"
    assert out["plan"]["ventas"][1]["metodo"] == "unidades_precio"


def test_las_cabeceras_valen_en_formato_iso_abreviado_o_con_guion() -> None:
    plan = plan_of(3)
    for labels in (["2027-01", "2027-02", "2027-03"], ["ene 2027", "feb 2027", "mar 2027"],
                   ["Enero-2027", "febrero de 2027", "MARZO/2027"]):  # fmt: skip
        grid = template(plan)
        grid[0] = ["Tipo", "Concepto", *labels]
        assert importar(plan, grid)["errores"] == [], labels


def test_editar_una_celda_pasa_la_linea_a_mes_a_mes_y_lo_dice() -> None:
    plan = plan_of()
    grid = template(plan)
    grid[1][4] = "12.000,50"  # Servicios, marzo
    out = importar(plan, grid)
    assert out["errores"] == [] and out["aplicable"] is True
    [changed] = [r for r in out["filas"] if r["accion"] != "sin_cambios"]
    assert changed["nombre"] == "Servicios" and changed["accion"] == "actualiza"
    assert changed["convierte"] is True and "pasa a «mes a mes»" in changed["nota"]
    assert changed["total"] == "122000.50"  # 11 meses de 10.000 y uno de 12.000,50
    line = out["plan"]["ventas"][0]
    assert line["metodo"] == "serie" and line["serie"][2] == "12000.50"
    assert line["serie"][0] == "10000.00" and line["coste_pct"] == "40"
    assert "importe_mensual" not in line and line["crecimiento_mensual_pct"] == "0"
    Plan.model_validate(out["plan"])  # el plan que sale es válido tal cual


def test_una_linea_con_coste_por_unidad_conserva_su_margen_al_pasar_a_mes_a_mes() -> None:
    plan = plan_of()
    grid = template(plan)
    grid[2][2] = "5.000,00"  # Producto, enero
    out = importar(plan, grid)
    line = out["plan"]["ventas"][1]
    # 60 € de coste sobre 120 € de precio: el 50 % de la venta, con cuatro decimales.
    assert line["coste_pct"] == "50.0000"
    assert not {"coste_unitario", "precio", "unidades_mes"} & set(line)
    note = next(r["nota"] for r in out["filas"] if r["nombre"] == "Producto")
    assert "coste por unidad se convierte en un porcentaje" in note


def test_los_gastos_con_importe_fijo_tambien_pasan_a_serie_con_su_subida() -> None:
    plan = plan_of()
    grid = template(plan)
    grid[4][5] = "650,00"  # Alquiler, abril
    out = importar(plan, grid)
    cost = next(c for c in out["plan"]["gastos_fijos"] if c["id"] == "g_a")
    assert cost["serie"][3] == "650.00" and cost["serie"][4] == "500.00"
    assert "importe_mensual" not in cost and cost["desde_mes"] == 3
    assert "su importe fijo deja de aplicarse" in next(
        r["nota"] for r in out["filas"] if r["nombre"] == "Alquiler"
    )


def test_una_fila_nueva_crea_la_linea_o_el_gasto() -> None:
    plan = plan_of()
    grid = template(plan)
    grid.append(["Ventas", "Nueva línea", *["1,00"] * 12])
    grid.append(["gasto fijo", "Gestoría", *["150,00"] * 12])
    out = importar(plan, grid)
    assert out["errores"] == [] and out["aplicable"] is True
    assert [r["accion"] for r in out["filas"] if r["accion"] == "crea"] == ["crea", "crea"]
    assert out["plan"]["ventas"][-1] == {
        "id": "v_nueva_linea", "nombre": "Nueva línea", "metodo": "serie",
        "serie": ["1.00"] * 12, "crecimiento_mensual_pct": "0",
    }  # fmt: skip
    assert out["plan"]["gastos_fijos"][-1]["id"] == "g_gestoria"


def test_el_nombre_se_reconoce_sin_mayusculas_ni_tildes() -> None:
    plan = plan_of()
    grid = template(plan)
    grid[3][0], grid[3][1] = "VENTAS", "  AÑO   pasado "
    assert importar(plan, grid)["sin_cambios"] is True


# ---------------------------------------------------------------------------------- los errores


def test_una_tabla_con_errores_conocidos_da_exactamente_esos_errores() -> None:
    plan = plan_of(3)
    month_row: list[str | None] = [
        "Tipo",
        "Concepto",
        "enero de 2027",
        "febrero de 2027",
        "marzo de 2027",
    ]
    grid: Grid = [
        month_row,
        ["Ventas", "Servicios", "1.2.3", "1.000", "1.000,5"],
        ["Ingresos", "X", "1", "2", "3"],
        ["Gasto fijo", "", "5", "6", "7"],
        ["Gasto fijo", "Seguros", "1", "", "3"],
        ["Gasto fijo", "seguros", "1", "2", "3"],
        ["Ventas", "Otra", "1", "2", "3", "4"],
        [None, None, None],
        ["Ventas", "Última", "1,234", "2", "99999999999999"],
    ]  # fmt: skip
    out = importar(plan, grid)
    assert [e["mensaje"] for e in out["errores"]] == [
        "Fila 2, enero de 2027: «1.2.3» no es un importe válido. Escribe, por ejemplo, 1.234,56.",
        "Fila 3: el tipo «Ingresos» no existe. Usa «Ventas» o «Gasto fijo».",
        "Fila 4: falta el concepto (el nombre de la línea o del gasto).",
        "Fila 5, febrero de 2027: está vacía. Escribe 0 si no hay importe.",
        "Fila 6: «seguros» aparece dos veces (ya estaba en la fila 5).",
        "Fila 7: tiene más importes que los 3 meses del plan.",
        "Fila 9, enero de 2027: «1,234» no es un importe válido. Escribe, por ejemplo, 1.234,56.",
        "Fila 9, marzo de 2027: «99999999999999» es demasiado grande.",
    ]
    assert out["errores"][0]["celda"] == "C2" and out["errores"][3]["celda"] == "D5"
    assert out["errores"][0]["mes"] == "2027-01"
    assert out["aplicable"] is False and out["plan"] is None  # con un error no se aplica nada


def test_la_cabecera_tiene_que_ser_la_del_plan() -> None:
    plan = plan_of(3)
    ok: list[str | None] = ["Tipo", "Concepto", "enero de 2027", "febrero de 2027", "marzo de 2027"]
    row: list[str | None] = ["Ventas", "Servicios", "1", "2", "3"]

    def messages(head: list[str | None]) -> list[str]:
        return [e["mensaje"] for e in importar(plan, [head, row])["errores"]]

    assert messages(["Concepto", "Tipo", *ok[2:]]) == [
        "La fila 1 tiene que ser la de los títulos: «Tipo», «Concepto» y un mes por columna."
    ]
    assert messages([*ok[:2], "enero de 2027", "febrero de 2027"]) == [
        "La tabla tiene 2 meses y el plan dura 3."
    ]
    assert messages([*ok[:2], "febrero de 2027", "enero de 2027", "marzo de 2027"]) == [
        "La columna C es «febrero de 2027» y tendría que ser «enero de 2027».",
        "La columna D es «enero de 2027» y tendría que ser «febrero de 2027».",
    ]
    assert messages([*ok[:2], "xyz", "febrero de 2027", "marzo de 2027"]) == [
        "La columna C («xyz») no es un mes: pon, por ejemplo, «enero de 2027»."
    ]
    assert (
        importar(plan, [])["errores"][0]["mensaje"] == "La tabla está vacía: no hay ninguna fila."
    )


def test_las_filas_se_cuentan_como_en_excel_aunque_haya_filas_vacias_antes() -> None:
    plan = plan_of(3)
    grid: Grid = [
        [None, None],
        ["Tipo", "Concepto", "ene 2027", "feb 2027", "mar 2027"],
        ["Ventas", "Servicios", "1", "x", "3"],
    ]
    [error] = importar(plan, grid)["errores"]
    assert error["fila"] == 3 and error["celda"] == "D3"
    assert error["mensaje"].startswith("Fila 3, febrero de 2027: «x»")


def test_demasiadas_lineas_para_el_plan_se_dice_sin_aplicar_nada() -> None:
    lines = [
        {"id": f"v{i}", "nombre": f"L{i}", "metodo": "importe", "importe_mensual": "1.00"}
        for i in range(30)
    ]
    plan = Plan.model_validate({"anio": 2027, "mes_inicio": 1, "horizonte": 1, "ventas": lines})
    grid = template(plan)
    grid.append(["Ventas", "Una más", "1,00"])
    out = importar(plan, grid)
    assert out["plan"] is None and out["aplicable"] is False and len(out["errores"]) == 1
    assert out["errores"][0]["fila"] is None


# ---------------------------------------------------------------------------------- el reparto


def test_el_reparto_suma_exactamente_el_total() -> None:
    parts = repartir(D("12000.01"), 12)
    assert parts[0] == "1000.01" and set(parts[1:]) == {"1000.00"}
    assert sum(D(p) for p in parts) == D("12000.01")
    assert repartir(D("100.00"), 3, [D(1), D(1), D(2)]) == ["25.00", "25.00", "50.00"]
    assert repartir(D("0.10"), 3) == ["0.04", "0.03", "0.03"]
    assert repartir(D("-100.00"), 3) == ["-33.34", "-33.33", "-33.33"]
    assert repartir(D("0.00"), 4) == ["0.00"] * 4
    # Con la estacionalidad del año pasado (ventas reales de cada mes) el reparto la sigue.
    weights = [D("100"), D("300"), D("600")]
    assert repartir(D("1000.00"), 3, weights) == ["100.00", "300.00", "600.00"]
    total = D("12345.67")
    seasonal = repartir(total, 3, weights)
    assert sum(D(p) for p in seasonal) == total


@pytest.mark.parametrize(
    ("total", "count", "weights", "message"),
    [
        (D("10.005"), 3, None, "dos decimales"),
        (D("10.00"), 0, None, "de 1 a 36 meses"),
        (D("10.00"), 3, [D(1), D(1)], "Hay 2 pesos y 3 meses"),
        (D("10.00"), 2, [D(0), D(0)], "tienen que sumar algo"),
        (D("10.00"), 2, [D(-1), D(3)], "no pueden ser negativos"),
    ],
)
def test_el_reparto_rechaza_lo_que_no_se_puede_repartir(
    total: D, count: int, weights: Any, message: str
) -> None:
    with pytest.raises(ValueError, match=message):
        repartir(total, count, weights)


# ----------------------------------------------------------------------------------- las rutas

ROOT = "/simulador/tabla"


@pytest.fixture
def api(
    db: tuple[Engine, str], client: TestClient, auth_headers: dict[str, str]
) -> tuple[TestClient, dict[str, str]]:
    return client, {**auth_headers, "X-Tenant-Id": db[1]}


def test_las_rutas_de_la_tabla_calculan_y_no_guardan(api: Any) -> None:
    client, h = api
    plan = plan_of(3).model_dump(mode="json", exclude_none=True)
    view = client.post(f"{ROOT}/vista", headers=h, json={"plan": plan})
    assert view.status_code == 200 and view.json()["filas"][1]["valores"] == ["4800.00"] * 3
    grid = template(plan_of(3))
    grid[1][3] = "9.999,99"
    done = client.post(f"{ROOT}/importar", headers=h, json={"plan": plan, "filas": grid})
    assert done.status_code == 200 and done.json()["aplicable"] is True
    grid[1][3] = "9.9.9"
    bad = client.post(f"{ROOT}/importar", headers=h, json={"plan": plan, "filas": grid})
    assert bad.json()["errores"][0]["mensaje"].startswith("Fila 2, febrero de 2027: «9.9.9»")
    spread = client.post(f"{ROOT}/repartir", headers=h, json={"total": "100.00", "meses": 3})
    assert spread.json() == {"valores": ["33.34", "33.33", "33.33"]}
    weighted = client.post(
        f"{ROOT}/repartir", headers=h, json={"total": "100.00", "meses": 2, "pesos": ["1", "3"]}
    )
    assert weighted.json() == {"valores": ["25.00", "75.00"]}
    wrong = client.post(
        f"{ROOT}/repartir", headers=h, json={"total": "10.00", "meses": 2, "pesos": ["0", "0"]}
    )
    assert wrong.status_code == 422 and "tienen que sumar algo" in wrong.json()["detail"]


def test_las_rutas_rechazan_numeros_sueltos_y_tablas_desmesuradas(api: Any) -> None:
    client, h = api
    plan = plan_of(3).model_dump(mode="json", exclude_none=True)
    head: list[Any] = ["Tipo", "Concepto", "enero de 2027", "febrero de 2027", "marzo de 2027"]
    floaty = client.post(
        f"{ROOT}/importar",
        headers=h,
        json={"plan": plan, "filas": [head, ["Ventas", "S", 1.5, "2", "3"]]},
    )
    assert floaty.status_code == 422  # una celda es texto, nunca un número decimal
    too_many = client.post(
        f"{ROOT}/importar", headers=h, json={"plan": plan, "filas": [head] * 101}
    )
    assert too_many.status_code == 422
    long_cell = client.post(
        f"{ROOT}/importar",
        headers=h,
        json={"plan": plan, "filas": [head, ["Ventas", "x" * 41, "1", "2", "3"]]},
    )
    assert long_cell.status_code == 422
    assert (
        client.post(f"{ROOT}/repartir", headers=h, json={"total": 100.5, "meses": 3}).status_code
        == 422
    )
