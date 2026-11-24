"""Catálogo, consulta de métricas y plan de cuentas."""

import re
from typing import Any

from fastapi import APIRouter, HTTPException, status
from pydantic import BaseModel
from sqlalchemy import text

from engine.metrics.catalog import get_catalog
from engine.metrics.custom import (
    CustomMetricError,
    CustomMetricIn,
    custom_ids,
    delete_custom,
    save_custom,
    tenant_catalog,
)
from engine.metrics.evaluator import Evaluator, QueryError
from engine.metrics.mapping import default_line, ensure_account_lines
from engine.metrics.query import QueryIn, run_query
from engine.metrics.sources import DIMENSION_LABELS
from engine.routers.odoo import Db, TenantId
from engine.templates import apply_metrics, get_templates

router = APIRouter(tags=["metricas"])


@router.get("/catalog")
def catalog(tenant: TenantId, db: Db) -> dict[str, Any]:
    """Catálogo de métricas con lo que admite cada una. Lo usan la interfaz y el asistente."""
    data = tenant_catalog(db, tenant)
    own = custom_ids(db, tenant)
    evaluator = Evaluator(db, tenant, data)
    return {
        "metricas": [
            {
                "id": metric.id,
                "nombre": metric.nombre,
                "descripcion": metric.descripcion,
                "categoria": metric.categoria,
                "unidad": metric.unidad,
                "sentido": metric.sentido,
                "formula": data.formula_text(metric.id),
                "dimensiones": sorted(evaluator.breakdown_dimensions(metric.id)),
                "filtros": sorted(evaluator.supported_dimensions(metric.id)),
                # Una foto actual no admite periodo, comparación ni evolución.
                "granularidad": []
                if evaluator.is_snapshot(metric.id)
                else ["mes", "trimestre", "anio"],
                "foto_actual": evaluator.is_snapshot(metric.id),
                "origen": sorted(evaluator.origins(metric.id)),
                # A medida: la ha definido el cliente, no viene con el producto.
                "propia": metric.id in own,
            }
            for metric in data.metricas.values()
        ],
        "dimensiones": [{"id": k, "nombre": v} for k, v in DIMENSION_LABELS.items()],
        "lineas": [line.model_dump() for line in data.lineas.values()],
    }


@router.post("/query")
def query(payload: QueryIn, tenant: TenantId, db: Db) -> dict[str, Any]:
    # Tras una actualización puede no existir aún la asignación de cuentas: se crea al vuelo.
    mapped = db.execute(
        text("SELECT 1 FROM account_lines WHERE tenant_id = :t LIMIT 1"), {"t": tenant}
    ).first()
    if mapped is None:
        ensure_account_lines(db, tenant, get_catalog())
        db.commit()
    try:
        return run_query(db, tenant, tenant_catalog(db, tenant), payload)
    except (QueryError, KeyError) as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail=str(exc)
        ) from exc


@router.get("/metrics/custom")
def list_custom(tenant: TenantId, db: Db) -> list[dict[str, Any]]:
    """Métricas a medida del cliente, con su definición para poder editarlas."""
    catalog = tenant_catalog(db, tenant)
    own = custom_ids(db, tenant)
    return [
        {
            **catalog.metric(metric_id).model_dump(mode="json"),
            "formula": catalog.formula_text(metric_id),
        }
        for metric_id in sorted(own)
        if metric_id in catalog.metricas
    ]


@router.put("/metrics/custom/{metric_id}")
def put_custom(metric_id: str, payload: CustomMetricIn, tenant: TenantId, db: Db) -> dict[str, Any]:
    if not re.fullmatch(r"[a-z][a-z0-9_]{1,59}", metric_id):
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="El identificador admite minúsculas, números y guion bajo, y empieza por letra.",
        )
    try:
        metric = save_custom(db, tenant, metric_id, payload)
    except CustomMetricError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail=str(exc)
        ) from exc
    db.commit()
    return metric.model_dump(mode="json")


@router.delete("/metrics/custom/{metric_id}")
def remove_custom(metric_id: str, tenant: TenantId, db: Db) -> dict[str, bool]:
    try:
        delete_custom(db, tenant, metric_id)
    except CustomMetricError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail=str(exc)
        ) from exc
    db.commit()
    return {"ok": True}


@router.get("/templates")
def list_templates() -> list[dict[str, Any]]:
    """Plantillas por sector, con sus informes y los nombres de sus métricas."""
    return [
        {
            "id": template.id,
            "nombre": template.nombre,
            "descripcion": template.descripcion,
            "metricas": [
                {"id": metric.id, "nombre": metric.nombre} for metric in template.metricas
            ],
            "informes": template.informes,
        }
        for template in get_templates().values()
    ]


@router.post("/templates/{template_id}/metrics")
def apply_template_metrics(template_id: str, tenant: TenantId, db: Db) -> dict[str, Any]:
    """Crea en el cliente las métricas de una plantilla. Los informes los guarda la interfaz."""
    template = get_templates().get(template_id)
    if template is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Esa plantilla no existe."
        )
    try:
        created = apply_metrics(db, tenant, template)
    except CustomMetricError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail=str(exc)
        ) from exc
    db.commit()
    return {"metricas": created}


class MappingIn(BaseModel):
    # None deja la cuenta sin línea: no entra en ningún informe.
    linea: str | None


def _accounts(db: Db, tenant: TenantId) -> dict[str, Any]:
    data = get_catalog()
    unassigned = ensure_account_lines(db, tenant, data)
    db.commit()
    rows = db.execute(
        text(
            "SELECT a.odoo_id, a.code, a.name, a.account_type, l.linea, l.origen, "
            "COALESCE(m.apuntes, 0) "
            "FROM raw.account_account a "
            "LEFT JOIN account_lines l ON l.tenant_id = a.tenant_id AND l.cuenta_id = a.odoo_id "
            "LEFT JOIN (SELECT tenant_id, cuenta_id, sum(apuntes) AS apuntes "
            "           FROM mart.agg_asientos_mes WHERE tenant_id = :t GROUP BY 1, 2) m "
            "       ON m.tenant_id = a.tenant_id AND m.cuenta_id = a.odoo_id "
            "WHERE a.tenant_id = :t ORDER BY a.code NULLS LAST, a.odoo_id"
        ),
        {"t": tenant},
    ).all()
    return {
        "sin_asignar": unassigned,
        "lineas": [line.model_dump() for line in data.lineas.values()],
        "cuentas": [
            {
                "id": account_id,
                "codigo": code,
                "nombre": name,
                "linea": line,
                "origen": origin,
                "linea_por_defecto": default_line(code, account_type, data),
                "apuntes": int(entries),
            }
            for account_id, code, name, account_type, line, origin, entries in rows
        ],
    }


@router.get("/mapping")
def get_mapping(tenant: TenantId, db: Db) -> dict[str, Any]:
    return _accounts(db, tenant)


@router.put("/mapping/{account_id}")
def set_mapping(account_id: int, payload: MappingIn, tenant: TenantId, db: Db) -> dict[str, Any]:
    if payload.linea is not None and payload.linea not in get_catalog().lineas:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail="Esa línea no existe."
        )
    exists = db.execute(
        text("SELECT 1 FROM raw.account_account WHERE tenant_id = :t AND odoo_id = :a"),
        {"t": tenant, "a": account_id},
    ).first()
    if exists is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Esa cuenta no existe.")
    db.execute(
        text(
            "INSERT INTO account_lines (tenant_id, cuenta_id, linea, origen) "
            "VALUES (:t, :a, :l, 'manual') ON CONFLICT (tenant_id, cuenta_id) DO UPDATE "
            "SET linea = EXCLUDED.linea, origen = 'manual', updated_at = now()"
        ),
        {"t": tenant, "a": account_id, "l": payload.linea},
    )
    db.commit()
    return _accounts(db, tenant)


@router.delete("/mapping/{account_id}")
def reset_mapping(account_id: int, tenant: TenantId, db: Db) -> dict[str, Any]:
    """Vuelve a la asignación por defecto."""
    db.execute(
        text("DELETE FROM account_lines WHERE tenant_id = :t AND cuenta_id = :a"),
        {"t": tenant, "a": account_id},
    )
    db.commit()
    return _accounts(db, tenant)
