"""Sentidiño BI+: auditoría contable (controles, ejecuciones y hallazgos)."""

from datetime import date
from typing import Annotated, Any, Literal

from fastapi import APIRouter, HTTPException, Query
from pydantic import BaseModel, Field

from engine.bi_plus import audit
from engine.bi_plus.controls import controls_view, data_cut
from engine.routers.odoo import Db, TenantId

router = APIRouter(prefix="/bi-plus", tags=["bi-plus"])

FindingState = Literal[
    "abierto",
    "en_revision",
    "confirmado",
    "descartado",
    "accion_pendiente",
    "pendiente_verificacion",
    "cerrado",
]
Severity = Literal["critica", "alta", "media", "leve"]


def _raise(error: audit.AuditError) -> HTTPException:
    return HTTPException(status_code=error.status, detail=str(error))


@router.get("/controles")
def controls(tenant: TenantId, db: Db) -> dict[str, Any]:
    """Catálogo de controles con qué datos necesita cada uno, y el corte de datos del cliente."""
    return {**controls_view(), "corte": data_cut(db, tenant)}


class RunBody(BaseModel):
    user_id: str | None = None


@router.post("/ejecuciones")
def run(tenant: TenantId, db: Db, body: RunBody) -> dict[str, Any]:
    """Ejecuta los controles implementados sobre la última sincronización. Repetirla el mismo día
    sin datos nuevos devuelve la misma ejecución."""
    import uuid

    today = date.today()
    try:
        user = uuid.UUID(body.user_id) if body.user_id else None
        result = audit.run_audit(db, tenant, today, user)
        db.commit()
        return result
    except audit.AuditError as error:
        db.rollback()
        raise _raise(error) from error
    except Exception as error:
        db.rollback()
        audit.record_failure(db, tenant, today, error)
        db.commit()
        raise HTTPException(
            status_code=500, detail="La ejecución de los controles ha fallado."
        ) from error


@router.get("/ejecuciones/ultima")
def latest(tenant: TenantId, db: Db) -> dict[str, Any]:
    return {"ejecucion": audit.latest_run(db, tenant), "corte": data_cut(db, tenant)}


@router.get("/hallazgos")
def findings(
    tenant: TenantId,
    db: Db,
    estado: Annotated[list[FindingState] | None, Query()] = None,
    severidad: Annotated[list[Severity] | None, Query()] = None,
    regla: Annotated[list[str] | None, Query()] = None,
    orden: Literal["severidad", "importe", "actualizado"] = "severidad",
    pagina: Annotated[int, Query(ge=1)] = 1,
    por_pagina: Annotated[int, Query(ge=1, le=100)] = 25,
) -> dict[str, Any]:
    return audit.list_findings(
        db,
        tenant,
        states=list(estado or []),
        severities=list(severidad or []),
        rules=list(regla or []),
        order=orden,
        page=pagina,
        per_page=por_pagina,
    )


@router.get("/hallazgos/{finding_id}")
def finding(tenant: TenantId, db: Db, finding_id: int) -> dict[str, Any]:
    try:
        return audit.get_finding(db, tenant, finding_id)
    except audit.AuditError as error:
        raise _raise(error) from error


class StateBody(BaseModel):
    estado: FindingState
    revision: int = Field(ge=0)
    motivo: str | None = Field(default=None, max_length=2000)
    user_id: str | None = None


@router.post("/hallazgos/{finding_id}/estado")
def change_state(tenant: TenantId, db: Db, finding_id: int, body: StateBody) -> dict[str, Any]:
    import uuid

    try:
        actor = uuid.UUID(body.user_id) if body.user_id else None
        result = audit.change_state(
            db, tenant, finding_id, body.estado, body.motivo, body.revision, actor
        )
        db.commit()
        return result
    except audit.AuditError as error:
        db.rollback()
        raise _raise(error) from error
