"""Piezas del motor de métricas que no necesitan base de datos."""

from datetime import date
from decimal import Decimal
from pathlib import Path

import pytest
import yaml

from engine.metrics import formula
from engine.metrics.catalog import FactCalc, catalog_dir, get_catalog, load_catalog
from engine.metrics.mapping import default_line
from engine.metrics.periods import (
    Period,
    PeriodError,
    add_months,
    buckets,
    comparison_period,
    comparison_shift_months,
    fiscal_year_start,
)

D = Decimal


# --- Fórmulas ----------------------------------------------------------------------------


def _eval(expression: str, **values: Decimal | None) -> Decimal | None:
    return formula.evaluate(expression, lambda name: values[name])


def test_formula_aritmetica_con_decimales_exactos() -> None:
    assert _eval("a - b", a=D("100.10"), b=D("0.20")) == D("99.90")
    assert _eval("a / b * 100", a=D("1080"), b=D("1400")) == D("1080") / D("1400") * 100
    assert _eval("a - (b + c) * 2", a=D("10"), b=D("1"), c=D("2")) == D("4")
    assert _eval("-a + 5", a=D("2")) == D("3")
    assert _eval("0.1 + 0.2") == D("0.3"), "las constantes tampoco pasan por float"


def test_formula_division_entre_cero_no_da_resultado() -> None:
    assert _eval("a / b", a=D("5"), b=D("0")) is None
    assert _eval("a / (b - b)", a=D("5"), b=D("3")) is None


def test_formula_sin_valor_se_propaga() -> None:
    assert _eval("a + b", a=D("5"), b=None) is None


@pytest.mark.parametrize(
    "expression",
    [
        "__import__('os').system('ls')",
        "a ** 2",
        "a if b else c",
        "a.b",
        "a[0]",
        "f(a)",
        "'texto'",
        "a; b",
        "lambda: 1",
        "a // b",
        "a % b",
        "True",
        "",
    ],
)
def test_formula_rechaza_todo_lo_que_no_sea_aritmetica(expression: str) -> None:
    with pytest.raises(formula.FormulaError):
        formula.parse(expression)


def test_formula_nombres() -> None:
    assert sorted(formula.names("a / (a + b) * 100")) == ["a", "b"]


# --- Periodos ----------------------------------------------------------------------------


def test_sumar_meses_respeta_el_fin_de_mes() -> None:
    assert add_months(date(2026, 1, 31), 1) == date(2026, 2, 28)
    assert add_months(date(2024, 2, 29), -12) == date(2023, 2, 28)
    assert add_months(date(2026, 11, 15), 3) == date(2027, 2, 15)


def test_periodo_alineado_y_dias() -> None:
    january = Period(date(2026, 1, 1), date(2026, 1, 31))
    assert january.month_aligned and january.days == 31 and january.months == 1
    assert not Period(date(2026, 1, 2), date(2026, 1, 31)).month_aligned
    with pytest.raises(PeriodError):
        Period(date(2026, 2, 1), date(2026, 1, 1))


def test_tramos_recortados_a_los_limites() -> None:
    period = Period(date(2026, 1, 15), date(2026, 3, 10))
    assert [(b.start, b.end) for b in buckets(period, "mes")] == [
        (date(2026, 1, 15), date(2026, 1, 31)),
        (date(2026, 2, 1), date(2026, 2, 28)),
        (date(2026, 3, 1), date(2026, 3, 10)),
    ]
    year = Period(date(2026, 1, 1), date(2026, 12, 31))
    assert len(buckets(year, "trimestre")) == 4
    assert len(buckets(year, "anio")) == 1


def test_periodos_de_comparacion() -> None:
    february = Period(date(2026, 2, 1), date(2026, 2, 28))
    assert comparison_period(february, "anio_anterior", 1) == Period(
        date(2025, 2, 1), date(2025, 2, 28)
    )
    # El periodo anterior a febrero es enero entero, no los 28 días previos.
    assert comparison_period(february, "periodo_anterior", 1) == Period(
        date(2026, 1, 1), date(2026, 1, 31)
    )
    leap = Period(date(2024, 2, 1), date(2024, 2, 29))
    assert comparison_period(leap, "anio_anterior", 1).end == date(2023, 2, 28)
    partial = Period(date(2026, 1, 10), date(2026, 1, 19))
    assert comparison_period(partial, "periodo_anterior", 1) == Period(
        date(2025, 12, 31), date(2026, 1, 9)
    )
    quarter = Period(date(2026, 1, 1), date(2026, 3, 31))
    assert comparison_period(quarter, "periodo_anterior", 1) == Period(
        date(2025, 10, 1), date(2025, 12, 31)
    )
    assert comparison_shift_months(quarter, "periodo_anterior") == 3
    assert comparison_shift_months(quarter, "anio_anterior") == 12


def test_ejercicio_fiscal_no_natural() -> None:
    assert fiscal_year_start(date(2026, 2, 28), 1) == date(2026, 1, 1)
    assert fiscal_year_start(date(2026, 2, 28), 7) == date(2025, 7, 1)
    assert fiscal_year_start(date(2026, 9, 1), 7) == date(2026, 7, 1)
    february = Period(date(2026, 2, 1), date(2026, 2, 28))
    assert comparison_period(february, "acumulado_ejercicio", 7).start == date(2025, 7, 1)


def test_el_presupuesto_aun_no_esta_disponible() -> None:
    with pytest.raises(PeriodError, match="presupuesto"):
        comparison_period(Period(date(2026, 1, 1), date(2026, 1, 31)), "presupuesto", 1)


# --- Catálogo ----------------------------------------------------------------------------


def test_el_catalogo_real_es_valido_y_completo() -> None:
    catalog = get_catalog()
    required = {
        "ingresos", "margen_bruto", "margen_bruto_pct", "ebitda", "ebitda_pct",
        "resultado_explotacion", "resultado_neto", "tesoreria", "flujo_caja_operativo",
        "cobros_previstos", "pagos_previstos", "periodo_medio_cobro", "periodo_medio_pago",
        "pendiente_cobro", "pendiente_pago", "fondo_maniobra", "facturacion", "pedidos",
        "ticket_medio", "clientes_activos", "concentracion_clientes", "margen_pedidos",
        "compras", "valor_inventario", "rotacion_inventario", "cartera_oportunidades",
        "tasa_conversion",
    }  # fmt: skip
    assert required <= set(catalog.metricas)
    for metric in catalog.metricas.values():
        assert len(metric.descripcion) > 30, f"{metric.id}: la descripción debe explicar la métrica"
        assert catalog.formula_text(metric.id)


def test_ninguna_formula_lleva_numeros_de_cuenta() -> None:
    text = (catalog_dir() / "metricas.yaml").read_text(encoding="utf-8")
    body = "\n".join(line for line in text.splitlines() if not line.lstrip().startswith("#"))
    import re

    assert not re.search(r"\b[1-7]\d{3,}\b", body), (
        "las cuentas van en lineas.yaml, no en las métricas"
    )


def _write(tmp_path: Path, metrics: list[dict[str, object]]) -> Path:
    lines = yaml.safe_load((catalog_dir() / "lineas.yaml").read_text(encoding="utf-8"))
    (tmp_path / "lineas.yaml").write_text(yaml.safe_dump(lines), encoding="utf-8")
    (tmp_path / "metricas.yaml").write_text(yaml.safe_dump({"metricas": metrics}), encoding="utf-8")
    return tmp_path


def _metric(metric_id: str, calc: dict[str, object]) -> dict[str, object]:
    return {
        "id": metric_id,
        "nombre": metric_id,
        "descripcion": "x",
        "categoria": "resultados",
        "unidad": "moneda",
        "sentido": "neutro",
        "calculo": calc,
    }


@pytest.mark.parametrize(
    ("metrics", "message"),
    [
        (
            [
                _metric("a", {"tipo": "formula", "expresion": "b + 1"}),
                _metric("b", {"tipo": "formula", "expresion": "a"}),
            ],
            "circular",
        ),
        ([_metric("a", {"tipo": "formula", "expresion": "inexistente * 2"})], "no existe"),
        (
            [_metric("a", {"tipo": "lineas", "naturaleza": "flujo", "lineas": {"inventada": 1}})],
            "no existe",
        ),
        (
            [
                _metric("a", {"tipo": "formula", "expresion": "1"}),
                _metric("a", {"tipo": "formula", "expresion": "2"}),
            ],
            "duplicadas",
        ),
        ([_metric("a", {"tipo": "hecho", "fuente": "facturas", "agregacion": "suma"})], "campo"),
        (
            [_metric("a", {"tipo": "lineas", "naturaleza": "flujo", "lineas": {"ingresos": 2}})],
            "lineas",
        ),
        ([_metric("A-mala", {"tipo": "formula", "expresion": "1"})], "id"),
    ],
)
def test_un_catalogo_incoherente_no_carga(
    tmp_path: Path, metrics: list[dict[str, object]], message: str
) -> None:
    with pytest.raises((ValueError, KeyError), match=message):
        load_catalog(_write(tmp_path, metrics))


def test_campos_y_fuentes_del_catalogo_existen() -> None:
    from engine.metrics.sources import SOURCES

    for metric in get_catalog().metricas.values():
        calc = metric.calculo
        if isinstance(calc, FactCalc):
            source = SOURCES[calc.fuente]
            if calc.campo:
                assert calc.campo in source.measures, metric.id
            if calc.fecha:
                assert calc.fecha in source.dates, metric.id
            for condition in calc.filtros:
                assert condition.campo in source.filters, metric.id


# --- Plan de cuentas -----------------------------------------------------------------------


@pytest.mark.parametrize(
    ("code", "line"),
    [
        ("700000", "ingresos"),
        ("705000", "ingresos"),
        ("708000", "ingresos"),
        ("759000", "otros_ingresos"),
        ("740000", "otros_ingresos"),
        ("600000", "coste_ventas"),
        ("610000", "coste_ventas"),
        ("710000", "coste_ventas"),
        ("640000", "personal"),
        ("642000", "personal"),
        ("621000", "otros_gastos_explotacion"),
        ("631000", "otros_gastos_explotacion"),
        ("630000", "impuestos"),
        ("633000", "impuestos"),
        ("681000", "amortizaciones"),
        ("694000", "amortizaciones"),
        ("794000", "amortizaciones"),
        ("662000", "financieros"),
        ("769000", "financieros"),
        ("678000", "otros_resultados"),
        ("778000", "otros_resultados"),
        ("430000", "clientes"),
        ("490000", "clientes"),
        ("400000", "proveedores"),
        ("410000", "proveedores"),
        ("572000", "tesoreria"),
        ("570000", "tesoreria"),
        ("472000", "otros_activo_corriente"),
        ("477000", "pasivo_corriente"),
        ("475100", "pasivo_corriente"),
        ("470000", "otros_activo_corriente"),
        ("465000", "pasivo_corriente"),
        ("460000", "otros_activo_corriente"),
        ("300000", "existencias"),
        ("217000", "activo_no_corriente"),
        ("281000", "activo_no_corriente"),
        ("100000", "patrimonio"),
        ("129000", "patrimonio"),
        ("170000", "pasivo_no_corriente"),
        ("520000", "deuda_corto_plazo"),
        ("475200", "pasivo_corriente"),
        ("555000", "otros_activo_corriente"),
    ],
)
def test_asignacion_por_defecto_del_pgc(code: str, line: str) -> None:
    assert default_line(code, None, get_catalog()) == line


def test_todas_las_cuentas_de_gastos_e_ingresos_tienen_linea() -> None:
    """Si una cuenta del grupo 6 o 7 quedara sin línea, el resultado no cuadraría con Odoo."""
    catalog = get_catalog()
    for group in ("6", "7"):
        for rest in range(100):
            code = f"{group}{rest:02d}000"
            assert catalog.lineas[default_line(code, None, catalog) or ""].grupo == "resultado", (
                code
            )


def test_sin_codigo_pgc_se_usa_el_tipo_de_odoo() -> None:
    catalog = get_catalog()
    assert default_line("VENTAS-01", "income", catalog) == "ingresos"
    assert default_line(None, "asset_cash", catalog) == "tesoreria"
    assert default_line("899999", "expense", catalog) == "otros_gastos_explotacion"
    assert default_line("X", "off_balance", catalog) is None
    assert default_line(None, None, catalog) is None


def test_el_build_empaqueta_un_catalogo_valido(tmp_path: Path) -> None:
    from engine.build import SOURCE, bundle_catalog

    assert bundle_catalog(SOURCE, tmp_path / "copia") == len(get_catalog().metricas)
    assert load_catalog(tmp_path / "copia").metricas.keys() == get_catalog().metricas.keys()
    with pytest.raises(FileNotFoundError):
        bundle_catalog(tmp_path / "no-existe", tmp_path / "otra")
