"""Proyectos: cartera y ficha económica (PRO-2)."""

import uuid
from datetime import date
from decimal import Decimal
from typing import Annotated, Any

from fastapi import APIRouter, HTTPException, Path, Query
from pydantic import BaseModel, Field

from engine.proyectos.avance import (
    load_settings,
    portfolio_alerts,
    project_progress,
    save_settings,
)
from engine.proyectos.desviaciones import project_deviations
from engine.proyectos.economia import find_project, portfolio, project_detail
from engine.proyectos.presupuesto import budget, save_budget
from engine.routers.odoo import Db, TenantId

router = APIRouter(prefix="/proyectos", tags=["proyectos"])

Until = Annotated[date | None, Query()]
# Quien solo ve sus proyectos: el usuario de Odoo que es su responsable.
Manager = Annotated[int | None, Query(ge=0)]
# Con varias empresas en Odoo: solo la parte de esta empresa (apuntes, pedidos y proyectos).
Company = Annotated[int | None, Query(ge=0)]


@router.get("")
def list_projects(
    tenant: TenantId,
    db: Db,
    hasta: Until = None,
    responsable: Manager = None,
    empresa: Company = None,
) -> dict[str, Any]:
    """Cartera de proyectos con su economía real acumulada."""
    return portfolio(db, tenant, hasta, responsable, empresa)


@router.get("/alertas")
def list_alerts(
    tenant: TenantId, db: Db, responsable: Manager = None, empresa: Company = None
) -> dict[str, Any]:
    """Alertas de todos los proyectos visibles frente a los umbrales del cliente."""
    return portfolio_alerts(db, tenant, date.today(), responsable, empresa)


class SettingsBody(BaseModel):
    # Porcentajes como texto decimal, como los importes: nunca como número de coma flotante.
    margen_minimo_pct: str = Field(default="15", pattern=r"^\d{1,3}(\.\d{1,2})?$")
    retraso_dias: int = Field(default=7, ge=0, le=365)
    sobrecoste_pct: str = Field(default="10", pattern=r"^\d{1,3}(\.\d{1,2})?$")
    user_id: str | None = None


@router.get("/ajustes")
def get_settings(tenant: TenantId, db: Db) -> dict[str, Any]:
    """Umbrales de alerta del cliente: margen mínimo, retraso en días y sobrecoste en porcentaje."""
    return load_settings(db, tenant)


@router.put("/ajustes")
def put_settings(tenant: TenantId, db: Db, body: SettingsBody) -> dict[str, Any]:
    """Cambia los umbrales de alerta del cliente."""
    margin, overrun = Decimal(body.margen_minimo_pct), Decimal(body.sobrecoste_pct)
    if margin > 100 or overrun > 500:
        raise HTTPException(status_code=422, detail="Un umbral está fuera de rango.")
    try:
        user = uuid.UUID(body.user_id) if body.user_id else None
    except ValueError as error:
        raise HTTPException(status_code=422, detail="Usuario no válido.") from error
    save_settings(db, tenant, margin, body.retraso_dias, overrun, user)
    db.commit()
    return load_settings(db, tenant)


@router.get("/{project_id}")
def get_project(
    tenant: TenantId,
    db: Db,
    project_id: Annotated[str, Path(pattern=r"^[pc]-\d{1,12}$")],
    hasta: Until = None,
    responsable: Manager = None,
    empresa: Company = None,
) -> dict[str, Any]:
    """Ficha económica de un proyecto. 404 si no existe o no está entre los suyos."""
    found = project_detail(db, tenant, project_id, hasta, responsable, empresa)
    if found is None:
        raise HTTPException(status_code=404, detail="Ese proyecto no existe.")
    return found


MONEY = r"^\d{1,15}(\.\d{1,2})?$"
Key = Annotated[str, Path(pattern=r"^[pc]-\d{1,12}$")]


class BudgetBody(BaseModel):
    # Los importes viajan como cadena decimal: nunca como número de coma flotante.
    ingresos: str = Field(default="0", pattern=MONEY)
    personal: str = Field(default="0", pattern=MONEY)
    compras: str = Field(default="0", pattern=MONEY)
    otros: str = Field(default="0", pattern=MONEY)
    horas: str | None = Field(default=None, pattern=MONEY)
    motivo: str | None = Field(default=None, max_length=500)
    user_id: str | None = None


def _project_or_404(db: Db, tenant: uuid.UUID, key: str, manager: int | None) -> dict[str, Any]:
    project = find_project(db, tenant, key, manager)
    if project is None:
        raise HTTPException(status_code=404, detail="Ese proyecto no existe.")
    return project


@router.get("/{project_id}/presupuesto")
def get_budget(
    tenant: TenantId,
    db: Db,
    project_id: Key,
    responsable: Manager = None,
    empresa: Company = None,
) -> dict[str, Any]:
    """Presupuesto teórico del proyecto: el vigente, el derivado de Odoo y las versiones propias."""
    project = _project_or_404(db, tenant, project_id, responsable)
    return budget(db, tenant, project, empresa)


@router.put("/{project_id}/presupuesto")
def put_budget(
    tenant: TenantId, db: Db, project_id: Key, body: BudgetBody, responsable: Manager = None
) -> dict[str, Any]:
    """Guarda una versión nueva del presupuesto propio. Nunca pisa la anterior."""
    project = _project_or_404(db, tenant, project_id, responsable)
    try:
        user = uuid.UUID(body.user_id) if body.user_id else None
    except ValueError as error:
        raise HTTPException(status_code=422, detail="Usuario no válido.") from error
    save_budget(
        db,
        tenant,
        project_id,
        {
            "ingresos": Decimal(body.ingresos),
            "personal": Decimal(body.personal),
            "compras": Decimal(body.compras),
            "otros": Decimal(body.otros),
        },
        Decimal(body.horas) if body.horas else None,
        body.motivo,
        user,
    )
    db.commit()
    return budget(db, tenant, project)


@router.get("/{project_id}/avance")
def get_progress(
    tenant: TenantId,
    db: Db,
    project_id: Key,
    responsable: Manager = None,
    empresa: Company = None,
) -> dict[str, Any]:
    """Avance, plazo, hitos, tareas vencidas y alertas del proyecto."""
    found = project_progress(db, tenant, project_id, date.today(), responsable, empresa)
    if found is None:
        raise HTTPException(status_code=404, detail="Ese proyecto no existe.")
    return found


@router.get("/{project_id}/desviaciones")
def get_deviations(
    tenant: TenantId,
    db: Db,
    project_id: Key,
    responsable: Manager = None,
    empresa: Company = None,
) -> dict[str, Any]:
    """Desviaciones frente al presupuesto, valor ganado, previsión al cierre y curva S."""
    found = project_deviations(db, tenant, project_id, date.today(), responsable, empresa)
    if found is None:
        raise HTTPException(status_code=404, detail="Ese proyecto no existe.")
    return found
