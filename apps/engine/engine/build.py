"""Paso de build en Vercel: empaqueta el catálogo y aplica las migraciones.

El catálogo vive en `packages/catalog`, fuera del directorio del motor. Vercel solo incluye en
la función lo que hay dentro, así que se copia a `engine/_catalog` antes de desplegar.
"""

import shutil
import sys
from pathlib import Path

from engine import migrate
from engine.af2.esquema import load_schema
from engine.bi_plus.controls import load_controls
from engine.bi_plus.parametros import load_common_rules, load_parameters
from engine.bi_plus.recomendaciones import load_recommendations
from engine.metrics.catalog import ENGINE_ROOT, load_catalog
from engine.templates import get_templates

SOURCE = ENGINE_ROOT.parent.parent.parent / "packages" / "catalog"
TARGET = ENGINE_ROOT / "_catalog"


def bundle_catalog(source: Path = SOURCE, target: Path = TARGET) -> int:
    if not (source / "metricas.yaml").is_file():
        raise FileNotFoundError(f"No se encuentra el catálogo en {source}")
    target.mkdir(exist_ok=True)
    for name in ("metricas.yaml", "lineas.yaml"):
        shutil.copyfile(source / name, target / name)
    # Plantillas por sector: se copian enteras.
    if (source / "plantillas").is_dir():
        shutil.copytree(source / "plantillas", target / "plantillas", dirs_exist_ok=True)
    # Sentidiño BI+: catálogo de controles y equivalencias de KPIs.
    if (source / "bi-plus").is_dir():
        shutil.copytree(source / "bi-plus", target / "bi-plus", dirs_exist_ok=True)
    # Parámetros fiscales comunes a todos los clientes.
    if (source / "fiscal").is_dir():
        shutil.copytree(source / "fiscal", target / "fiscal", dirs_exist_ok=True)
    # Análisis financiero II: esquema de la consulta fija.
    if (source / "af2").is_dir():
        shutil.copytree(source / "af2", target / "af2", dirs_exist_ok=True)
    # Si el catálogo no es válido, el despliegue falla aquí y no en producción.
    return len(load_catalog(target).metricas)


def main() -> int:
    print(f"Catálogo empaquetado: {bundle_catalog()} métricas.")
    # Una plantilla mal escrita detiene el despliegue, no falla después al aplicarla.
    print(f"Plantillas por sector: {len(get_templates())}.")
    print(f"Controles de Sentidiño BI+: {len(load_controls().controles)}.")
    # Un parámetro o una recomendación mal escritos también detienen el despliegue.
    print(f"Recomendaciones de Sentidiño BI+: {len(load_recommendations().recomendaciones)}.")
    print(f"Parámetros fiscales comunes: {len(load_parameters().parametros)}.")
    print(f"Reglas fiscales comunes: {len(load_common_rules().reglas)}.")
    # Un esquema de consulta fija que el validador no entienda detiene el despliegue.
    print(f"Esquema de consulta fija: {len(load_schema()['properties'])} propiedades.")
    return migrate.main()


if __name__ == "__main__":
    sys.exit(main())
