"""Previsiones guardadas: se calculan tras cada sincronización y las pantallas solo las leen.

Los modelos (statsmodels) se importan al calcular, no al arrancar: así el resto de rutas del
motor no pagan su tiempo de carga.
"""

import time
import uuid
from typing import Any

from sqlalchemy import text
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session

from engine.metrics.catalog import get_catalog
from engine.metrics.mapping import ensure_account_lines
from engine.models import StoredForecast

# [tipo, clave, etiqueta, empresa]. La empresa es la de Odoo, y 0 todas juntas. Las tareas de una
# sincronización empezada antes de existir la empresa llevan tres elementos: cuentan como 0.
Task = list[Any]


def companies(db: Session, tenant_id: uuid.UUID) -> list[int]:
    """Empresas de Odoo del cliente, de menor a mayor identificador."""
    rows = db.execute(
        text("SELECT empresa_id FROM mart.dim_empresa WHERE tenant_id = :t ORDER BY empresa_id"),
        {"t": tenant_id},
    )
    return [int(row[0]) for row in rows]


def scopes(db: Session, tenant_id: uuid.UUID) -> list[int]:
    """Qué previsiones se calculan: la de todas las empresas y, si hay varias, la de cada una.

    Con una sola empresa «todas» y «la empresa» son lo mismo: no se calcula dos veces.
    """
    found = companies(db, tenant_id)
    return [0, *found] if len(found) > 1 else [0]


def _company(task: Task) -> int:
    return int(task[3]) if len(task) > 3 else 0


def plan(db: Session, tenant_id: uuid.UUID) -> list[Task]:
    """Lista de previsiones que hay que calcular, en el orden en que se muestran."""
    from engine.forecast.series import SERIES, SeriesBuilder

    catalog = get_catalog()
    ensure_account_lines(db, tenant_id, catalog)
    tasks: list[Task] = []
    for company in scopes(db, tenant_id):
        tasks += [["serie", spec.id, spec.name, company] for spec in SERIES]
        # Las familias que más venden son las de cada empresa, no las del conjunto.
        builder = SeriesBuilder(db, tenant_id, catalog, company=company)
        tasks += [["serie", f"familia:{key}", label, company] for key, label in builder.families()]
        tasks.append(["tesoreria", "13_semanas", "Tesorería a 13 semanas", company])
    return tasks


def compute(db: Session, tenant_id: uuid.UUID, task: Task, position: int) -> dict[str, Any]:
    from engine.forecast.series import SERIES_BY_ID, SeriesBuilder
    from engine.forecast.treasury import TreasuryForecast

    kind, key, label = task[:3]
    company = _company(task)
    catalog = get_catalog()
    started = time.monotonic()
    if kind == "tesoreria":
        payload = TreasuryForecast(db, tenant_id, catalog, company=company).build()
    elif key.startswith("familia:"):
        builder = SeriesBuilder(db, tenant_id, catalog, company=company)
        payload = builder.build_family(int(key.split(":")[1]), label)
    else:
        payload = SeriesBuilder(db, tenant_id, catalog, company=company).build(SERIES_BY_ID[key])
    values = {
        "tenant_id": tenant_id,
        "company_id": company,
        "kind": kind,
        "key": key,
        "position": position,
        "payload": payload,
        "duration_ms": int((time.monotonic() - started) * 1000),
    }
    statement = insert(StoredForecast).values(**values)
    db.execute(
        statement.on_conflict_do_update(
            index_elements=["tenant_id", "company_id", "kind", "key"],
            set_={
                "position": statement.excluded.position,
                "payload": statement.excluded.payload,
                "duration_ms": statement.excluded.duration_ms,
                "computed_at": text("now()"),
            },
        )
    )
    return payload


def clear_stale(db: Session, tenant_id: uuid.UUID, tasks: list[Task]) -> None:
    """Quita las previsiones que ya no tocan (por ejemplo, una familia que dejó de venderse)."""
    keep = {(_company(task), task[0], task[1]) for task in tasks}
    rows = db.execute(
        text("SELECT company_id, kind, key FROM forecasts WHERE tenant_id = :t"),
        {"t": tenant_id},
    ).all()
    for company, kind, key in rows:
        if (company, kind, key) not in keep:
            db.execute(
                text(
                    "DELETE FROM forecasts WHERE tenant_id = :t AND company_id = :e"
                    " AND kind = :k AND key = :c"
                ),
                {"t": tenant_id, "e": company, "k": kind, "c": key},
            )


def recompute_all(db: Session, tenant_id: uuid.UUID) -> int:
    """Rehace todas las previsiones de una vez. Lo usan el recálculo manual y las pruebas."""
    tasks = plan(db, tenant_id)
    for position, task in enumerate(tasks):
        compute(db, tenant_id, task, position)
    clear_stale(db, tenant_id, tasks)
    return len(tasks)


def read(db: Session, tenant_id: uuid.UUID, company: int = 0) -> dict[str, Any]:
    """Previsiones guardadas de una empresa (0, todas). Una empresa sin calcular sale vacía."""
    rows = db.execute(
        text(
            "SELECT kind, key, payload, computed_at FROM forecasts "
            "WHERE tenant_id = :t AND company_id = :company ORDER BY position, key"
        ),
        {"t": tenant_id, "company": company},
    ).all()
    series = [payload for kind, _key, payload, _at in rows if kind == "serie"]
    treasury = next((payload for kind, _key, payload, _at in rows if kind == "tesoreria"), None)
    computed = [at for _kind, _key, _payload, at in rows]
    return {
        "empresa_id": company,
        "calculado": min(computed).isoformat() if computed else None,
        "series": series,
        "tesoreria": treasury,
    }
