"""Salud de mi empresa (I01, AF2-09): las cifras concilian con las métricas del catálogo."""

from collections.abc import Iterator
from datetime import date
from decimal import Decimal
from typing import Any

import pytest
from sqlalchemy import Engine, text
from sqlalchemy.orm import Session

from engine.af2 import plantillas
from engine.af2.ejecuciones import execute
from engine.metrics.catalog import get_catalog
from engine.metrics.evaluator import Evaluator, Scope
from engine.metrics.periods import Period, add_months

CORTE = date(
    2026, 4, 15
)  # último mes cerrado: marzo de 2026, con movimientos en el libro de prueba
EMPRESA = 1


@pytest.fixture(scope="module")
def data(ledger_db: tuple[Engine, str]) -> Iterator[tuple[Engine, str]]:
    engine, tenant = ledger_db
    with engine.begin() as conn:
        conn.execute(
            text(
                "INSERT INTO sync_runs (tenant_id, trigger, status, stage, finished_at)"
                " VALUES (:t, 'manual', 'correcta', 'fin', now())"
            ),
            {"t": tenant},
        )
    yield ledger_db


def _run(engine: Engine, tenant: str, corte: date = CORTE) -> dict[str, Any]:
    with Session(engine) as db:
        package: dict[str, Any] = execute(
            db, _uuid(tenant), "monthly_net_result", EMPRESA, {}, corte
        )
        db.commit()
    return package


def _uuid(value: str) -> Any:
    import uuid

    return uuid.UUID(value)


def _fact(package: dict[str, Any], fact_id: str) -> dict[str, Any]:
    return next(item for item in package["hechos"] if item["id"] == fact_id)


def test_la_plantilla_de_salud_esta_activa() -> None:
    assert plantillas.registry()["monthly_net_result"].disponible


def test_el_resultado_del_ultimo_cierre_concilia_con_la_metrica_del_catalogo(
    data: tuple[Engine, str],
) -> None:
    engine, tenant = data
    package = _run(engine, tenant)
    with Session(engine) as db:
        evaluator = Evaluator(db, _uuid(tenant), get_catalog())
        march = Period(date(2026, 3, 1), date(2026, 3, 31))
        expected = evaluator.evaluate(
            "resultado_neto", Scope(march, filters=(("empresa", (EMPRESA,)),))
        ).get((None, ()))
    fact = _fact(package, "resultado_neto_ultimo_cierre")
    assert fact["fecha"] == "2026-03-31"
    assert fact["valor"] == f"{expected:.2f}"


def test_el_flujo_libre_de_doce_meses_es_el_del_catalogo_y_se_declara_provisional(
    data: tuple[Engine, str],
) -> None:
    engine, tenant = data
    package = _run(engine, tenant)
    with Session(engine) as db:
        evaluator = Evaluator(db, _uuid(tenant), get_catalog())
        twelve = Period(add_months(date(2026, 4, 1), -12), date(2026, 3, 31))
        expected = evaluator.evaluate(
            "flujo_caja_libre", Scope(twelve, filters=(("empresa", (EMPRESA,)),))
        ).get((None, ()))
    fact = _fact(package, "flujo_caja_libre_12m")
    assert fact["valor"] == (None if expected is None else f"{expected:.2f}")
    codes = [item["codigo"] for item in package["limitaciones"]]
    assert "definicion_provisional" in codes


def test_la_serie_mensual_tiene_doce_meses_cerrados_y_su_grafica(data: tuple[Engine, str]) -> None:
    engine, tenant = data
    package = _run(engine, tenant)
    series = next(item for item in package["series"] if item["id"] == "resultado_mensual")
    months = [point["x"] for point in series["puntos"]]
    assert len(months) == 12
    assert months[0] == "2025-04-01" and months[-1] == "2026-03-01"
    assert [chart["id"] for chart in package["graficas"]] == ["net_result_by_month"]


def test_las_cifras_se_guardan_como_texto_decimal(data: tuple[Engine, str]) -> None:
    engine, tenant = data
    package = _run(engine, tenant)
    fact = _fact(package, "resultado_neto_ultimo_cierre")
    if fact["valor"] is not None:
        assert isinstance(fact["valor"], str)
        Decimal(fact["valor"])  # se puede leer como decimal exacto


def test_un_mes_cubierto_sin_movimientos_es_cero_como_en_el_catalogo(
    data: tuple[Engine, str],
) -> None:
    engine, tenant = data
    # El libro empieza en enero de 2025: diciembre de 2025 está cubierto y no tiene movimientos.
    package = _run(engine, tenant, date(2026, 1, 15))
    with Session(engine) as db:
        evaluator = Evaluator(db, _uuid(tenant), get_catalog())
        december = Period(date(2025, 12, 1), date(2025, 12, 31))
        expected = evaluator.evaluate(
            "resultado_neto", Scope(december, filters=(("empresa", (EMPRESA,)),))
        ).get((None, ()))
    fact = _fact(package, "resultado_neto_ultimo_cierre")
    assert fact["valor"] == (None if expected is None else f"{expected:.2f}")


def test_un_mes_anterior_al_primer_apunte_no_es_un_cero(data: tuple[Engine, str]) -> None:
    engine, tenant = data
    # Con corte en febrero de 2025, el último mes cerrado es enero de 2025, que empieza el 20: el libro
    # no cubre ese mes entero, así que no hay cifra que enseñar.
    package = _run(engine, tenant, date(2025, 2, 15))
    fact = _fact(package, "resultado_neto_ultimo_cierre")
    assert fact["valor"] is None
    assert "sin_datos" in [item["codigo"] for item in package["limitaciones"]]
    series = next(item for item in package["series"] if item["id"] == "resultado_mensual")
    assert series["puntos"][-1]["valor"] is None
    assert series["puntos"][0]["valor"] is None
