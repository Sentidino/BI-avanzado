"""Proyectos: cartera y ficha económica (PRO-2)."""

from datetime import date
from typing import Annotated, Any

from fastapi import APIRouter, HTTPException, Path, Query

from engine.proyectos.economia import portfolio, project_detail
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
