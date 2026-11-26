"""Tablero «Mejoras y recomendaciones» (TAB-2): catálogo de datos evaluado sobre hechos del motor."""

import uuid
from datetime import date
from decimal import Decimal
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import Engine, text
from sqlalchemy.orm import Session

from engine.bi_plus.recomendaciones import (
    FACTS,
    Condition,
    Recommendation,
    _holds,
    load_recommendations,
    recomendaciones,
)
from engine.sync.mart import MART_VIEWS, refresh_view
from tests.test_bi_plus_resultados import post, prepare, run

D = Decimal
DAY = date(2026, 12, 31)


def fact(value: Any, reading: str | None = None) -> dict[str, Any]:
    return {"valor": value, "lectura": reading, "motivo": None}


def board(engine: Engine, tenant: str, company: int = 1, day: date = DAY) -> dict[str, Any]:
    with Session(engine) as db:
        return recomendaciones(db, uuid.UUID(tenant), day, company)


def ids(result: dict[str, Any]) -> set[str]:
    return {r["id"] for r in result["recomendaciones"]}


def test_el_catalogo_es_valido_y_no_lleva_cifras() -> None:
    catalog = load_recommendations().recomendaciones
    assert len(catalog) == 15 and len({r.id for r in catalog}) == 15
    assert {r.rol for r in catalog} == {"consultor", "auditor"}
    for item in catalog:
        assert all(c.hecho in FACTS for c in item.condiciones)
        # Los textos no cuantifican: ni euros ni porcentajes. Las cifras son evidencia del motor.
        prose = " ".join([item.titulo, item.por_que, *item.acciones, item.como_medir])
        assert "€" not in prose and "%" not in prose.replace("(%)", "")


def test_condiciones_objetivas_y_sin_dato_no_se_decide() -> None:
    known = {
        "a": fact("-5"),
        "b": fact("10", "empeora"),
        "c": fact(None),
        "d": fact(False),
        "e": fact("3", "no_evaluable"),
    }
    assert _holds(Condition(hecho="a", es="negativo"), known) is True
    assert _holds(Condition(hecho="b", es="negativo"), known) is False
    assert _holds(Condition(hecho="b", es="positivo"), known) is True
    assert _holds(Condition(hecho="b", es="empeora"), known) is True
    assert _holds(Condition(hecho="b", es="mayor_que", otro="a"), known) is True
    assert _holds(Condition(hecho="a", es="mayor_que", otro="b"), known) is False
    assert _holds(Condition(hecho="d", es="falso"), known) is True
    assert _holds(Condition(hecho="d", es="verdadero"), known) is False
    # Sin dato, o sin año anterior con el que comparar, no se afirma nada.
    assert _holds(Condition(hecho="c", es="negativo"), known) is None
    assert _holds(Condition(hecho="b", es="mayor_que", otro="c"), known) is None
    assert _holds(Condition(hecho="e", es="empeora"), known) is None


def test_recomendaciones_del_libro_de_prueba(db: tuple[Engine, str]) -> None:
    engine, tenant = db
    prepare(engine, tenant)
    result = board(engine, tenant)
    assert result["empresa"]["id"] == 1 and result["evaluadas"] == 15
    active = {r["id"]: r for r in result["recomendaciones"]}
    # Sin revisión ni territorio fiscal; el margen bruto baja del 100 % al 90,59 %.
    assert {"REC-DAT-02", "REC-FIS-01", "REC-RES-03"} <= set(active)
    # La empresa gana dinero y sus ingresos suben: nada que recomendar ahí.
    assert not {"REC-RES-01", "REC-RES-02", "REC-RES-04", "REC-LIQ-01", "REC-DAT-01"} & set(active)
    margin = active["REC-RES-03"]
    assert margin["rol"] == "consultor" and margin["accion_id"] is None
    evidence = margin["evidencias"][0]
    assert evidence["hecho"] == "margen_bruto_pct" and evidence["lectura"] == "empeora"
    assert D(evidence["valor"]).quantize(D("0.01")) == D("90.59")
    # Sin revisión no se sabe si hay hallazgos vencidos: no evaluable, con su motivo.
    unknown = {r["id"]: r["motivo"] for r in result["no_evaluables"]}
    assert unknown["REC-AUD-01"] == "Todavía no hay ninguna revisión."
    # Ordenadas por prioridad.
    priorities = [r["prioridad"] for r in result["recomendaciones"]]
    assert priorities == sorted(priorities, key=["alta", "media", "baja"].index)


def test_un_resultado_negativo_dispara_su_recomendacion(db: tuple[Engine, str]) -> None:
    engine, tenant = db
    prepare(engine, tenant)
    # Un gasto de 9.000 en junio de 2026 deja el EBITDA en 2.610 - 9.000 = -6.390.
    post(engine, tenant, 900, date(2026, 6, 10), [(621000, "9000.00"), (572000, "-9000.00")])
    with engine.begin() as conn:
        for view in MART_VIEWS:
            refresh_view(conn, view)
    result = board(engine, tenant)
    active = {r["id"]: r for r in result["recomendaciones"]}
    assert {"REC-RES-01", "REC-RES-02"} <= set(active)
    assert D(active["REC-RES-02"]["evidencias"][0]["valor"]) == D(-6390)


def test_tras_la_revision_los_hallazgos_son_evaluables(db: tuple[Engine, str]) -> None:
    engine, tenant = db
    prepare(engine, tenant)
    run(engine, tenant, DAY)
    result = board(engine, tenant)
    assert "REC-DAT-02" not in ids(result)
    assert "REC-AUD-02" in ids(result)  # hay hallazgos y ninguno tiene responsable
    assert "REC-AUD-01" not in {r["id"] for r in result["no_evaluables"]}


def test_convertir_en_accion_una_sola_vez(
    db: tuple[Engine, str], client: TestClient, auth_headers: dict[str, str]
) -> None:
    engine, tenant = db
    prepare(engine, tenant)
    headers = {**auth_headers, "X-Tenant-Id": tenant}
    listing = client.get("/bi-plus/recomendaciones?empresa=1", headers=headers)
    assert listing.status_code == 200
    assert "REC-FIS-01" in {r["id"] for r in listing.json()["recomendaciones"]}
    url = "/bi-plus/recomendaciones/REC-FIS-01/accion"
    created = client.post(url, headers=headers, json={"empresa": 1})
    assert created.status_code == 200
    action = created.json()
    assert action["titulo"] == "Indicar el territorio fiscal de la empresa (Empresa Demo)"
    assert action["estado"] == "propuesta" and action["prioridad"] == "alta"
    # No se inventa ningún importe: los pone quien asume la acción.
    assert action["beneficio_bruto_anual"] == "0.00" and action["coste_inicial"] == "0.00"
    assert "Territorio fiscal indicado: no" in action["problema"]
    again = client.get("/bi-plus/recomendaciones?empresa=1", headers=headers).json()
    assert {r["id"]: r["accion_id"] for r in again["recomendaciones"]}["REC-FIS-01"] == action["id"]
    assert client.post(url, headers=headers, json={"empresa": 1}).status_code == 409
    # Otra empresa es otra acción; una recomendación que no aplica no se puede convertir.
    assert client.post(url, headers=headers, json={"empresa": 2}).status_code == 200
    not_active = "/bi-plus/recomendaciones/REC-RES-01/accion"
    assert client.post(not_active, headers=headers, json={"empresa": 1}).status_code == 422
    assert client.post(url, headers=headers, json={"empresa": 99}).status_code == 404
    # Descartada la acción, la recomendación vuelve a poder proponerse.
    with engine.begin() as conn:
        conn.execute(
            text("UPDATE improvement_actions SET estado = 'descartada' WHERE id = :i"),
            {"i": action["id"]},
        )
    again = client.get("/bi-plus/recomendaciones?empresa=1", headers=headers).json()
    assert {r["id"]: r["accion_id"] for r in again["recomendaciones"]}["REC-FIS-01"] is None


def test_sin_datos_no_hay_recomendaciones_inventadas(db: tuple[Engine, str]) -> None:
    engine, tenant = db
    with Session(engine) as session:
        result = recomendaciones(session, uuid.UUID(tenant), DAY, None)
    assert result["empresa"] is None and result["recomendaciones"] == [] and result["motivo"]


def test_una_recomendacion_mal_escrita_se_rechaza() -> None:
    with pytest.raises(ValueError, match="pattern"):
        Recommendation.model_validate({"id": "mal"})
