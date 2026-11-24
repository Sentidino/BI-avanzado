"""Métricas a medida de cada cliente.

Se guardan como datos, no como código: una fórmula (+ - * / y paréntesis) sobre métricas que ya
existen, o una métrica existente con filtros fijos. Se validan al guardar y otra vez al cargar
el catálogo, de modo que una definición rota nunca llega a ejecutarse.
"""

import logging
import uuid
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, ValidationError
from sqlalchemy import text
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session

from engine.metrics import formula
from engine.metrics.catalog import (
    FORMULA_VARIABLES,
    Catalog,
    Category,
    Direction,
    FilteredCalc,
    FormulaCalc,
    Metric,
    Unit,
    extend_catalog,
    get_catalog,
)
from engine.metrics.evaluator import Evaluator, QueryError
from engine.metrics.query import check_filter_values
from engine.models import CustomMetric

logger = logging.getLogger(__name__)

MAX_CUSTOM_METRICS = 100


class CustomMetricError(ValueError):
    """La definición no es válida. El mensaje es para el usuario."""


class CustomMetricIn(BaseModel):
    """Lo que se puede definir desde la app. No admite SQL ni fuentes de datos nuevas."""

    model_config = ConfigDict(extra="forbid")

    nombre: str = Field(min_length=2, max_length=80)
    descripcion: str = Field(default="", max_length=300)
    categoria: Category
    unidad: Unit
    sentido: Direction
    tipo: Literal["formula", "filtrada"]
    # Fórmula: nombres de métricas, números, + - * / y paréntesis.
    expresion: str | None = Field(default=None, max_length=300)
    # Filtrada: una métrica y los valores fijos de una o varias dimensiones.
    metrica: str | None = Field(default=None, max_length=60)
    filtros: dict[str, list[int | str]] = Field(default_factory=dict)


def _stored(db: Session, tenant_id: uuid.UUID) -> list[tuple[str, dict[str, Any]]]:
    rows = db.execute(
        text("SELECT metric_id, definition FROM custom_metrics WHERE tenant_id = :t ORDER BY 1"),
        {"t": tenant_id},
    ).all()
    return [(row[0], row[1]) for row in rows]


def tenant_catalog(db: Session, tenant_id: uuid.UUID) -> Catalog:
    """Catálogo común más las métricas a medida del cliente."""
    base = get_catalog()
    custom: list[Metric] = []
    for metric_id, definition in _stored(db, tenant_id):
        try:
            custom.append(Metric(**definition))
        except ValidationError:
            # Una definición antigua que ya no encaja se ignora: no tumba el catálogo.
            logger.warning("Métrica a medida no válida, se ignora: %s", metric_id)
    if not custom:
        return base
    try:
        return extend_catalog(base, custom)
    except ValueError:
        # Si una depende de algo que ya no existe, se cargan solo las que sí encajan.
        valid: list[Metric] = []
        for metric in custom:
            try:
                extend_catalog(base, [*valid, metric])
                valid.append(metric)
            except ValueError:
                logger.warning("Métrica a medida con dependencias rotas, se ignora: %s", metric.id)
        return extend_catalog(base, valid) if valid else base


def custom_ids(db: Session, tenant_id: uuid.UUID) -> set[str]:
    return {metric_id for metric_id, _definition in _stored(db, tenant_id)}


def _build(metric_id: str, payload: CustomMetricIn) -> Metric:
    common = {
        "id": metric_id,
        "nombre": payload.nombre.strip(),
        "descripcion": payload.descripcion.strip() or payload.nombre.strip(),
        "categoria": payload.categoria,
        "unidad": payload.unidad,
        "sentido": payload.sentido,
    }
    if payload.tipo == "formula":
        expression = (payload.expresion or "").strip()
        if not expression:
            raise CustomMetricError("Escribe la fórmula.")
        try:
            used = formula.names(expression)
        except formula.FormulaError as exc:
            raise CustomMetricError(str(exc)) from exc
        if not [name for name in used if name not in FORMULA_VARIABLES]:
            raise CustomMetricError("La fórmula tiene que usar al menos una métrica.")
        return Metric(**common, calculo=FormulaCalc(tipo="formula", expresion=expression))
    if not payload.metrica:
        raise CustomMetricError("Elige la métrica que se filtra.")
    if not payload.filtros:
        raise CustomMetricError("Indica al menos un filtro.")
    try:
        calc = FilteredCalc(
            tipo="filtrada",
            metrica=payload.metrica,
            filtros={dimension: tuple(values) for dimension, values in payload.filtros.items()},
        )
    except ValidationError as exc:
        raise CustomMetricError(exc.errors()[0]["msg"].removeprefix("Value error, ")) from exc
    return Metric(**common, calculo=calc)


def save_custom(
    db: Session, tenant_id: uuid.UUID, metric_id: str, payload: CustomMetricIn
) -> Metric:
    """Valida y guarda una métrica a medida. Lanza CustomMetricError con el motivo si no vale."""
    base = get_catalog()
    if metric_id in base.metricas:
        raise CustomMetricError(f"Ya existe una métrica «{metric_id}» en el catálogo común.")
    existing = custom_ids(db, tenant_id)
    if metric_id not in existing and len(existing) >= MAX_CUSTOM_METRICS:
        raise CustomMetricError(f"No se admiten más de {MAX_CUSTOM_METRICS} métricas a medida.")
    try:
        metric = _build(metric_id, payload)
    except ValidationError as exc:
        raise CustomMetricError(exc.errors()[0]["msg"]) from exc

    # Se valida contra el catálogo del cliente sin la versión anterior de esta misma métrica.
    current = tenant_catalog(db, tenant_id)
    others = [
        m for m in current.metricas.values() if m.id not in base.metricas and m.id != metric_id
    ]
    try:
        candidate = extend_catalog(base, [*others, metric])
    except ValueError as exc:
        raise CustomMetricError(str(exc)) from exc
    except KeyError as exc:
        raise CustomMetricError(str(exc.args[0])) from exc

    if payload.filtros:
        try:
            check_filter_values(payload.filtros)
        except QueryError as exc:
            raise CustomMetricError(str(exc)) from exc
    evaluator = Evaluator(db, tenant_id, candidate)
    calc = metric.calculo
    if isinstance(calc, FilteredCalc):
        allowed = evaluator.supported_dimensions(calc.metrica)
        for dimension in calc.filtros:
            if dimension not in allowed:
                name = candidate.metric(calc.metrica).nombre
                raise CustomMetricError(f"«{name}» no se puede filtrar por «{dimension}».")
    elif len(candidate.components(metric_id)) > 1 and evaluator.is_snapshot(metric_id):
        flows = [c for c in candidate.components(metric_id) if not evaluator.is_snapshot(c)]
        if flows:
            raise CustomMetricError(
                "La fórmula mezcla fotos de hoy (pendiente de cobro, inventario) con métricas "
                "de un periodo: el resultado no tendría sentido."
            )

    statement = insert(CustomMetric).values(
        tenant_id=tenant_id, metric_id=metric_id, definition=metric.model_dump(mode="json")
    )
    db.execute(
        statement.on_conflict_do_update(
            index_elements=["tenant_id", "metric_id"],
            set_={"definition": statement.excluded.definition, "updated_at": text("now()")},
        )
    )
    return metric


def delete_custom(db: Session, tenant_id: uuid.UUID, metric_id: str) -> None:
    """Borra una métrica a medida, salvo que otra métrica o algún informe la use."""
    catalog = tenant_catalog(db, tenant_id)
    if metric_id not in custom_ids(db, tenant_id):
        raise CustomMetricError("Esa métrica a medida no existe.")
    users = [m.nombre for m in catalog.metricas.values() if metric_id in catalog.components(m.id)]
    if users:
        raise CustomMetricError(f"No se puede borrar: la usa la métrica «{users[0]}».")
    reports = db.execute(
        text(
            "SELECT title FROM reports WHERE tenant_id = :t "
            "AND config::text LIKE :needle ORDER BY title LIMIT 1"
        ),
        {"t": tenant_id, "needle": f'%"{metric_id}"%'},
    ).scalar_one_or_none()
    if reports:
        raise CustomMetricError(f"No se puede borrar: la usa el informe «{reports}».")
    db.execute(
        text("DELETE FROM custom_metrics WHERE tenant_id = :t AND metric_id = :m"),
        {"t": tenant_id, "m": metric_id},
    )
