"""Sentidiño BI+: auditoría, diagnóstico y escenarios. De momento, solo el catálogo de controles."""

from typing import Any

from fastapi import APIRouter

from engine.bi_plus.controls import controls_view, data_cut
from engine.routers.odoo import Db, TenantId

router = APIRouter(prefix="/bi-plus", tags=["bi-plus"])


@router.get("/controles")
def controls(tenant: TenantId, db: Db) -> dict[str, Any]:
    """Catálogo de controles con qué datos necesita cada uno, y el corte de datos del cliente.
    Ningún control está implementado todavía."""
    return {**controls_view(), "corte": data_cut(db, tenant)}
