"""Previsiones guardadas: se calculan tras cada sincronización y las pantallas solo las leen.

Los modelos (statsmodels) se importan al calcular, no al arrancar: así el resto de rutas del
motor no pagan su tiempo de carga.
"""

import logging
import time
import uuid
from typing import Any

from sqlalchemy import text
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session

from engine.metrics.catalog import get_catalog
from engine.metrics.mapping import ensure_account_lines
from engine.models import StoredForecast

logger = logging.getLogger(__name__)

Task = list[Any]  # [tipo, clave, etiqueta]


def plan(db: Session, tenant_id: uuid.UUID) -> list[Task]:
    """Lista de previsiones que hay que calcular, en el orden en que se muestran."""
    from engine.forecast.series import SERIES, SeriesBuilder

    catalog = get_catalog()
    ensure_account_lines(db, tenant_id, catalog)
    tasks: list[Task] = [["serie", spec.id, spec.name] for spec in SERIES]
    builder = SeriesBuilder(db, tenant_id, catalog)
    tasks += [["serie", f"familia:{key}", label] for key, label in builder.families()]
    tasks.append(["tesoreria", "13_semanas", "Tesorería a 13 semanas"])
    return tasks


def compute(db: Session, tenant_id: uuid.UUID, task: Task, position: int) -> dict[str, Any]:
    from engine.forecast.series import SERIES_BY_ID, SeriesBuilder
    from engine.forecast.treasury import TreasuryForecast

    kind, key, label = task
    catalog = get_catalog()
    started = time.monotonic()
    if kind == "tesoreria":
        payload = TreasuryForecast(db, tenant_id, catalog).build()
    elif key.startswith("familia:"):
        payload = SeriesBuilder(db, tenant_id, catalog).build_family(int(key.split(":")[1]), label)
    else:
        payload = SeriesBuilder(db, tenant_id, catalog).build(SERIES_BY_ID[key])
    values = {
        "tenant_id": tenant_id,
        "kind": kind,
        "key": key,
        "position": position,
        "payload": payload,
        "duration_ms": int((time.monotonic() - started) * 1000),
    }
    statement = insert(StoredForecast).values(**values)
    db.execute(
        statement.on_conflict_do_update(
            index_elements=["tenant_id", "kind", "key"],
            set_={
                "position": statement.excluded.position,
                "payload": statement.excluded.payload,
                "duration_ms": statement.excluded.duration_ms,
                "computed_at": text("now()"),
            },
        )
    )
    _record_issue(db, tenant_id, kind, key, payload)
    return payload


def _record_issue(
    db: Session, tenant_id: uuid.UUID, kind: str, key: str, payload: dict[str, Any]
) -> None:
    """Guarda la previsión emitida para medir después su acierto. Si falla, la previsión sigue."""
    from engine.af2 import emisiones

    try:
        with db.begin_nested():
            emisiones.record(db, tenant_id, kind, key, payload)
    except Exception:
        logger.exception("No se ha podido guardar la emisión de la previsión %s/%s", kind, key)


def clear_stale(db: Session, tenant_id: uuid.UUID, tasks: list[Task]) -> None:
    """Quita las previsiones que ya no tocan (por ejemplo, una familia que dejó de venderse)."""
    keep = {(kind, key) for kind, key, _label in tasks}
    rows = db.execute(
        text("SELECT kind, key FROM forecasts WHERE tenant_id = :t"), {"t": tenant_id}
    ).all()
    for kind, key in rows:
        if (kind, key) not in keep:
            db.execute(
                text("DELETE FROM forecasts WHERE tenant_id = :t AND kind = :k AND key = :c"),
                {"t": tenant_id, "k": kind, "c": key},
            )


def recompute_all(db: Session, tenant_id: uuid.UUID) -> int:
    """Rehace todas las previsiones de una vez. Lo usan el recálculo manual y las pruebas."""
    tasks = plan(db, tenant_id)
    for position, task in enumerate(tasks):
        compute(db, tenant_id, task, position)
    clear_stale(db, tenant_id, tasks)
    return len(tasks)


def read(db: Session, tenant_id: uuid.UUID) -> dict[str, Any]:
    rows = db.execute(
        text(
            "SELECT kind, key, payload, computed_at FROM forecasts "
            "WHERE tenant_id = :t ORDER BY position, key"
        ),
        {"t": tenant_id},
    ).all()
    series = [payload for kind, _key, payload, _at in rows if kind == "serie"]
    treasury = next((payload for kind, _key, payload, _at in rows if kind == "tesoreria"), None)
    computed = [at for _kind, _key, _payload, at in rows]
    return {
        "calculado": min(computed).isoformat() if computed else None,
        "series": series,
        "tesoreria": treasury,
    }
