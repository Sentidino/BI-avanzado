"""Aplicación FastAPI del motor de Sentidiño BI."""

from fastapi import Depends, FastAPI

from engine import __version__
from engine.routers import forecasts, odoo, query, reports, status, sync
from engine.security import require_engine_secret
from engine.sync import tables as _raw_tables  # noqa: F401 - registra las tablas raw

app = FastAPI(
    title="Sentidiño BI · Motor",
    version=__version__,
    # La documentación interactiva no se publica: el motor solo lo llama la interfaz.
    docs_url=None,
    redoc_url=None,
    openapi_url=None,
)


@app.get("/health")
def health() -> dict[str, str]:
    """Única ruta sin secreto: la usan las comprobaciones de disponibilidad."""
    return {"status": "ok"}


# Todas las demás rutas exigen X-Engine-Secret.
protected = [Depends(require_engine_secret)]
app.include_router(status.router, dependencies=protected)
app.include_router(odoo.router, dependencies=protected)
app.include_router(sync.router, dependencies=protected)
app.include_router(query.router, dependencies=protected)
app.include_router(reports.router, dependencies=protected)
app.include_router(forecasts.router, dependencies=protected)
