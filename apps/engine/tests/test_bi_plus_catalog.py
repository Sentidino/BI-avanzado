"""Catálogo de Sentidiño BI+ (fase 01): controles y equivalencias de KPIs.

Vigila que el inventario siga siendo coherente con el catálogo de métricas real: identificadores
únicos y completos, valores permitidos y ninguna referencia a una métrica que no existe.
"""

from collections import Counter
from pathlib import Path
from typing import Any

import yaml
from fastapi.testclient import TestClient
from sqlalchemy import Engine, text

from engine.metrics.catalog import get_catalog

ROOT = Path(__file__).resolve().parents[3] / "packages" / "catalog" / "bi-plus"
FAMILIES = {"G": 16, "P": 20, "B": 20, "C": 10, "R": 10, "A": 10, "F": 10, "E": 10, "T": 10}


def load(name: str) -> dict[str, Any]:
    data = yaml.safe_load((ROOT / name).read_text(encoding="utf-8"))
    assert data["version"] == 1
    return data


def test_los_116_controles_del_documento_03_estan_una_vez() -> None:
    controls = load("controles.yaml")["controles"]
    ids = [c["id"] for c in controls]
    assert len(ids) == len(set(ids)) == 116
    assert Counter(i[0] for i in ids) == FAMILIES
    for family, size in FAMILIES.items():
        assert {i for i in ids if i[0] == family} == {
            f"{family}{n:02d}" for n in range(1, size + 1)
        }


def test_cada_control_dice_que_datos_necesita_y_si_esta_implementado() -> None:
    for control in load("controles.yaml")["controles"]:
        assert control["datos"] in {"disponibles", "parciales", "sincronizar", "externos"}, control
        assert control["fuentes"], control
        assert control["nombre"].strip(), control
        assert control["estado"] in {"no_implementado", "implementado"}, control


def test_los_controles_implementados_son_exactamente_las_reglas_del_motor() -> None:
    from engine.bi_plus.rules import RULES

    declared = {
        c["id"] for c in load("controles.yaml")["controles"] if c["estado"] == "implementado"
    }
    assert declared == set(RULES)


def test_los_108_kpis_tienen_equivalencia_y_las_metricas_existen() -> None:
    kpis = load("equivalencias.yaml")["kpis"]
    assert [k["id"] for k in kpis] == [f"F{n:03d}" for n in range(1, 109)]
    catalog = get_catalog().metricas
    for kpi in kpis:
        assert kpi["relacion"] in {"igual", "variante", "no_existe"}, kpi
        if kpi["relacion"] == "no_existe":
            assert kpi["metrica"] is None, kpi
        else:
            assert kpi["metrica"] in catalog, kpi
        if kpi["relacion"] == "variante":
            assert kpi.get("nota"), f"{kpi['id']}: una variante tiene que explicar la diferencia"


def test_el_motor_sirve_el_catalogo_sin_ninguna_ejecucion(
    migrated_db: Engine, client: TestClient, auth_headers: dict[str, str]
) -> None:
    with migrated_db.begin() as conn:
        tenant = str(
            conn.execute(
                text("INSERT INTO tenants (slug, name) VALUES ('bi', 'BI') RETURNING id")
            ).scalar_one()
        )
    assert client.get("/bi-plus/controles", headers=auth_headers).status_code in {400, 422}
    response = client.get("/bi-plus/controles", headers={**auth_headers, "X-Tenant-Id": tenant})
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["resumen"] == {
        "total": 116,
        "implementados": 26,
        "datos": {"disponibles": 51, "parciales": 39, "sincronizar": 10, "externos": 16},
    }
    assert {c["estado"] for c in body["controles"]} == {"no_implementado", "implementado"}
    # Sin sincronizar: no hay corte de datos.
    assert body["corte"] == {"sincronizacion_id": None, "fin": None, "cuadre_correcto": True}
    assert sum(sum(f["datos"].values()) for f in body["familias"]) == 116
    assert [f["nombre"] for f in body["familias"]][:2] == [
        "Integridad contable",
        "Pérdidas y ganancias",
    ]


def test_sin_secreto_no_hay_catalogo(client: TestClient) -> None:
    assert client.get("/bi-plus/controles").status_code == 401


def test_el_build_empaqueta_los_controles(tmp_path: Path) -> None:
    from engine.build import SOURCE, bundle_catalog

    bundle_catalog(SOURCE, tmp_path)
    copied = yaml.safe_load((tmp_path / "bi-plus" / "controles.yaml").read_text(encoding="utf-8"))
    assert len(copied["controles"]) == 116
