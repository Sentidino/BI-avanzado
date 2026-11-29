"""Clientes: buscador y, más adelante, su ficha."""

from datetime import date
from typing import Annotated, Any

from fastapi import APIRouter, HTTPException, Query

from engine.reports.clientes import MAX_LIMIT, client_detail, client_summary, search_clients
from engine.reports.clientes_ranking import MAX_ROWS, client_ranking
from engine.routers.odoo import Db, TenantId

router = APIRouter(prefix="/clientes", tags=["clientes"])


@router.get("/buscar")
def search(
    tenant: TenantId,
    db: Db,
    q: Annotated[str, Query(max_length=80)] = "",
    limite: Annotated[int, Query(ge=1, le=MAX_LIMIT)] = 10,
    comercial: Annotated[int | None, Query(ge=0)] = None,
    empresa: Annotated[int | None, Query(ge=0)] = None,
) -> dict[str, Any]:
    """Clientes con facturas de venta que encajan con el nombre o el NIF buscado."""
    return search_clients(db, tenant, q, limite, date.today(), comercial, company=empresa)


@router.get("/ranking")
def ranking(
    tenant: TenantId,
    db: Db,
    desde: date,
    hasta: date,
    empresa: Annotated[int | None, Query(ge=0)] = None,
    comercial: Annotated[int | None, Query(ge=0)] = None,
    limite: Annotated[int, Query(ge=1, le=MAX_ROWS)] = MAX_ROWS,
) -> dict[str, Any]:
    """Clientes de más a menos por facturación y por rentabilidad, con las suscripciones aparte."""
    if desde > hasta:
        raise HTTPException(status_code=422, detail="La fecha de inicio es posterior a la final.")
    return client_ranking(db, tenant, desde, hasta, empresa, comercial, limite)


@router.get("/{client_id}/resumen")
def summary(
    client_id: int,
    tenant: TenantId,
    db: Db,
    comercial: Annotated[int | None, Query(ge=0)] = None,
    empresa: Annotated[int | None, Query(ge=0)] = None,
) -> dict[str, Any]:
    """Cabecera de un cliente. 404 si no ha facturado o no está en el ámbito del usuario."""
    found = client_summary(db, tenant, client_id, date.today(), comercial, empresa)
    if found is None:
        raise HTTPException(status_code=404, detail="Ese cliente no existe o no tiene facturas.")
    return found


@router.get("/{client_id}/detalle")
def detail(
    client_id: int,
    tenant: TenantId,
    db: Db,
    desde: date,
    hasta: date,
    empresa: Annotated[int | None, Query(ge=0)] = None,
    comercial: Annotated[int | None, Query(ge=0)] = None,
) -> dict[str, Any]:
    """Productos, abonos, peso y posición y margen de un cliente. 404 si no está en su ámbito."""
    if desde > hasta:
        raise HTTPException(status_code=422, detail="La fecha de inicio es posterior a la final.")
    if client_summary(db, tenant, client_id, date.today(), comercial) is None:
        raise HTTPException(status_code=404, detail="Ese cliente no existe o no tiene facturas.")
    return client_detail(db, tenant, client_id, desde, hasta, empresa, comercial)
