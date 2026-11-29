"""Proyectos: cartera y ficha económica (PRO-2)."""

import uuid
from datetime import date
from decimal import Decimal
from typing import Annotated, Any

from fastapi import APIRouter, HTTPException, Path, Query
from pydantic import BaseModel, Field

from engine.proyectos.economia import find_project, portfolio, project_detail
from engine.proyectos.presupuesto import budget, save_budget
from engine.routers.odoo import Db, TenantId

router = APIRouter(prefix="/proyectos", tags=["proyectos"])

Until = Annotated[date | None, Query()]
# Quien solo ve sus proyectos: el usuario de Odoo que es su responsable.
Manager = Annotated[int | None, Query(ge=0)]


@router.get("")
def list_projects(
    tenant: TenantId, db: Db, hasta: Until = None, responsable: Manager = None
) -> dict[str, Any]:
    """Cartera de proyectos con su economía real acumulada."""
    return portfolio(db, tenant, hasta, responsable)


@router.get("/{project_id}")
def get_project(
    tenant: TenantId,
    db: Db,
    project_id: Annotated[str, Path(pattern=r"^[pc]-\d{1,12}$")],
    hasta: Until = None,
    responsable: Manager = None,
) -> dict[str, Any]:
    """Ficha económica de un proyecto. 404 si no existe o no está entre los suyos."""
    found = project_detail(db, tenant, project_id, hasta, responsable)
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
    tenant: TenantId, db: Db, project_id: Key, responsable: Manager = None
) -> dict[str, Any]:
    """Presupuesto teórico del proyecto: el vigente, el derivado de Odoo y las versiones propias."""
    return budget(db, tenant, _project_or_404(db, tenant, project_id, responsable))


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
