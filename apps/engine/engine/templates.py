"""Plantillas por sector: informes y métricas de partida para dar de alta a un cliente.

Viven en `packages/catalog/plantillas` como datos. El motor valida y aplica las métricas; los
informes los valida y guarda la interfaz, que es la dueña del formato de informe.
"""

import uuid
from functools import lru_cache
from typing import Any

import yaml
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy.orm import Session

from engine.metrics.catalog import catalog_dir
from engine.metrics.custom import CustomMetricIn, save_custom


class TemplateMetric(CustomMetricIn):
    id: str = Field(pattern=r"^[a-z][a-z0-9_]{1,59}$")


class Template(BaseModel):
    model_config = ConfigDict(extra="forbid")

    id: str = Field(pattern=r"^[a-z][a-z0-9_]{1,39}$")
    nombre: str
    descripcion: str
    metricas: list[TemplateMetric] = Field(default_factory=list)
    # Configuraciones de informe, tal cual: su formato lo valida la interfaz.
    informes: list[dict[str, Any]] = Field(min_length=1)


@lru_cache
def get_templates() -> dict[str, Template]:
    directory = catalog_dir() / "plantillas"
    templates: dict[str, Template] = {}
    for path in sorted(directory.glob("*.yaml")):
        template = Template(**yaml.safe_load(path.read_text(encoding="utf-8")))
        if template.id in templates:
            raise ValueError(f"Plantilla duplicada: {template.id}")
        templates[template.id] = template
    return templates


def apply_metrics(db: Session, tenant_id: uuid.UUID, template: Template) -> list[str]:
    """Crea o actualiza las métricas de la plantilla en el cliente. Devuelve sus identificadores."""
    for metric in template.metricas:
        payload = CustomMetricIn(**metric.model_dump(exclude={"id"}))
        save_custom(db, tenant_id, metric.id, payload)
    return [metric.id for metric in template.metricas]
