"""Regresiones de la revisión de seguridad de la fase 9."""

import time
from datetime import date
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import Engine, text

from engine.metrics import formula
from engine.metrics.catalog import MAX_DEPENDENCY_DEPTH, Metric, extend_catalog, get_catalog
from engine.odoo.client import OdooCredentials
from engine.odoo.urlcheck import is_public_ip
from engine.reports.detail import like_pattern
from engine.sync import reconcile

JAN = {"desde": "2026-01-01", "hasta": "2026-01-31"}
BASE = {"categoria": "resultados", "unidad": "moneda", "sentido": "sube_bueno"}


@pytest.fixture
def api(
    client: TestClient, ledger_db: tuple[Engine, str], auth_headers: dict[str, str]
) -> TestClient:
    client.headers.update({**auth_headers, "X-Tenant-Id": ledger_db[1]})
    with ledger_db[0].begin() as conn:
        conn.execute(text("DELETE FROM custom_metrics"))
    return client


def _formula(metric_id: str, expression: str) -> Metric:
    return Metric(
        id=metric_id,
        nombre=metric_id,
        descripcion="",
        **BASE,
        calculo={"tipo": "formula", "expresion": expression},
    )


# --- Métricas a medida ------------------------------------------------------------------------


def test_validar_metricas_encadenadas_no_es_exponencial() -> None:
    """Dos métricas por nivel que dependen de las dos del nivel anterior: 2^n caminos."""
    levels = MAX_DEPENDENCY_DEPTH - 1
    custom = [_formula("a0", "ingresos + 1"), _formula("b0", "ingresos + 2")]
    for k in range(1, levels):
        custom.append(_formula(f"a{k}", f"a{k - 1} + b{k - 1}"))
        custom.append(_formula(f"b{k}", f"a{k - 1} - b{k - 1}"))
    started = time.perf_counter()
    extend_catalog(get_catalog(), custom)
    assert time.perf_counter() - started < 1


def test_las_cadenas_demasiado_largas_se_rechazan() -> None:
    custom = [_formula("m0", "ingresos + 1")]
    custom += [_formula(f"m{k}", f"m{k - 1} + 1") for k in range(1, MAX_DEPENDENCY_DEPTH + 1)]
    with pytest.raises(ValueError, match="demasiados niveles"):
        extend_catalog(get_catalog(), custom)


def test_los_ciclos_se_siguen_detectando() -> None:
    with pytest.raises(ValueError, match="circular"):
        extend_catalog(get_catalog(), [_formula("x", "y + 1"), _formula("y", "x + 1")])


@pytest.mark.parametrize("expression", ["ingresos * 1e999", "ingresos * " + "9" * 290, "1e16"])
def test_constantes_desmesuradas_no_valen(expression: str) -> None:
    with pytest.raises(formula.FormulaError):
        formula.parse(expression)


def test_una_metrica_con_un_filtro_de_tipo_incorrecto_no_se_guarda(api: TestClient) -> None:
    response = api.put(
        "/metrics/custom/ventas_raras",
        json={
            **BASE,
            "nombre": "Ventas raras",
            "tipo": "filtrada",
            "metrica": "ingresos",
            "filtros": {"empresa": ["abc"]},
        },
    )
    assert response.status_code == 422
    assert "tipo incorrecto" in response.json()["detail"]


# --- Consultas --------------------------------------------------------------------------------


@pytest.mark.parametrize(
    "period",
    [
        {"desde": "0001-01-01", "hasta": "2026-01-31"},
        {"desde": "2026-01-01", "hasta": "9999-12-31"},
        {"desde": "1989-12-31", "hasta": "2026-01-31"},
    ],
)
def test_los_periodos_fuera_de_rango_se_rechazan(api: TestClient, period: dict[str, str]) -> None:
    for path, body in (
        ("/query", {"metricas": ["ingresos"], "periodo": period}),
        ("/reports/entries", {"periodo": period, "filtros": {"linea": ["ingresos"]}}),
        ("/reports/cash-flow", {"periodo": period}),
    ):
        assert api.post(path, json=body).status_code == 422, path


def test_una_serie_no_pasa_del_maximo_de_tramos(api: TestClient) -> None:
    long = {"desde": "1995-01-01", "hasta": f"{date.today().year}-12-31"}
    response = api.post(
        "/query", json={"metricas": ["ingresos"], "periodo": long, "granularidad": "mes"}
    )
    assert response.status_code == 422
    assert "demasiado largo" in response.json()["detail"]
    by_year = api.post(
        "/query", json={"metricas": ["ingresos"], "periodo": long, "granularidad": "anio"}
    )
    assert by_year.status_code == 200


def test_un_filtro_de_tipo_incorrecto_es_un_422_y_no_un_500(api: TestClient) -> None:
    body: dict[str, Any] = {"metricas": ["ingresos"], "periodo": JAN, "filtros": {"empresa": ["x"]}}
    response = api.post("/query", json=body)
    assert response.status_code == 422
    assert "tipo incorrecto" in response.json()["detail"]


def test_los_comodines_de_la_busqueda_son_texto(api: TestClient) -> None:
    assert like_pattern("50%_a\\b") == "%50\\%\\_a\\\\b%"

    def found(search: str) -> int:
        body = {"periodo": JAN, "filtros": {"linea": ["ingresos"]}, "busqueda": search}
        return int(api.post("/reports/entries", json=body).json()["total"]["filas"])

    assert found("cliente") > 0
    # Antes, «%» y «_» casaban con cualquier cosa y devolvían todos los apuntes.
    assert found("%") == 0
    assert found("c_iente") == 0


# --- Conector de Odoo -------------------------------------------------------------------------


@pytest.mark.parametrize(
    "address",
    ["64:ff9b::a9fe:a9fe", "64:ff9b::7f00:1", "::127.0.0.1", "::10.0.0.1", "fec0::1"],
)
def test_ipv6_que_envuelve_direcciones_internas(address: str) -> None:
    assert is_public_ip(address) is False


def test_la_clave_no_sale_en_el_repr_de_las_credenciales() -> None:
    shown = repr(OdooCredentials(database="db", login="ana@example.com", api_key="clave-secreta"))
    assert "clave-secreta" not in shown


# --- Sincronización ---------------------------------------------------------------------------


def test_un_anio_mal_tecleado_no_genera_miles_de_meses() -> None:
    first, last = reconcile.sane_bounds(date(202, 3, 1), date(2203, 1, 15))
    assert first == date(1990, 1, 1)
    assert last.year == date.today().year + reconcile.YEARS_AHEAD
    assert len(reconcile.month_range(first, last)) < 600
    # Las fechas normales no se tocan.
    assert reconcile.sane_bounds(date(2024, 1, 1), date(2026, 6, 30)) == (
        date(2024, 1, 1),
        date(2026, 6, 30),
    )
