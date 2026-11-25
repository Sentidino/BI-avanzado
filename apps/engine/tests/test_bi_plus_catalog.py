"""Catálogo de Sentidiño BI+ (fase 01): controles y equivalencias de KPIs.

Vigila que el inventario siga siendo coherente con el catálogo de métricas real: identificadores
únicos y completos, valores permitidos y ninguna referencia a una métrica que no existe.
"""

from collections import Counter
from pathlib import Path
from typing import Any

import yaml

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


def test_cada_control_dice_que_datos_necesita_y_ninguno_esta_implementado() -> None:
    for control in load("controles.yaml")["controles"]:
        assert control["datos"] in {"disponibles", "parciales", "sincronizar", "externos"}, control
        assert control["fuentes"], control
        assert control["nombre"].strip(), control
        # Fase 01 solo inventaría: un control no implementado jamás puede figurar como conforme.
        assert control["estado"] == "no_implementado", control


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
