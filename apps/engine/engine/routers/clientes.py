"""Clientes: buscador y, más adelante, su ficha."""

from datetime import date
from typing import Annotated, Any

from fastapi import APIRouter, HTTPException, Query

from engine.reports.clientes import MAX_LIMIT, client_summary, search_clients
from engine.routers.odoo import Db, TenantId

router = APIRouter(prefix="/clientes", tags=["clientes"])


@router.get("/buscar")
def search(
    tenant: TenantId,
    db: Db,
    q: Annotated[str, Query(max_length=80)] = "",
    limite: Annotated[int, Query(ge=1, le=MAX_LIMIT)] = 10,
    comercial: Annotated[int | None, Query(ge=0)] = None,
) -> dict[str, Any]:
    """Clientes con facturas de venta que encajan con el nombre o el NIF buscado."""
    return search_clients(db, tenant, q, limite, date.today(), comercial)


@router.get("/{client_id}/resumen")
def summary(
    client_id: int,
    tenant: TenantId,
    db: Db,
    comercial: Annotated[int | None, Query(ge=0)] = None,
) -> dict[str, Any]:
    """Cabecera de un cliente. 404 si no ha facturado o no está en el ámbito del usuario."""
    found = client_summary(db, tenant, client_id, date.today(), comercial)
    if found is None:
        raise HTTPException(status_code=404, detail="Ese cliente no existe o no tiene facturas.")
    return found
