"""Plantillas por sector: se cargan, sus métricas son válidas y sus informes solo usan lo que existe."""

from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import Engine, text

from engine.metrics.catalog import get_catalog
from engine.templates import get_templates

SECTORS = ["comercio", "distribucion", "fabricacion", "servicios"]


@pytest.fixture
def api(
    client: TestClient, ledger_db: tuple[Engine, str], auth_headers: dict[str, str]
) -> TestClient:
    client.headers.update({**auth_headers, "X-Tenant-Id": ledger_db[1]})
    with ledger_db[0].begin() as conn:
        conn.execute(text("DELETE FROM custom_metrics"))
    return client


def _metrics_used(node: Any) -> set[str]:
    """Identificadores de métrica que nombra una configuración de informe."""
    found: set[str] = set()
    if isinstance(node, dict):
        for key, value in node.items():
            if key == "metrica" and isinstance(value, str):
                found.add(value)
            elif key == "metricas" and isinstance(value, list):
                found.update(v for v in value if isinstance(v, str))
            else:
                found |= _metrics_used(value)
    elif isinstance(node, list):
        for item in node:
            found |= _metrics_used(item)
    return found


def test_hay_una_plantilla_por_sector() -> None:
    templates = get_templates()
    assert sorted(templates) == SECTORS
    for template in templates.values():
        assert template.informes and template.nombre and template.descripcion


@pytest.mark.parametrize("sector", SECTORS)
def test_los_informes_solo_usan_metricas_que_existen(sector: str) -> None:
    template = get_templates()[sector]
    known = set(get_catalog().metricas) | {metric.id for metric in template.metricas}
    for report in template.informes:
        assert _metrics_used(report) <= known, report["slug"]
        ids = [element["id"] for element in report["elementos"]]
        assert len(ids) == len(set(ids)), report["slug"]


def test_una_misma_metrica_en_dos_plantillas_se_define_igual() -> None:
    seen: dict[str, dict[str, Any]] = {}
    for template in get_templates().values():
        for metric in template.metricas:
            definition = metric.model_dump()
            assert seen.setdefault(metric.id, definition) == definition, metric.id


@pytest.mark.parametrize("sector", SECTORS)
def test_aplicar_una_plantilla_crea_sus_metricas_y_se_pueden_consultar(
    api: TestClient, sector: str
) -> None:
    applied = api.post(f"/templates/{sector}/metrics")
    assert applied.status_code == 200, applied.text
    created = applied.json()["metricas"]
    assert created == [metric.id for metric in get_templates()[sector].metricas]
    period = {"desde": "2026-01-01", "hasta": "2026-01-31"}
    result = api.post("/query", json={"metricas": created, "periodo": period})
    assert result.status_code == 200, result.text
    # Aplicarla dos veces no duplica ni falla.
    assert api.post(f"/templates/{sector}/metrics").status_code == 200
    assert sorted(m["id"] for m in api.get("/metrics/custom").json()) == sorted(created)


def test_plantilla_desconocida(api: TestClient) -> None:
    assert api.post("/templates/no_existe/metrics").status_code == 404


def test_la_lista_lleva_los_informes(api: TestClient) -> None:
    listed = {t["id"]: t for t in api.get("/templates").json()}
    assert sorted(listed) == SECTORS
    assert listed["servicios"]["informes"][0]["slug"] == "rentabilidad-del-equipo"
    assert {"id": "peso_del_personal", "nombre": "Peso del personal"} in listed["servicios"][
        "metricas"
    ]
