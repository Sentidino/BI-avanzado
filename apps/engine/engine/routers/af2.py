"""Análisis financiero II: plantillas de cálculo y ejecuciones con su paquete de resultados."""

import uuid
from datetime import date
from typing import Annotated, Any

from fastapi import APIRouter, HTTPException, Query, status
from pydantic import BaseModel, ConfigDict, Field

from engine.af2.ejecuciones import RunError, execute, get_run
from engine.af2.paquete import LIMIT_CODES
from engine.af2.plantillas import registry
from engine.routers.odoo import Db, TenantId

router = APIRouter(prefix="/af2", tags=["analisis-financiero-ii"])


@router.get("/templates")
def templates(tenant: TenantId) -> dict[str, Any]:
    """Plantillas registradas, con las que están disponibles, y los códigos de salida parcial."""
    return {
        "plantillas": [template.to_json() for template in registry().values()],
        "codigos": LIMIT_CODES,
    }


class RunIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    plantilla: str = Field(min_length=1, max_length=60, pattern=r"^[a-z][a-z0-9_]*$")
    # Una ejecución es siempre de una sola empresa: no hay «todas».
    empresa: int = Field(gt=0)
    parametros: dict[str, Any] = Field(default_factory=dict)
    # Sin fecha, el último corte válido (el día de la última sincronización correcta).
    corte: date | None = None
    user_id: uuid.UUID | None = None


def _http(error: RunError) -> HTTPException:
    return HTTPException(status_code=error.status, detail=str(error))


@router.post("/run", status_code=status.HTTP_201_CREATED)
def run(payload: RunIn, tenant: TenantId, db: Db) -> dict[str, Any]:
    """Ejecuta una plantilla para una empresa y guarda su paquete de resultados."""
    try:
        package = execute(
            db,
            tenant,
            payload.plantilla,
            payload.empresa,
            payload.parametros,
            payload.corte,
            payload.user_id,
        )
    except RunError as error:
        raise _http(error) from error
    db.commit()
    return package


@router.get("/run/{run_id}")
def read_run(
    run_id: uuid.UUID,
    tenant: TenantId,
    db: Db,
    empresa: Annotated[int | None, Query(gt=0)] = None,
) -> dict[str, Any]:
    """Una ejecución ya hecha. Con `empresa`, solo si es de esa empresa."""
    try:
        return get_run(db, tenant, run_id, empresa)
    except RunError as error:
        raise _http(error) from error
