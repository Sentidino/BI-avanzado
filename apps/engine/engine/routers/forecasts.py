"""Previsiones: lectura de lo ya calculado y recálculo a petición."""

from typing import Any

from fastapi import APIRouter

from engine.forecast import store
from engine.routers.odoo import Db, TenantId

router = APIRouter(prefix="/forecasts", tags=["previsiones"])


@router.get("")
def forecasts(tenant: TenantId, db: Db) -> dict[str, Any]:
    """Previsiones guardadas. No calcula nada: la pantalla no espera a los modelos."""
    return store.read(db, tenant)


@router.post("/recompute")
def recompute(tenant: TenantId, db: Db) -> dict[str, Any]:
    """Rehace las previsiones sin esperar a la siguiente sincronización."""
    count = store.recompute_all(db, tenant)
    db.commit()
    return {"calculadas": count, **store.read(db, tenant)}
