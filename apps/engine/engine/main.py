"""Aplicación FastAPI del motor de Sentidiño BI."""

import logging
import uuid

from fastapi import Depends, FastAPI, Request
from fastapi.responses import JSONResponse
from sqlalchemy import text

from engine import __version__
from engine.db import get_engine
from engine.routers import (
    af2,
    bi_plus,
    clientes,
    crm,
    forecasts,
    odoo,
    proyectos,
    query,
    reports,
    simulador,
    status,
    sync,
    tenant,
)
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
app.include_router(tenant.router, dependencies=protected)
app.include_router(crm.router, dependencies=protected)
app.include_router(bi_plus.router, dependencies=protected)
app.include_router(clientes.router, dependencies=protected)
app.include_router(simulador.router, dependencies=protected)
app.include_router(proyectos.router, dependencies=protected)
app.include_router(af2.router, dependencies=protected)

logger = logging.getLogger(__name__)


def record_error(tenant_header: str | None, kind: str, place: str) -> None:
    """Guarda el tipo de error y la ruta. Nunca el mensaje: puede llevar datos del cliente."""
    try:
        tenant_id: uuid.UUID | None = uuid.UUID(tenant_header) if tenant_header else None
    except ValueError:
        tenant_id = None
    try:
        with get_engine().begin() as conn:
            conn.execute(
                text(
                    "INSERT INTO error_log (tenant_id, source, kind, place) "
                    "SELECT :t, 'motor', :k, :p "
                    "WHERE :t IS NULL OR EXISTS (SELECT 1 FROM tenants WHERE id = :t)"
                ),
                {"t": tenant_id, "k": kind[:120], "p": place[:200]},
            )
    except Exception:
        logger.warning("No se pudo guardar el error en error_log")


@app.exception_handler(Exception)
async def unexpected_error(request: Request, exc: Exception) -> JSONResponse:
    """Un fallo no previsto: se registra y se responde sin detalles."""
    record_error(
        request.headers.get("x-tenant-id"),
        type(exc).__name__,
        f"{request.method} {request.url.path}",
    )
    logger.error(
        "Error no previsto en %s %s: %s", request.method, request.url.path, type(exc).__name__
    )
    return JSONResponse(status_code=500, content={"detail": "Error interno del motor."})
