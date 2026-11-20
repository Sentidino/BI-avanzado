"""Paso de build en Vercel: empaqueta el catálogo y aplica las migraciones.

El catálogo vive en `packages/catalog`, fuera del directorio del motor. Vercel solo incluye en
la función lo que hay dentro, así que se copia a `engine/_catalog` antes de desplegar.
"""

import shutil
import sys
from pathlib import Path

from engine import migrate
from engine.metrics.catalog import ENGINE_ROOT, load_catalog

SOURCE = ENGINE_ROOT.parent.parent.parent / "packages" / "catalog"
TARGET = ENGINE_ROOT / "_catalog"


def bundle_catalog(source: Path = SOURCE, target: Path = TARGET) -> int:
    if not (source / "metricas.yaml").is_file():
        raise FileNotFoundError(f"No se encuentra el catálogo en {source}")
    target.mkdir(exist_ok=True)
    for name in ("metricas.yaml", "lineas.yaml"):
        shutil.copyfile(source / name, target / name)
    # Si el catálogo no es válido, el despliegue falla aquí y no en producción.
    return len(load_catalog(target).metricas)


def main() -> int:
    print(f"Catálogo empaquetado: {bundle_catalog()} métricas.")
    return migrate.main()


if __name__ == "__main__":
    sys.exit(main())
