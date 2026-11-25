"""Sentidiño BI+: auditoría contable (controles, ejecuciones y hallazgos)."""

import uuid
from datetime import date
from decimal import Decimal
from typing import Annotated, Any, Literal

from fastapi import APIRouter, HTTPException, Query
from pydantic import BaseModel, Field
from sqlalchemy import text
from sqlalchemy.orm import Session

from engine.bi_plus import audit
from engine.bi_plus.controls import controls_view, data_cut
from engine.bi_plus.diagnostico import diagnostico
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
    return {
        "ejecucion": audit.latest_run(db, tenant),
        "corte": data_cut(db, tenant),
        "hallazgos": audit.findings_summary(db, tenant, date.today()),
    }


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


Framework = Literal["pgc", "pgc_pymes", "niif"]


def _settings(db: Session, tenant: uuid.UUID) -> dict[str, Any]:
    row = db.execute(
        text("SELECT materialidad, marco, actualizado FROM audit_settings WHERE tenant_id = :t"),
        {"t": tenant},
    ).one_or_none()
    if row is None:
        return {"materialidad": "0.00", "marco": "pgc", "actualizado": None}
    return {
        "materialidad": format(row[0], "f"),
        "marco": row[1],
        "actualizado": row[2].isoformat(),
    }


@router.get("/ajustes")
def get_settings(tenant: TenantId, db: Db) -> dict[str, Any]:
    """Materialidad y marco contable del cliente. Sin guardar, 0 y Plan General Contable."""
    return _settings(db, tenant)


class SettingsBody(BaseModel):
    # El importe viaja como cadena decimal: nunca como número de coma flotante.
    materialidad: str = Field(pattern=r"^\d{1,15}(\.\d{1,2})?$")
    marco: Framework
    user_id: str | None = None


@router.put("/ajustes")
def save_settings(tenant: TenantId, db: Db, body: SettingsBody) -> dict[str, Any]:
    actor = uuid.UUID(body.user_id) if body.user_id else None
    db.execute(
        text(
            "INSERT INTO audit_settings (tenant_id, materialidad, marco, actualizado_por) "
            "VALUES (:t, :m, :f, :u) ON CONFLICT (tenant_id) DO UPDATE SET "
            " materialidad = EXCLUDED.materialidad, marco = EXCLUDED.marco, "
            " actualizado = now(), actualizado_por = EXCLUDED.actualizado_por"
        ),
        {"t": tenant, "m": Decimal(body.materialidad), "f": body.marco, "u": actor},
    )
    db.commit()
    return _settings(db, tenant)


class AssignBody(BaseModel):
    revision: int = Field(ge=0)
    responsable_id: str | None = None
    vence: date | None = None
    user_id: str | None = None


@router.post("/hallazgos/{finding_id}/asignacion")
def assign_finding(tenant: TenantId, db: Db, finding_id: int, body: AssignBody) -> dict[str, Any]:
    try:
        owner = uuid.UUID(body.responsable_id) if body.responsable_id else None
        actor = uuid.UUID(body.user_id) if body.user_id else None
        result = audit.assign(db, tenant, finding_id, owner, body.vence, body.revision, actor)
        db.commit()
        return result
    except audit.AuditError as error:
        db.rollback()
        raise _raise(error) from error


@router.get("/diagnostico")
def diagnostic(
    tenant: TenantId,
    db: Db,
    empresa: Annotated[int | None, Query(ge=0)] = None,
    dias_cobro: Annotated[int, Query(ge=0, le=365)] = 10,
    dias_inventario: Annotated[int, Query(ge=0, le=365)] = 10,
    dias_pago: Annotated[int, Query(ge=0, le=365)] = 10,
) -> dict[str, Any]:
    """Puente de ventas, circulante y punto de equilibrio de los últimos 12 meses por empresa."""
    days = {"cobro": dias_cobro, "inventario": dias_inventario, "pago": dias_pago}
    return {
        **diagnostico(db, tenant, date.today(), empresa, days),
        "corte": data_cut(db, tenant),
    }
