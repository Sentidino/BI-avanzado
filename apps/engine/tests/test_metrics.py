"""Cada métrica frente a su resultado calculado a mano sobre tests/support/ledger.py."""

from datetime import date, timedelta
from decimal import Decimal
from pathlib import Path
from typing import Any

import pytest
import yaml
from fastapi.testclient import TestClient
from sqlalchemy import Engine, text
from sqlalchemy.orm import Session

from engine.metrics.catalog import catalog_dir, get_catalog, load_catalog
from engine.metrics.evaluator import Evaluator, Scope
from engine.metrics.periods import Period
from tests.support.ledger import A, B

D = Decimal
JAN = {"desde": "2026-01-01", "hasta": "2026-01-31"}
FEB = {"desde": "2026-02-01", "hasta": "2026-02-28"}
MAR = {"desde": "2026-03-01", "hasta": "2026-03-31"}
Q1 = {"desde": "2026-01-01", "hasta": "2026-03-31"}
C1 = {"empresa": [1]}


@pytest.fixture
def api(
    client: TestClient, ledger_db: tuple[Engine, str], auth_headers: dict[str, str]
) -> TestClient:
    client.headers.update({**auth_headers, "X-Tenant-Id": ledger_db[1]})
    return client


def ask(
    api: TestClient, metrics: list[str], period: dict[str, str], **extra: Any
) -> dict[str, Any]:
    response = api.post("/query", json={"metricas": metrics, "periodo": period, **extra})
    assert response.status_code == 200, response.text
    return response.json()


def one(api: TestClient, metric: str, period: dict[str, str], **extra: Any) -> Decimal | None:
    """Valor de una métrica sin desglose."""
    rows = ask(api, [metric], period, **extra)["filas"]
    assert len(rows) == 1, rows
    value = rows[0]["valores"][metric]
    assert value is None or isinstance(value, str), "los importes viajan como texto"
    return None if value is None else D(value)


# --- Resultados ----------------------------------------------------------------------------


@pytest.mark.parametrize(
    ("metric", "expected"),
    [
        ("ingresos", "1400"),  # 1000 + 500 - 100 del abono
        ("otros_ingresos", "0"),
        ("coste_ventas", "320"),  # 400 de compras - 80 de variación de existencias
        ("margen_bruto", "1080"),
        ("gastos_personal", "350"),
        ("otros_gastos_explotacion", "150"),
        ("ebitda", "580"),  # 1400 - 320 - 350 - 150
        ("amortizaciones", "50"),
        ("resultado_explotacion", "530"),
        ("resultado_financiero", "-20"),
        ("otros_resultados", "0"),
        ("resultado_antes_impuestos", "510"),
        ("impuesto_beneficios", "0"),
        ("resultado_neto", "510"),
    ],
)
def test_cuenta_de_resultados_de_enero(api: TestClient, metric: str, expected: str) -> None:
    assert one(api, metric, JAN, filtros=C1) == D(expected)


@pytest.mark.parametrize(
    ("metric", "expected"),
    [
        ("ingresos", "3400"),
        ("otros_ingresos", "30"),
        ("coste_ventas", "320"),
        ("margen_bruto", "3080"),
        ("ebitda", "2610"),
        ("resultado_explotacion", "2550"),
        ("resultado_antes_impuestos", "2530"),
        ("impuesto_beneficios", "25"),
        ("resultado_neto", "2505"),
    ],
)
def test_cuenta_de_resultados_del_trimestre(api: TestClient, metric: str, expected: str) -> None:
    assert one(api, metric, Q1, filtros=C1) == D(expected)


def test_los_porcentajes_se_calculan_sobre_totales(api: TestClient) -> None:
    # Enero: 1080 / 1400. Trimestre: 3080 / 3400, que no es la media de los meses.
    assert one(api, "margen_bruto_pct", JAN, filtros=C1) == (D(1080) / D(1400) * 100).quantize(
        D("1e-10")
    )
    quarter = one(api, "margen_bruto_pct", Q1, filtros=C1)
    assert quarter == (D(3080) / D(3400) * 100).quantize(D("1e-10"))
    monthly_average = (D(1080) / D(1400) * 100 + D(100) + D(0)) / 3
    assert abs(quarter - monthly_average) > 1
    assert one(api, "ebitda_pct", JAN, filtros=C1) == (D(580) / D(1400) * 100).quantize(D("1e-10"))


def test_sin_filtro_suma_todas_las_empresas(api: TestClient) -> None:
    assert one(api, "ingresos", JAN) == D("1500")
    assert one(api, "ingresos", JAN, filtros={"empresa": [2]}) == D("100")


def test_los_borradores_no_cuentan(api: TestClient) -> None:
    assert one(api, "ingresos", MAR, filtros=C1) == D("0")
    assert one(api, "facturacion", MAR, filtros=C1) == D("0")


# --- Tesorería y circulante ------------------------------------------------------------------


@pytest.mark.parametrize(
    ("metric", "period", "expected"),
    [
        ("tesoreria", JAN, "10840"),  # 11210 de 2025 - 350 de nóminas - 20 de intereses
        ("tesoreria", FEB, "11475"),  # + 1089 - 484 + 30
        ("tesoreria", MAR, "12875"),  # - 600 del equipo + 2000 del préstamo
        ("clientes", JAN, "1694"),  # 1210 + 605 - 121
        ("clientes", FEB, "3025"),
        ("proveedores", JAN, "1028.5"),
        ("proveedores", FEB, "544.5"),
        ("existencias", JAN, "80"),
        # 80 + 1694 + 178,50 + 10840 - 1028,50 - 504
        ("fondo_maniobra", JAN, "11260"),
        # 80 + 3025 + 178,50 + 11475 - 544,50 - 949
        ("fondo_maniobra", FEB, "13265"),
        # Clientes +1694, existencias +80, IVA soportado +115,50, proveedores -665,50, IVA repercutido -294.
        ("variacion_circulante", JAN, "930"),
        ("flujo_caja_operativo", JAN, "-350"),  # 580 - 930
        ("flujo_caja_operativo", FEB, "635"),  # 2030 - 25 - 1370
        ("inversiones", JAN, "0"),  # la amortización no es una inversión
        ("inversiones", MAR, "600"),  # el equipo: +590 de inmovilizado neto + 10 amortizados
        ("flujo_caja_libre", JAN, "-350"),
        ("flujo_caja_libre", MAR, "-600"),
        ("flujo_caja_libre", Q1, "-315"),
        ("financiacion_neta", MAR, "2000"),
        ("financiacion_neta", FEB, "0"),  # el impuesto pendiente no es financiación
        ("variacion_tesoreria", JAN, "-370"),
        ("variacion_tesoreria", Q1, "1665"),
        # La variación de caja queda explicada del todo en cada periodo.
        ("caja_sin_clasificar", JAN, "0"),
        ("caja_sin_clasificar", FEB, "0"),
        ("caja_sin_clasificar", MAR, "0"),
        ("caja_sin_clasificar", Q1, "0"),
        ("rotacion_inventario", JAN, "4"),  # 320 / 80
    ],
)
def test_balance_y_tesoreria(
    api: TestClient, metric: str, period: dict[str, str], expected: str
) -> None:
    assert one(api, metric, period, filtros=C1) == D(expected)


def test_periodos_medios_de_cobro_y_pago(api: TestClient) -> None:
    # 1694 / 1400 x 31 días.
    assert one(api, "periodo_medio_cobro", JAN, filtros=C1) == D("37.51")
    # 1028,50 / (320 + 150) x 31 días.
    expected = (D("1028.5") / D(470) * 31).quantize(D("1e-10"))
    assert one(api, "periodo_medio_pago", JAN, filtros=C1) == expected
    # En el trimestre cuentan sus 90 días.
    assert one(api, "periodo_medio_cobro", Q1, filtros=C1) == (D(3025) / D(3400) * 90).quantize(
        D("1e-10")
    )


def test_pendiente_de_cobro_y_pago_coincide_con_la_contabilidad(api: TestClient) -> None:
    assert one(api, "pendiente_cobro", JAN, filtros=C1) == D("3025")  # 605 + 2420
    assert one(api, "pendiente_pago", JAN, filtros=C1) == D("544.5")  # 363 + 181,50
    assert one(api, "pendiente_cobro", JAN) == D("3146")


def test_antiguedad_de_saldos(api: TestClient) -> None:
    rows = ask(api, ["pendiente_cobro"], JAN, dimensiones=["antiguedad"])["filas"]
    by_bucket = {
        r["dimensiones"]["antiguedad"]["nombre"]: D(r["valores"]["pendiente_cobro"]) for r in rows
    }
    assert by_bucket == {"No vencido": D("2420"), "0-30 días": D("605"), "Más de 90 días": D("121")}
    payable = ask(api, ["pendiente_pago"], JAN, dimensiones=["antiguedad"])["filas"]
    assert {r["dimensiones"]["antiguedad"]["id"]: r["valores"]["pendiente_pago"] for r in payable} == {
        "0_no_vencido": "181.5", "2_31_60": "363",
    }  # fmt: skip


def test_cobros_y_pagos_previstos_por_vencimiento(api: TestClient) -> None:
    today = date.today()
    window = {"desde": today.isoformat(), "hasta": (today + timedelta(days=30)).isoformat()}
    assert one(api, "cobros_previstos", window, filtros=C1) == D("2420")
    assert one(api, "pagos_previstos", window, filtros=C1) == D("181.5")
    past = {
        "desde": (today - timedelta(days=60)).isoformat(),
        "hasta": (today - timedelta(days=1)).isoformat(),
    }
    assert one(api, "cobros_previstos", past, filtros=C1) == D("605")


# --- Ventas, compras y comercial ---------------------------------------------------------------


@pytest.mark.parametrize(
    ("metric", "period", "expected"),
    [
        ("facturacion", JAN, "1400"),  # incluye la factura en dólares por su valor en euros
        ("num_facturas", JAN, "2"),  # el abono no cuenta como factura
        ("ticket_medio", JAN, "700"),
        ("clientes_activos", JAN, "2"),
        ("clientes_activos", Q1, "2"),  # A compra en enero y febrero: cuenta una vez
        ("facturacion", Q1, "3400"),
        ("pedidos", JAN, "1"),  # el presupuesto sin confirmar no cuenta
        ("importe_pedidos", JAN, "1500"),
        ("pedidos", Q1, "2"),
        ("importe_pedidos", Q1, "1700"),  # 1500 + 250 USD a 1,25 = 200
        ("margen_pedidos", JAN, "500"),
        ("compras", JAN, "550"),  # 400 + 150
        ("valor_inventario", JAN, "350"),
        ("cartera_oportunidades", JAN, "10000"),  # solo la abierta; el contacto no es oportunidad
        ("cartera_ponderada", JAN, "4000"),
        ("oportunidades_ganadas", JAN, "1"),
        ("oportunidades_perdidas", JAN, "1"),
        ("tasa_conversion", JAN, "50"),
        ("tasa_conversion", FEB, "0"),  # ninguna ganada, una perdida
    ],
)
def test_ventas_compras_y_comercial(
    api: TestClient, metric: str, period: dict[str, str], expected: str
) -> None:
    assert one(api, metric, period, filtros=C1) == D(expected)


def test_margen_por_producto_y_categoria(api: TestClient) -> None:
    result = ask(
        api,
        ["importe_pedidos", "margen_pedidos", "margen_pedidos_pct"],
        JAN,
        dimensiones=["categoria"],
    )
    rows = {r["dimensiones"]["categoria"]["nombre"]: r["valores"] for r in result["filas"]}
    assert rows == {
        "Tornillería": {
            "importe_pedidos": "1000",
            "margen_pedidos": "400",
            "margen_pedidos_pct": "40",
        },
        "Servicios": {
            "importe_pedidos": "500",
            "margen_pedidos": "100",
            "margen_pedidos_pct": "20",
        },
    }
    by_product = ask(api, ["margen_pedidos"], Q1, dimensiones=["producto"])["filas"]
    assert {r["dimensiones"]["producto"]["nombre"]: r["valores"]["margen_pedidos"] for r in by_product} == {
        "Tornillo X": "450", "Montaje Y": "100",
    }  # fmt: skip


def test_pedidos_de_compra_por_producto_y_categoria(api: TestClient) -> None:
    """Lo que más se compra: pedidos de compra confirmados; el borrador no cuenta."""
    assert one(api, "importe_pedidos_compra", JAN, filtros=C1) == D("400")
    by_product = ask(api, ["importe_pedidos_compra"], JAN, dimensiones=["producto"])["filas"]
    assert {
        r["dimensiones"]["producto"]["nombre"]: r["valores"]["importe_pedidos_compra"]
        for r in by_product
    } == {"Tornillo X": "300", "Montaje Y": "100"}
    by_category = ask(api, ["importe_pedidos_compra"], JAN, dimensiones=["categoria"])["filas"]
    assert {
        r["dimensiones"]["categoria"]["nombre"]: r["valores"]["importe_pedidos_compra"]
        for r in by_category
    } == {"Tornillería": "300", "Servicios": "100"}
    assert one(api, "importe_pedidos_compra", FEB, filtros=C1) == D("0")


def test_concentracion_en_los_mayores_clientes(
    api: TestClient, ledger_db: tuple[Engine, str], tmp_path: Path
) -> None:
    # Con dos clientes, los 10 mayores son todos.
    assert one(api, "concentracion_clientes", Q1, filtros=C1) == D("100")
    # Con N = 1: A factura 2900 de 3400.
    metrics = yaml.safe_load((catalog_dir() / "metricas.yaml").read_text(encoding="utf-8"))
    for metric in metrics["metricas"]:
        if metric["id"] == "concentracion_clientes":
            metric["calculo"]["n"] = 1
    (tmp_path / "metricas.yaml").write_text(yaml.safe_dump(metrics), encoding="utf-8")
    (tmp_path / "lineas.yaml").write_text(
        (catalog_dir() / "lineas.yaml").read_text(encoding="utf-8"), encoding="utf-8"
    )
    engine, tenant = ledger_db
    with Session(engine) as db:
        import uuid

        evaluator = Evaluator(db, uuid.UUID(tenant), load_catalog(tmp_path))
        scope = Scope(Period(date(2026, 1, 1), date(2026, 3, 31)), filters=(("empresa", (1,)),))
        value = evaluator.evaluate("concentracion_clientes", scope)[(None, ())]
    assert value == D(2900) / D(3400) * 100


# --- Casos límite ------------------------------------------------------------------------------


def test_periodo_sin_datos(api: TestClient) -> None:
    empty = {"desde": "2024-01-01", "hasta": "2024-12-31"}
    assert one(api, "ingresos", empty) == D("0")
    assert one(api, "ebitda", empty) == D("0")
    assert one(api, "tesoreria", empty) == D("0")
    assert one(api, "num_facturas", empty) == D("0")


def test_division_por_cero_no_da_resultado(api: TestClient) -> None:
    empty = {"desde": "2024-01-01", "hasta": "2024-12-31"}
    for metric in (
        "margen_bruto_pct",
        "ebitda_pct",
        "periodo_medio_cobro",
        "ticket_medio",
        "tasa_conversion",
        "rotacion_inventario",
        "concentracion_clientes",
    ):
        assert one(api, metric, empty) is None, metric
    # Marzo: no se cerró ninguna oportunidad.
    assert one(api, "tasa_conversion", MAR, filtros=C1) is None


def test_periodo_que_no_son_meses_completos(api: TestClient) -> None:
    # Del 16 al 25 de enero: la venta de 500 y el abono de 100.
    partial = {"desde": "2026-01-16", "hasta": "2026-01-25"}
    result = ask(api, ["ingresos", "clientes"], partial, filtros=C1)
    assert result["filas"][0]["valores"] == {"ingresos": "400", "clientes": "1694"}
    assert "fact_asientos" in " ".join(result["metadatos"]["consultas"])


def test_meses_completos_usan_el_agregado_mensual(api: TestClient) -> None:
    queries = ask(api, ["ingresos"], JAN)["metadatos"]["consultas"]
    assert len(queries) == 1 and "agg_asientos_mes" in queries[0]


def test_ejercicio_fiscal_no_natural(api: TestClient, ledger_db: tuple[Engine, str]) -> None:
    engine, tenant = ledger_db
    result = ask(api, ["ingresos"], FEB, filtros=C1, comparacion="acumulado_ejercicio")
    assert result["filas"][0]["comparacion"]["ingresos"] == "3400"  # enero + febrero
    assert result["metadatos"]["periodo_comparacion"] == {
        "desde": "2026-01-01",
        "hasta": "2026-02-28",
    }
    with engine.begin() as conn:
        conn.execute(
            text("UPDATE tenants SET fiscal_year_start_month = 2 WHERE id = :t"), {"t": tenant}
        )
    try:
        shifted = ask(api, ["ingresos"], FEB, filtros=C1, comparacion="acumulado_ejercicio")
        assert (
            shifted["filas"][0]["comparacion"]["ingresos"] == "2000"
        )  # el ejercicio empieza en febrero
        assert shifted["metadatos"]["periodo_comparacion"]["desde"] == "2026-02-01"
    finally:
        with engine.begin() as conn:
            conn.execute(
                text("UPDATE tenants SET fiscal_year_start_month = 1 WHERE id = :t"), {"t": tenant}
            )


# --- Comparaciones, evolución y desglose -------------------------------------------------------


def test_comparacion_con_el_ano_anterior(api: TestClient) -> None:
    row = ask(
        api, ["ingresos", "ebitda", "tesoreria"], JAN, filtros=C1, comparacion="anio_anterior"
    )["filas"][0]
    assert row["comparacion"] == {"ingresos": "1000", "ebitda": "700", "tesoreria": "0"}
    assert row["variacion"]["ingresos"] == {"absoluta": "400", "porcentaje": "40"}
    assert row["variacion"]["ebitda"]["absoluta"] == "-120"
    # Sin base de comparación no hay porcentaje, pero sí diferencia.
    assert row["variacion"]["tesoreria"] == {"absoluta": "10840", "porcentaje": None}


def test_comparacion_con_el_periodo_anterior(api: TestClient) -> None:
    result = ask(api, ["ingresos"], FEB, filtros=C1, comparacion="periodo_anterior")
    row = result["filas"][0]
    assert (row["valores"]["ingresos"], row["comparacion"]["ingresos"]) == ("2000", "1400")
    assert row["variacion"]["ingresos"]["absoluta"] == "600"
    assert D(row["variacion"]["ingresos"]["porcentaje"]) == (D(600) / D(1400) * 100).quantize(
        D("1e-10")
    )
    assert result["metadatos"]["periodo_comparacion"] == JAN


def test_variacion_sobre_una_base_negativa(api: TestClient) -> None:
    # Flujo de caja operativo de enero: -350. Si la base es negativa, mejorar es un porcentaje positivo.
    row = ask(api, ["flujo_caja_operativo"], FEB, filtros=C1, comparacion="periodo_anterior")[
        "filas"
    ][0]
    assert D(row["comparacion"]["flujo_caja_operativo"]) == D("-350")
    assert D(row["variacion"]["flujo_caja_operativo"]["porcentaje"]) > 0


def test_evolucion_mensual(api: TestClient) -> None:
    result = ask(
        api, ["ingresos", "tesoreria", "margen_bruto_pct"], Q1, filtros=C1, granularidad="mes"
    )
    rows = result["filas"]
    assert [r["periodo"] for r in rows] == ["2026-01-01", "2026-02-01", "2026-03-01"]
    assert [r["valores"]["ingresos"] for r in rows] == ["1400", "2000", "0"]
    assert [r["valores"]["tesoreria"] for r in rows] == ["10840", "11475", "12875"]
    assert rows[1]["valores"]["margen_bruto_pct"] == "100"
    assert rows[2]["valores"]["margen_bruto_pct"] is None


def test_evolucion_con_comparacion(api: TestClient) -> None:
    rows = ask(api, ["ingresos"], Q1, filtros=C1, granularidad="mes", comparacion="anio_anterior")[
        "filas"
    ]
    assert [r["comparacion"]["ingresos"] for r in rows] == ["1000", "0", "0"]
    assert [r["periodo"] for r in rows] == ["2026-01-01", "2026-02-01", "2026-03-01"]
    quarterly = ask(api, ["ingresos"], Q1, filtros=C1, granularidad="trimestre")["filas"]
    assert [(r["periodo"], r["valores"]["ingresos"]) for r in quarterly] == [("2026-01-01", "3400")]


def test_desglose_por_cuenta_y_por_linea(api: TestClient) -> None:
    by_account = ask(api, ["ingresos"], Q1, filtros=C1, dimensiones=["cuenta"])["filas"]
    assert {r["dimensiones"]["cuenta"]["nombre"]: r["valores"]["ingresos"] for r in by_account} == {
        "700000 Ventas de mercaderías": "2900", "705000 Prestaciones de servicios": "500",
    }  # fmt: skip
    by_line = ask(api, ["fondo_maniobra"], JAN, filtros=C1, dimensiones=["linea"])["filas"]
    lines = {
        r["dimensiones"]["linea"]["nombre"]: D(r["valores"]["fondo_maniobra"]) for r in by_line
    }
    assert lines["Caja y bancos"] == D("10840")
    assert lines["Proveedores y acreedores"] == D("-1028.5")
    assert sum(lines.values()) == D("11260")


def test_desglose_por_contacto_y_orden(api: TestClient) -> None:
    result = ask(
        api,
        ["clientes"],
        FEB,
        filtros=C1,
        dimensiones=["contacto"],
        orden={"por": "clientes", "sentido": "desc"},
    )
    rows = [
        (r["dimensiones"]["contacto"]["nombre"], r["valores"]["clientes"]) for r in result["filas"]
    ]
    assert rows == [("Cliente A", "2420"), ("Cliente B", "605")]
    top = ask(
        api, ["facturacion"], Q1, dimensiones=["cliente"], orden={"por": "facturacion"}, limite=1
    )
    assert [r["dimensiones"]["cliente"]["id"] for r in top["filas"]] == [A]
    assert top["metadatos"]["truncado"] is True
    filtered = ask(api, ["facturacion"], Q1, filtros={"cliente": [B]})
    assert filtered["filas"][0]["valores"]["facturacion"] == "500"


# --- Contrato del endpoint ---------------------------------------------------------------------


def test_metadatos_de_la_respuesta(api: TestClient) -> None:
    meta = ask(api, ["ebitda"], JAN, filtros=C1, dimensiones=["empresa"])["metadatos"]
    assert meta["metricas"]["ebitda"]["unidad"] == "moneda"
    assert meta["metricas"]["ebitda"]["sentido"] == "sube_bueno"
    assert "ingresos" in meta["metricas"]["ebitda"]["formula"]
    assert meta["periodo"] == JAN
    assert meta["dimensiones"] == {"empresa": "Empresa"}
    assert meta["fiable"] is True and meta["ultima_sincronizacion"] is None
    assert len(meta["consultas"]) == 5, "una consulta por cada línea del EBITDA"
    for sql in meta["consultas"]:
        assert sql.startswith("SELECT") and ":tenant" in sql
        assert "2026" not in sql, "los valores viajan como parámetros, no dentro del SQL"


@pytest.mark.parametrize(
    ("payload", "message"),
    [
        ({"metricas": ["inventada"]}, "no existe"),
        ({"metricas": ["tesoreria"], "dimensiones": ["cliente"]}, "desglosar"),
        ({"metricas": ["ingresos"], "filtros": {"producto": [1]}}, "desglosar"),
        ({"metricas": ["pendiente_cobro"], "granularidad": "mes"}, "foto"),
        ({"metricas": ["ingresos"], "comparacion": "presupuesto"}, "presupuesto"),
        ({"metricas": ["ingresos"], "dimensiones": ["cuenta; DROP TABLE users"]}, "no existe"),
        ({"metricas": ["ingresos"], "orden": {"por": "ebitda"}}, "ordenar"),
        (
            {"metricas": ["ingresos"], "granularidad": "mes", "comparacion": "acumulado_ejercicio"},
            "desglose temporal",
        ),
    ],
)
def test_peticiones_que_el_catalogo_no_admite(
    api: TestClient, payload: dict[str, Any], message: str
) -> None:
    response = api.post("/query", json={"periodo": JAN, **payload})
    assert response.status_code == 422
    assert message in response.json()["detail"]


@pytest.mark.parametrize(
    "payload",
    [
        {"metricas": [], "periodo": JAN},
        {"metricas": ["ingresos"]},
        {"metricas": ["ingresos"], "periodo": JAN, "sql": "SELECT 1"},
        {"metricas": ["ingresos"], "periodo": JAN, "granularidad": "semana"},
        {"metricas": ["ingresos", "ingresos"], "periodo": JAN},
        {"metricas": ["ingresos"], "periodo": JAN, "filtros": {"empresa": []}},
        {"metricas": ["ingresos"], "periodo": {"desde": "2026-02-01", "hasta": "2026-01-01"}},
    ],
)
def test_peticiones_mal_formadas(api: TestClient, payload: dict[str, Any]) -> None:
    assert api.post("/query", json=payload).status_code == 422


def test_un_valor_malicioso_en_un_filtro_es_solo_un_valor(
    api: TestClient, ledger_db: tuple[Engine, str]
) -> None:
    result = ask(
        api,
        ["ingresos"],
        JAN,
        filtros={"linea": ["x' OR '1'='1", "ingresos'; DROP TABLE users; --"]},
    )
    assert result["filas"][0]["valores"]["ingresos"] == "0"
    with ledger_db[0].connect() as conn:
        assert conn.execute(text("SELECT to_regclass('users')")).scalar_one() == "users"


def test_la_consulta_exige_secreto_y_tenant(
    client: TestClient, auth_headers: dict[str, str], ledger_db: tuple[Engine, str]
) -> None:
    body = {"metricas": ["ingresos"], "periodo": JAN}
    client.headers.pop("X-Tenant-Id", None)
    client.headers.pop("X-Engine-Secret", None)
    assert client.post("/query", json=body).status_code == 401
    assert client.post("/query", json=body, headers=auth_headers).status_code == 400
    other = {**auth_headers, "X-Tenant-Id": "00000000-0000-0000-0000-000000000001"}
    assert (
        client.post("/query", json=body, headers=other).json()["filas"][0]["valores"]["ingresos"]
        == "0"
    )


def test_todas_las_metricas_del_catalogo_se_pueden_calcular(api: TestClient) -> None:
    catalog = api.get("/catalog").json()
    assert len(catalog["metricas"]) == len(get_catalog().metricas)
    for metric in catalog["metricas"]:
        assert metric["dimensiones"] or metric["id"] == "concentracion_clientes", metric["id"]
        assert set(metric["dimensiones"]) <= set(metric["filtros"]), metric["id"]
        assert metric["origen"], metric["id"]
        result = ask(api, [metric["id"]], Q1)
        assert len(result["filas"]) == 1, metric["id"]
        if metric["granularidad"]:
            assert len(ask(api, [metric["id"]], Q1, granularidad="mes")["filas"]) == 3, metric["id"]
        for dimension in metric["dimensiones"]:
            ask(api, [metric["id"]], Q1, dimensiones=[dimension])


# --- Plan de cuentas -----------------------------------------------------------------------


def test_reasignar_una_cuenta_cambia_las_metricas(api: TestClient) -> None:
    mapping = api.get("/mapping").json()
    assert mapping["sin_asignar"] == 0
    services = next(a for a in mapping["cuentas"] if a["codigo"] == "705000")
    assert (services["linea"], services["origen"], services["apuntes"]) == (
        "ingresos",
        "defecto",
        1,
    )
    try:
        changed = api.put("/mapping/705000", json={"linea": "otros_ingresos"}).json()
        account = next(a for a in changed["cuentas"] if a["codigo"] == "705000")
        assert (account["linea"], account["origen"], account["linea_por_defecto"]) == (
            "otros_ingresos",
            "manual",
            "ingresos",
        )
        assert one(api, "ingresos", JAN, filtros=C1) == D("900")
        assert one(api, "otros_ingresos", JAN, filtros=C1) == D("500")
        assert one(api, "ebitda", JAN, filtros=C1) == D("580"), "el EBITDA no cambia"
        # Una cuenta sin línea sale de todos los informes y se avisa.
        assert api.put("/mapping/705000", json={"linea": None}).json()["sin_asignar"] == 1
        assert one(api, "ebitda", JAN, filtros=C1) == D("80")
    finally:
        reset = api.delete("/mapping/705000").json()
    assert next(a for a in reset["cuentas"] if a["codigo"] == "705000")["origen"] == "defecto"
    assert one(api, "ingresos", JAN, filtros=C1) == D("1400")


def test_validaciones_del_plan_de_cuentas(api: TestClient) -> None:
    assert api.put("/mapping/705000", json={"linea": "inventada"}).status_code == 422
    assert api.put("/mapping/999999", json={"linea": "ingresos"}).status_code == 404


def test_los_plazos_medios_no_cuentan_dias_futuros(api: TestClient) -> None:
    """«Este año» llega hasta diciembre, pero solo han pasado los días hasta hoy."""
    # El motor acepta periodos hasta diez años por delante.
    later = date.today().year + 5
    future = {"desde": "2026-01-01", "hasta": f"{later}-12-31"}
    elapsed = (date.today() - date(2026, 1, 1)).days + 1
    expected = (D(3025) / D(3400) * elapsed).quantize(D("1e-10"))
    assert one(api, "periodo_medio_cobro", future, filtros=C1) == expected
    # Un periodo que aún no ha empezado no tiene plazo que medir.
    assert (
        one(
            api,
            "periodo_medio_cobro",
            {"desde": f"{later}-01-01", "hasta": f"{later}-12-31"},
            filtros=C1,
        )
        is None
    )
