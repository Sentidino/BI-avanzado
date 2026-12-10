"""Previsiones: lectura de lo ya calculado y recálculo a petición."""

from typing import Annotated, Any

from fastapi import APIRouter, HTTPException, Query, status
from sqlalchemy import text

from engine.db import limit_statement_time
from engine.forecast import store
from engine.forecast.treasury import TreasuryForecast
from engine.metrics.catalog import get_catalog
from engine.routers.odoo import Db, TenantId

router = APIRouter(prefix="/forecasts", tags=["previsiones"])

# Con varias empresas en Odoo: la tesorería es la de esta empresa, no la suma de todas.
Company = Annotated[int | None, Query(gt=0)]


@router.get("")
def forecasts(tenant: TenantId, db: Db, empresa: Company = None) -> dict[str, Any]:
    """Previsiones guardadas. Las series no se recalculan: la pantalla no espera a los modelos.

    Con `empresa`, la tesorería a 13 semanas se calcula en el momento solo para esa empresa (no
    usa modelos estadísticos). Las series mensuales siguen siendo de todas las empresas.
    """
    saved = store.read(db, tenant)
    if empresa is None:
        return {**saved, "tesoreria_empresa": None}
    exists = db.execute(
        text(
            "SELECT EXISTS (SELECT 1 FROM mart.dim_empresa"
            " WHERE tenant_id = :t AND empresa_id = :e)"
        ),
        {"t": tenant, "e": empresa},
    ).scalar()
    if not exists:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Esa empresa no existe en la copia de Odoo de este cliente.",
        )
    limit_statement_time(db)
    treasury = TreasuryForecast(db, tenant, get_catalog(), company=empresa).build()
    return {**saved, "tesoreria": treasury, "tesoreria_empresa": empresa}


@router.post("/recompute")
def recompute(tenant: TenantId, db: Db) -> dict[str, Any]:
    """Rehace las previsiones sin esperar a la siguiente sincronización."""
    count = store.recompute_all(db, tenant)
    db.commit()
    return {"calculadas": count, **store.read(db, tenant)}
