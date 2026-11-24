"""Punto único de consulta: de una petición validada a filas con metadatos.

Los importes salen como texto decimal. El redondeo es cosa de la presentación.
"""

import uuid
from collections.abc import Mapping, Sequence
from datetime import date
from decimal import Decimal
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator
from sqlalchemy import text
from sqlalchemy.orm import Session

from engine.db import limit_statement_time
from engine.metrics.catalog import Catalog
from engine.metrics.evaluator import Evaluator, Key, QueryError, Scope, Values
from engine.metrics.periods import (
    MONTHS_PER_BUCKET,
    Comparison,
    Granularity,
    Period,
    PeriodError,
    add_months,
    comparison_period,
    comparison_shift_months,
)
from engine.metrics.sources import DIMENSION_LABELS, SOURCES

MAX_METRICS = 25
MAX_DIMENSIONS = 3
MAX_ROWS = 5000
# Los cocientes pueden tener infinitos decimales: se sirven con 10, de sobra para presentar.
OUTPUT_QUANTUM = Decimal("0.0000000001")


MIN_YEAR = 1990
MAX_YEARS_AHEAD = 10
# Tramos de una serie temporal: veinte años mes a mes.
MAX_BUCKETS = 240


class PeriodIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    desde: date
    hasta: date

    @model_validator(mode="after")
    def _within_bounds(self) -> "PeriodIn":
        """Fechas con sentido contable: evita rangos de milenios y desbordamientos de fecha."""
        latest = date.today().year + MAX_YEARS_AHEAD
        if not (MIN_YEAR <= self.desde.year <= latest and MIN_YEAR <= self.hasta.year <= latest):
            raise ValueError(f"El periodo debe estar entre {MIN_YEAR} y {latest}.")
        return self


class OrderIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    por: str
    sentido: Literal["asc", "desc"] = "desc"


class QueryIn(BaseModel):
    """Lo único que se puede pedir al motor. No se acepta SQL."""

    model_config = ConfigDict(extra="forbid")

    metricas: list[str] = Field(min_length=1, max_length=MAX_METRICS)
    dimensiones: list[str] = Field(default_factory=list, max_length=MAX_DIMENSIONS)
    filtros: dict[str, list[int | str]] = Field(default_factory=dict)
    periodo: PeriodIn
    comparacion: Comparison | None = None
    granularidad: Granularity | None = None
    orden: OrderIn | None = None
    limite: int | None = Field(default=None, gt=0, le=MAX_ROWS)

    @model_validator(mode="after")
    def _check(self) -> "QueryIn":
        if len(set(self.metricas)) != len(self.metricas):
            raise ValueError("Hay métricas repetidas.")
        if len(set(self.dimensiones)) != len(self.dimensiones):
            raise ValueError("Hay dimensiones repetidas.")
        for values in self.filtros.values():
            if not values or len(values) > 500:
                raise ValueError("Cada filtro debe tener entre 1 y 500 valores.")
        return self


def _text(value: Decimal | None) -> str | None:
    if value is None:
        return None
    rounded = value.quantize(OUTPUT_QUANTUM)
    # Sin ceros de relleno ni notación científica.
    plain = format(rounded, "f")
    return plain.rstrip("0").rstrip(".") if "." in plain else plain


def _variation(value: Decimal | None, base: Decimal | None) -> dict[str, str | None]:
    if value is None or base is None:
        return {"absoluta": None, "porcentaje": None}
    difference = value - base
    # Sobre el valor absoluto: pasar de -100 a -50 es una mejora del 50 %, no un -50 %.
    percentage = difference / abs(base) * 100 if base != 0 else None
    return {"absoluta": _text(difference), "porcentaje": _text(percentage)}


def _fiscal_start_month(db: Session, tenant_id: uuid.UUID) -> int:
    month = db.execute(
        text("SELECT fiscal_year_start_month FROM tenants WHERE id = :t"), {"t": tenant_id}
    ).scalar_one_or_none()
    return int(month or 1)


def _data_status(db: Session, tenant_id: uuid.UUID) -> tuple[str | None, bool]:
    last = db.execute(
        text(
            "SELECT max(finished_at) FROM sync_runs "
            "WHERE tenant_id = :t AND status IN ('correcta', 'con_avisos')"
        ),
        {"t": tenant_id},
    ).scalar_one_or_none()
    failed = db.execute(
        text("SELECT count(*) FROM reconciliations WHERE tenant_id = :t AND NOT ok"),
        {"t": tenant_id},
    ).scalar_one()
    return (last.isoformat() if last else None, failed == 0)


def check_filter_values(filters: Mapping[str, Sequence[Any]]) -> None:
    """Cada valor de un filtro debe ser del tipo de su dimensión: número o texto corto."""
    for dimension, values in filters.items():
        kinds = {
            source.dimensions[dimension].kind
            for source in SOURCES.values()
            if dimension in source.dimensions
        }
        for value in values:
            ok = (
                isinstance(value, int) and not isinstance(value, bool)
                if kinds == {"int"}
                else isinstance(value, str) and len(value) <= 120
                if kinds == {"text"}
                else True
            )
            if not ok:
                raise QueryError(f"El filtro «{dimension}» tiene un valor de tipo incorrecto.")


def run_query(
    db: Session, tenant_id: uuid.UUID, catalog: Catalog, request: QueryIn
) -> dict[str, Any]:
    for metric_id in request.metricas:
        if metric_id not in catalog.metricas:
            raise QueryError(f"La métrica «{metric_id}» no existe en el catálogo.")
    for dimension in {*request.dimensiones, *request.filtros}:
        if dimension not in DIMENSION_LABELS:
            raise QueryError(f"La dimensión «{dimension}» no existe.")
    if request.orden and request.orden.por not in request.metricas:
        raise QueryError("Solo se puede ordenar por una de las métricas pedidas.")

    try:
        period = Period(request.periodo.desde, request.periodo.hasta)
    except PeriodError as exc:
        raise QueryError(str(exc)) from exc
    if request.granularidad:
        months = (period.end.year - period.start.year) * 12 + period.end.month - period.start.month
        if months // MONTHS_PER_BUCKET[request.granularidad] + 1 > MAX_BUCKETS:
            raise QueryError(
                f"El periodo es demasiado largo para ese detalle: máximo {MAX_BUCKETS} tramos."
            )
    check_filter_values(request.filtros)
    limit_statement_time(db)
    filters = tuple(sorted((d, tuple(v)) for d, v in request.filtros.items()))
    scope = Scope(period, tuple(request.dimensiones), filters, request.granularidad)
    evaluator = Evaluator(db, tenant_id, catalog)

    values: dict[str, Values] = {m: evaluator.evaluate(m, scope) for m in request.metricas}

    # --- Comparación ----------------------------------------------------------------------
    compared: dict[str, Values] = {}
    compared_period: Period | None = None
    if request.comparacion:
        try:
            compared_period = comparison_period(
                period, request.comparacion, _fiscal_start_month(db, tenant_id)
            )
            shift = (
                comparison_shift_months(period, request.comparacion) if request.granularidad else 0
            )
        except PeriodError as exc:
            raise QueryError(str(exc)) from exc
        other = Scope(compared_period, scope.dimensions, scope.filters, scope.granularity)
        for metric_id in request.metricas:
            if evaluator.is_snapshot(metric_id):
                continue  # una foto actual no tiene periodo con el que comparar
            compared[metric_id] = {
                # Cada tramo de comparación se alinea con su tramo del periodo.
                (add_months(bucket, shift) if bucket else None, dims): value
                for (bucket, dims), value in evaluator.evaluate(metric_id, other).items()
            }

    # --- Filas ----------------------------------------------------------------------------
    keys: set[Key] = {key for result in values.values() for key in result}
    keys |= {key for result in compared.values() for key in result}
    if request.granularidad:
        # Solo los tramos del periodo pedido: la comparación no añade tramos propios.
        valid = set(scope.bucket_periods())
        keys = {key for key in keys if key[0] in valid}
        if not request.dimensiones:
            # Una evolución muestra todos sus tramos, también los que no tienen movimientos.
            keys |= {(bucket, ()) for bucket in valid}

    def label(dimension: str, identifier: Any) -> str:
        return evaluator.labels[dimension].get(identifier, "Sin asignar")

    rows = []
    for bucket, dims in keys:
        row: dict[str, Any] = {
            "periodo": bucket.isoformat() if bucket else None,
            "dimensiones": {
                name: {"id": identifier, "nombre": label(name, identifier)}
                for name, identifier in zip(request.dimensiones, dims, strict=True)
            },
            "valores": {},
        }
        if request.comparacion:
            row["comparacion"] = {}
            row["variacion"] = {}
        raw: dict[str, Decimal | None] = {}
        for metric_id in request.metricas:
            # Sin fila para este grupo, una métrica aditiva vale cero.
            value = values[metric_id].get((bucket, dims), Decimal(0))
            raw[metric_id] = value
            row["valores"][metric_id] = _text(value)
            if request.comparacion:
                base = (
                    compared[metric_id].get((bucket, dims), Decimal(0))
                    if metric_id in compared
                    else None
                )
                row["comparacion"][metric_id] = _text(base)
                row["variacion"][metric_id] = _variation(value, base)
        row["_orden"] = raw
        rows.append(row)

    def sort_key(row: dict[str, Any]) -> tuple[Any, ...]:
        names = tuple(str(d["nombre"]).casefold() for d in row["dimensiones"].values())
        if request.orden:
            value = row["_orden"][request.orden.por]
            missing = value is None
            amount = value or Decimal(0)
            return (
                row["periodo"] or "",
                missing,
                -amount if request.orden.sentido == "desc" else amount,
                names,
            )
        return (row["periodo"] or "", names)

    rows.sort(key=sort_key)
    truncated = len(rows) > (request.limite or MAX_ROWS)
    rows = rows[: request.limite or MAX_ROWS]
    for row in rows:
        del row["_orden"]

    last_sync, reliable = _data_status(db, tenant_id)
    return {
        "filas": rows,
        "metadatos": {
            "metricas": {
                m: {
                    "nombre": catalog.metric(m).nombre,
                    "unidad": catalog.metric(m).unidad,
                    "sentido": catalog.metric(m).sentido,
                    "formula": catalog.formula_text(m),
                    "foto_actual": evaluator.is_snapshot(m),
                }
                for m in request.metricas
            },
            "dimensiones": {d: DIMENSION_LABELS[d] for d in request.dimensiones},
            "periodo": period.to_dict(),
            "comparacion": request.comparacion,
            "periodo_comparacion": compared_period.to_dict() if compared_period else None,
            "granularidad": request.granularidad,
            "ultima_sincronizacion": last_sync,
            "fiable": reliable,
            "truncado": truncated,
            "consultas": evaluator.queries,
        },
    }
