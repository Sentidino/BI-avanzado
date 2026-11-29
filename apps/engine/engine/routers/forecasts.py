"""Previsiones: lectura de lo ya calculado y recálculo a petición."""

from typing import Annotated, Any

from fastapi import APIRouter, Query

from engine.forecast import store
from engine.routers.odoo import Db, TenantId

router = APIRouter(prefix="/forecasts", tags=["previsiones"])


@router.get("")
def forecasts(
    tenant: TenantId, db: Db, empresa: Annotated[int | None, Query(ge=0)] = None
) -> dict[str, Any]:
    """Previsiones guardadas de una empresa (sin ella, de todas). No calcula nada."""
    return store.read(db, tenant, empresa or 0)


@router.post("/recompute")
def recompute(
    tenant: TenantId, db: Db, empresa: Annotated[int | None, Query(ge=0)] = None
) -> dict[str, Any]:
    """Rehace las previsiones de todas las empresas sin esperar a la siguiente sincronización."""
    count = store.recompute_all(db, tenant)
    db.commit()
    return {"calculadas": count, **store.read(db, tenant, empresa or 0)}
