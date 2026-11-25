"""Catálogo de controles de Sentidiño BI+ (documento 03 de la especificación).

Vive en `packages/catalog/bi-plus/controles.yaml` como datos. Aquí solo se lee y se valida: ningún
control sin implementar puede figurar como conforme.
"""

import uuid
from collections import Counter
from functools import lru_cache
from typing import Any, Literal

import yaml
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import text
from sqlalchemy.orm import Session

from engine.metrics.catalog import catalog_dir

Family = Literal[
    "integridad",
    "pyg",
    "bancos",
    "caja",
    "clientes",
    "proveedores",
    "fiscal",
    "balance",
    "tesoreria",
]
Data = Literal["disponibles", "parciales", "sincronizar", "externos"]

FAMILIES: dict[str, str] = {
    "integridad": "Integridad contable",
    "pyg": "Pérdidas y ganancias",
    "bancos": "Bancos",
    "caja": "Caja y TPV",
    "clientes": "Clientes y cobros",
    "proveedores": "Proveedores y pagos",
    "fiscal": "Fiscal",
    "balance": "Activos y balance",
    "tesoreria": "Tesorería",
}


class Control(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)
    id: str = Field(pattern=r"^[GPBCRAFET]\d{2}$")
    familia: Family
    nombre: str = Field(min_length=1, max_length=200)
    datos: Data
    fuentes: list[str] = Field(min_length=1)
    nota: str | None = None
    estado: Literal["no_implementado", "implementado"]


class ControlCatalog(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)
    version: int
    controles: list[Control]


@lru_cache(maxsize=1)
def load_controls() -> ControlCatalog:
    path = catalog_dir() / "bi-plus" / "controles.yaml"
    catalog = ControlCatalog.model_validate(yaml.safe_load(path.read_text(encoding="utf-8")))
    ids = [control.id for control in catalog.controles]
    if len(ids) != len(set(ids)):
        raise ValueError("Hay controles repetidos en el catálogo de Sentidiño BI+.")
    return catalog


def controls_view() -> dict[str, Any]:
    """Catálogo con sus recuentos, para el Centro de auditoría."""
    catalog = load_controls()
    controls = catalog.controles
    return {
        "version": catalog.version,
        "familias": [
            {
                "id": family,
                "nombre": name,
                "datos": dict(Counter(c.datos for c in controls if c.familia == family)),
            }
            for family, name in FAMILIES.items()
        ],
        "controles": [control.model_dump() for control in controls],
        "resumen": {
            "total": len(controls),
            "implementados": sum(1 for c in controls if c.estado == "implementado"),
            "datos": dict(Counter(c.datos for c in controls)),
        },
    }


def data_cut(db: Session, tenant: uuid.UUID) -> dict[str, Any]:
    """Corte de datos (decisión D1): la última sincronización completada y si cuadró con Odoo.

    `mart` se recalcula en cada sincronización; una ejecución de controles guardará este
    identificador para poder repetirse sobre los mismos datos.
    """
    row = db.execute(
        text(
            "SELECT id, finished_at FROM sync_runs "
            "WHERE tenant_id = :t AND status IN ('correcta', 'con_avisos') "
            "ORDER BY finished_at DESC NULLS LAST, id DESC LIMIT 1"
        ),
        {"t": tenant},
    ).one_or_none()
    failed = db.execute(
        text("SELECT count(*) FROM reconciliations WHERE tenant_id = :t AND NOT ok"),
        {"t": tenant},
    ).scalar_one()
    return {
        "sincronizacion_id": int(row[0]) if row else None,
        "fin": row[1].isoformat() if row and row[1] else None,
        "cuadre_correcto": failed == 0,
    }
