"""Informes compuestos."""

from typing import Any

from fastapi import APIRouter, HTTPException, status

from engine.metrics.catalog import get_catalog
from engine.metrics.evaluator import QueryError
from engine.metrics.mapping import ensure_account_lines
from engine.metrics.periods import PeriodError
from engine.reports.cashflow import CashflowIn, CashflowReport
from engine.routers.odoo import Db, TenantId

router = APIRouter(prefix="/reports", tags=["informes"])


@router.post("/cash-flow")
def cash_flow(payload: CashflowIn, tenant: TenantId, db: Db) -> dict[str, Any]:
    """Informe de flujo de caja libre, con proyección por escenarios y decisiones."""
    catalog = get_catalog()
    # Las líneas de informe pueden haber cambiado con el catálogo: se ponen al día.
    ensure_account_lines(db, tenant, catalog)
    db.commit()
    try:
        return CashflowReport(db, tenant, catalog, payload).build()
    except (QueryError, PeriodError) as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail=str(exc)
        ) from exc
