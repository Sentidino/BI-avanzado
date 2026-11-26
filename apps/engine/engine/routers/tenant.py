"""Datos de un cliente: qué se copia de Odoo, exportarlo todo y borrarlo por completo."""

from typing import Any

from fastapi import APIRouter, HTTPException, status
from pydantic import BaseModel, ConfigDict, Field

from engine.routers.odoo import Db, TenantId
from engine.sync.spec import MODELS
from engine.tenant_data import TenantDataError, delete_tenant, export_tenant

router = APIRouter(tags=["cliente"])

FIELD_KINDS = {
    "text": "texto",
    "int": "número",
    "bool": "sí o no",
    "money": "importe",
    "number": "número",
    "date": "fecha",
    "datetime": "fecha y hora",
    "m2o": "referencia",
    "m2o_named": "referencia con nombre",
    "m2m": "lista de referencias",
    "json": "estructura",
}


@router.get("/odoo/models")
def copied_models() -> list[dict[str, Any]]:
    """Modelos y campos de Odoo que copia la app: la misma lista que usa la sincronización."""
    return [
        {
            "modelo": spec.model,
            "nombre": spec.label,
            "modulo": spec.module,
            "campos": [{"campo": f.name, "tipo": FIELD_KINDS[f.kind]} for f in spec.fields],
        }
        for spec in MODELS
    ]


@router.get("/tenant/export")
def export(tenant: TenantId, db: Db) -> dict[str, Any]:
    try:
        return export_tenant(db, tenant)
    except TenantDataError as exc:
        raise HTTPException(status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc


class DeleteIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    confirmacion: str = Field(min_length=1, max_length=200)


@router.post("/tenant/delete")
def delete(payload: DeleteIn, tenant: TenantId, db: Db) -> dict[str, Any]:
    try:
        deleted = delete_tenant(db, tenant, payload.confirmacion)
    except TenantDataError as exc:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, detail=str(exc)) from exc
    return {"borrado": True, "filas": deleted, "total": sum(deleted.values())}
