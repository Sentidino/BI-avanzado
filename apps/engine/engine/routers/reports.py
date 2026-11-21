"""Informes compuestos."""

from typing import Any

from fastapi import APIRouter, HTTPException, status
from sqlalchemy import text

from engine.metrics.catalog import get_catalog
from engine.metrics.evaluator import QueryError
from engine.metrics.mapping import ensure_account_lines
from engine.metrics.periods import PeriodError
from engine.reports.cashflow import CashflowIn, CashflowReport
from engine.reports.detail import (
    DetailError,
    DimensionValuesIn,
    EntriesIn,
    InvoicesIn,
    PendingIn,
    dimension_values,
    entries,
    invoices,
    pending_summary,
)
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


@router.post("/entries")
def ledger_entries(payload: EntriesIn, tenant: TenantId, db: Db) -> dict[str, Any]:
    """Apuntes contables que componen una cifra, con enlace al asiento en Odoo."""
    try:
        return entries(db, tenant, get_catalog(), payload)
    except (DetailError, PeriodError) as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail=str(exc)
        ) from exc


@router.get("/companies")
def companies(tenant: TenantId, db: Db) -> list[dict[str, Any]]:
    """Empresas del cliente, para el filtro global."""
    rows = db.execute(
        text(
            "SELECT empresa_id, nombre, moneda FROM mart.dim_empresa "
            "WHERE tenant_id = :t ORDER BY nombre"
        ),
        {"t": tenant},
    )
    return [{"id": row[0], "nombre": row[1], "moneda": row[2]} for row in rows]


@router.post("/invoices")
def invoice_list(payload: InvoicesIn, tenant: TenantId, db: Db) -> dict[str, Any]:
    """Facturas de venta o de compra que componen una cifra, con enlace a Odoo."""
    try:
        return invoices(db, tenant, payload)
    except (DetailError, PeriodError) as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail=str(exc)
        ) from exc


@router.post("/dimension-values")
def dimension_value_search(payload: DimensionValuesIn, tenant: TenantId, db: Db) -> dict[str, Any]:
    """Busca por nombre los valores de una dimensión. Lo usa el asistente."""
    try:
        return dimension_values(db, tenant, get_catalog(), payload)
    except DetailError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail=str(exc)
        ) from exc


@router.post("/pending-invoices")
def pending_invoices(payload: PendingIn, tenant: TenantId, db: Db) -> dict[str, Any]:
    """Resumen de lo pendiente de cobro o de pago hoy: totales, antigüedad y contactos."""
    try:
        return pending_summary(db, tenant, payload)
    except DetailError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail=str(exc)
        ) from exc


@router.get("/salespeople")
def salespeople(tenant: TenantId, db: Db) -> list[dict[str, Any]]:
    """Comerciales que figuran en pedidos, facturas o fichas de cliente, para asignar carteras."""
    rows = db.execute(
        text(
            "SELECT comercial_id, max(comercial) FROM ("
            "  SELECT comercial_id, comercial FROM mart.fact_ventas WHERE tenant_id = :t"
            "  UNION ALL"
            "  SELECT comercial_id, comercial FROM mart.fact_facturas WHERE tenant_id = :t"
            "  UNION ALL"
            "  SELECT comercial_id, comercial FROM mart.dim_cliente WHERE tenant_id = :t"
            ") s WHERE comercial_id IS NOT NULL AND comercial IS NOT NULL "
            "GROUP BY comercial_id ORDER BY 2 LIMIT 200"
        ),
        {"t": tenant},
    )
    return [{"id": row[0], "nombre": row[1]} for row in rows]
