"""Evalúa métricas del catálogo sobre `mart`, siempre con Decimal.

Una métrica base (líneas contables o tabla de hechos) se resuelve con una consulta SQL
parametrizada. Una fórmula evalúa sus componentes con las mismas dimensiones y los combina
grupo a grupo: así un porcentaje se calcula siempre sobre totales, nunca promediando.
"""

import uuid
from collections import defaultdict
from dataclasses import dataclass, field
from datetime import date
from decimal import Decimal
from typing import Any

from sqlalchemy import text
from sqlalchemy.orm import Session

from engine.metrics import formula
from engine.metrics.catalog import (
    Catalog,
    ConcentrationCalc,
    FactCalc,
    FilteredCalc,
    FormulaCalc,
    LinesCalc,
)
from engine.metrics.periods import Granularity, Period, bucket_start, buckets
from engine.metrics.sources import AGING_LABELS, SOURCES, Source

Key = tuple[date | None, tuple[Any, ...]]
Values = dict[Key, Decimal | None]

_BUCKET_SQL: dict[Granularity, str] = {"mes": "month", "trimestre": "quarter", "anio": "year"}
_LEDGER_SOURCES = ("asientos_mes", "asientos")


class QueryError(ValueError):
    """La consulta pide algo que el catálogo no admite. El mensaje es para el usuario."""


@dataclass(frozen=True)
class Scope:
    """Sobre qué se evalúa: periodo, desglose y filtros."""

    period: Period
    dimensions: tuple[str, ...] = ()
    filters: tuple[tuple[str, tuple[Any, ...]], ...] = ()
    granularity: Granularity | None = None

    def bucket_periods(self) -> dict[date | None, Period]:
        if self.granularity is None:
            return {None: self.period}
        return {
            bucket_start(b.start, self.granularity): b
            for b in buckets(self.period, self.granularity)
        }


def _elapsed_days(period: Period) -> Decimal | None:
    """Días del periodo que ya han pasado.

    Un periodo que llega más allá de hoy («este año») solo tiene ventas hasta hoy: contar los
    días que faltan inflaría los plazos medios de cobro y de pago.
    """
    end = min(period.end, date.today())
    if end < period.start:
        return None
    return Decimal((end - period.start).days + 1)


@dataclass
class Evaluator:
    db: Session
    tenant_id: uuid.UUID
    catalog: Catalog
    # Consultas ejecutadas, para el desplegable «Cómo se ha calculado».
    queries: list[str] = field(default_factory=list)
    # Nombre de cada valor de dimensión visto: labels[dimension][id] = nombre.
    labels: dict[str, dict[Any, str]] = field(default_factory=lambda: defaultdict(dict))
    _cache: dict[tuple[str, Scope], Values] = field(default_factory=dict)
    # Respuestas ya calculadas sobre qué admite cada métrica: sin esto, las métricas que dependen
    # unas de otras se recorren una vez por camino.
    _memo: dict[tuple[str, str], Any] = field(default_factory=dict)

    # --- Qué admite cada métrica --------------------------------------------------------

    def supported_dimensions(self, metric_id: str) -> set[str]:
        key = ("supported_dimensions", metric_id)
        if key not in self._memo:
            self._memo[key] = frozenset(self._supported_dimensions(metric_id))
        return set(self._memo[key])

    def _supported_dimensions(self, metric_id: str) -> set[str]:
        calc = self.catalog.metric(metric_id).calculo
        if isinstance(calc, LinesCalc):
            return set(SOURCES["asientos"].dimensions)
        if isinstance(calc, FactCalc):
            return set(self._fact_source(metric_id, calc).dimensions)
        if isinstance(calc, ConcentrationCalc):
            return self.supported_dimensions(calc.metrica) - {calc.dimension}
        supported: set[str] | None = None
        for component in self.catalog.components(metric_id):
            dims = self.supported_dimensions(component)
            supported = dims if supported is None else supported & dims
        return supported or set()

    def breakdown_dimensions(self, metric_id: str) -> set[str]:
        key = ("breakdown_dimensions", metric_id)
        if key not in self._memo:
            self._memo[key] = frozenset(self._breakdown_dimensions(metric_id))
        return set(self._memo[key])

    def _breakdown_dimensions(self, metric_id: str) -> set[str]:
        """Dimensiones por las que se puede desglosar (no solo filtrar)."""
        calc = self.catalog.metric(metric_id).calculo
        if isinstance(calc, ConcentrationCalc):
            return set()  # es un único porcentaje: se puede filtrar, no repartir
        if isinstance(calc, FormulaCalc | FilteredCalc):
            result = self.supported_dimensions(metric_id)
            for component in self.catalog.components(metric_id):
                result &= self.breakdown_dimensions(component)
            return result
        return self.supported_dimensions(metric_id)

    def is_snapshot(self, metric_id: str) -> bool:
        key = ("is_snapshot", metric_id)
        if key not in self._memo:
            self._memo[key] = self._is_snapshot(metric_id)
        return bool(self._memo[key])

    def _is_snapshot(self, metric_id: str) -> bool:
        """True si alguna parte de la métrica es una foto actual, ajena al periodo."""
        calc = self.catalog.metric(metric_id).calculo
        if isinstance(calc, FactCalc):
            return calc.fecha is None
        return any(self.is_snapshot(c) for c in self.catalog.components(metric_id))

    def origins(self, metric_id: str) -> set[str]:
        key = ("origins", metric_id)
        if key not in self._memo:
            self._memo[key] = frozenset(self._origins(metric_id))
        return set(self._memo[key])

    def _origins(self, metric_id: str) -> set[str]:
        """Tablas de las que sale la métrica."""
        calc = self.catalog.metric(metric_id).calculo
        if isinstance(calc, LinesCalc):
            return {"contabilidad"}
        if isinstance(calc, FactCalc):
            return {calc.fuente}
        return set().union(*(self.origins(c) for c in self.catalog.components(metric_id)))

    def _fact_source(self, metric_id: str, calc: FactCalc) -> Source:
        if calc.fuente not in SOURCES or calc.fuente in _LEDGER_SOURCES:
            raise QueryError(f"La métrica «{metric_id}» usa una fuente desconocida: {calc.fuente}.")
        return SOURCES[calc.fuente]

    # --- Evaluación ---------------------------------------------------------------------

    def evaluate(self, metric_id: str, scope: Scope) -> Values:
        cached = self._cache.get((metric_id, scope))
        if cached is not None:
            return cached
        metric = self.catalog.metric(metric_id)
        calc = metric.calculo

        unsupported = ({d for d, _ in scope.filters} - self.supported_dimensions(metric_id)) | (
            set(scope.dimensions) - self.breakdown_dimensions(metric_id)
        )
        if unsupported:
            names = ", ".join(sorted(unsupported))
            raise QueryError(
                f"La métrica «{metric.nombre}» no se puede desglosar ni filtrar por: {names}."
            )
        if scope.granularity and self.is_snapshot(metric_id):
            raise QueryError(
                f"La métrica «{metric.nombre}» es una foto del momento actual y no tiene evolución."
            )

        if isinstance(calc, LinesCalc):
            values = self._lines(calc, scope)
        elif isinstance(calc, FactCalc):
            values = self._fact(metric_id, calc, scope)
        elif isinstance(calc, FormulaCalc):
            values = self._formula(metric_id, calc, scope)
        elif isinstance(calc, FilteredCalc):
            values = self._filtered(calc, scope)
        else:
            values = self._concentration(calc, scope)
        self._cache[(metric_id, scope)] = values
        return values

    def _formula(self, metric_id: str, calc: FormulaCalc, scope: Scope) -> Values:
        components = {c: self.evaluate(c, scope) for c in self.catalog.components(metric_id)}
        periods = scope.bucket_periods()
        keys = {key for values in components.values() for key in values}
        if not scope.dimensions:
            # Sin desglose siempre hay una fila por tramo, aunque no haya datos.
            keys |= {(bucket, ()) for bucket in periods}
        result: Values = {}
        for key in keys:

            def lookup(name: str, key: Key = key) -> Decimal | None:
                if name == "dias":
                    bucket = periods.get(key[0])
                    return _elapsed_days(bucket) if bucket else None
                # Un componente sin movimientos en este grupo vale cero.
                return components[name].get(key, Decimal(0))

            result[key] = formula.evaluate(calc.expresion, lookup)
        return result

    def _filtered(self, calc: FilteredCalc, scope: Scope) -> Values:
        """La métrica base con los filtros fijos de la definición, además de los de la consulta."""
        merged: dict[str, tuple[Any, ...]] = dict(scope.filters)
        for dimension, fixed in calc.filtros.items():
            asked = merged.get(dimension)
            # Si la consulta ya filtra por esa dimensión, vale lo que cumpla las dos cosas.
            merged[dimension] = (
                tuple(fixed) if asked is None else tuple(v for v in asked if v in fixed)
            )
            if not merged[dimension]:
                return {(bucket, ()): Decimal(0) for bucket in scope.bucket_periods()}
        inner = Scope(
            scope.period, scope.dimensions, tuple(sorted(merged.items())), scope.granularity
        )
        return self.evaluate(calc.metrica, inner)

    def _concentration(self, calc: ConcentrationCalc, scope: Scope) -> Values:
        inner = Scope(scope.period, (calc.dimension,), scope.filters, scope.granularity)
        by_bucket: dict[date | None, list[Decimal]] = defaultdict(list)
        for (bucket, _dims), value in self.evaluate(calc.metrica, inner).items():
            if value is not None:
                by_bucket[bucket].append(value)
        result: Values = {}
        for bucket in scope.bucket_periods():
            amounts = sorted(by_bucket.get(bucket, []), reverse=True)
            total = sum(amounts, Decimal(0))
            result[(bucket, ())] = (
                sum(amounts[: calc.n], Decimal(0)) / total * 100 if total > 0 else None
            )
        return result

    # --- Métricas base ------------------------------------------------------------------

    def _lines(self, calc: LinesCalc, scope: Scope) -> Values:
        used = {*scope.dimensions, *(d for d, _ in scope.filters)}
        monthly = SOURCES["asientos_mes"]
        aligned = scope.period.end == _month_end(scope.period.end) and (
            calc.naturaleza == "saldo" or scope.period.start.day == 1
        )
        source_name = "asientos_mes" if aligned and used <= set(monthly.dimensions) else "asientos"
        source = SOURCES[source_name]

        params: dict[str, Any] = {}
        cases = []
        for index, (line, sign) in enumerate(calc.lineas.items()):
            params[f"linea_{index}"] = line
            params[f"signo_{index}"] = sign
            cases.append(f"WHEN :linea_{index} THEN :signo_{index}")
        measure = f"COALESCE(SUM(f.saldo * CASE al.linea {' '.join(cases)} END), 0)"
        lines_in = ", ".join(f":linea_{i}" for i in range(len(calc.lineas)))
        where = [f"al.linea IN ({lines_in})"]
        date_sql = source.dates["fecha"]

        if calc.naturaleza == "saldo":
            # Saldo acumulado: todo lo anterior al final del periodo.
            where.append(f"{date_sql} <= :hasta")
            params["hasta"] = scope.period.end
            if scope.granularity is None:
                return self._run(
                    source, measure, where, params, scope, bucket_sql=None, joins=("lineas",)
                )
            raw = self._run(
                source, measure, where, params, scope,
                bucket_sql=f"date_trunc('month', {date_sql})::date", joins=("lineas",),
            )  # fmt: skip
            return _cumulative(raw, scope)

        where.append(f"{date_sql} BETWEEN :desde AND :hasta")
        params.update(desde=scope.period.start, hasta=scope.period.end)
        bucket_sql = (
            f"date_trunc('{_BUCKET_SQL[scope.granularity]}', {date_sql})::date"
            if scope.granularity
            else None
        )
        return self._run(
            source, measure, where, params, scope, bucket_sql=bucket_sql, joins=("lineas",)
        )

    def _fact(self, metric_id: str, calc: FactCalc, scope: Scope) -> Values:
        source = self._fact_source(metric_id, calc)
        params: dict[str, Any] = {}
        where: list[str] = []

        if calc.agregacion == "contar":
            measure = "COUNT(*)"
        else:
            column = source.measures.get(calc.campo or "")
            if column is None:
                raise QueryError(
                    f"La métrica «{metric_id}» usa un campo desconocido: {calc.campo}."
                )
            measure = (
                f"COUNT(DISTINCT {column})"
                if calc.agregacion == "contar_distintos"
                else f"COALESCE(SUM({column}), 0)"
            )

        for index, condition in enumerate(calc.filtros):
            if condition.campo not in source.filters:
                raise QueryError(
                    f"La métrica «{metric_id}» filtra por un campo desconocido: {condition.campo}."
                )
            where.append(f"{source.filters[condition.campo][0]} = :filtro_{index}")
            params[f"filtro_{index}"] = condition.valor

        bucket_sql = None
        if calc.fecha is not None:
            date_sql = source.dates.get(calc.fecha)
            if date_sql is None:
                raise QueryError(
                    f"La métrica «{metric_id}» usa una fecha desconocida: {calc.fecha}."
                )
            where.append(f"{date_sql} BETWEEN :desde AND :hasta")
            params.update(desde=scope.period.start, hasta=scope.period.end)
            if scope.granularity:
                bucket_sql = f"date_trunc('{_BUCKET_SQL[scope.granularity]}', {date_sql})::date"
        return self._run(source, measure, where, params, scope, bucket_sql=bucket_sql)

    def _run(
        self,
        source: Source,
        measure: str,
        where: list[str],
        params: dict[str, Any],
        scope: Scope,
        *,
        bucket_sql: str | None,
        joins: tuple[str, ...] = (),
    ) -> Values:
        """Compone y ejecuta la consulta. Solo usa fragmentos de `sources.py` y parámetros."""
        needed = list(joins)
        select: list[str] = []
        group: list[str] = []
        for dimension_id in scope.dimensions:
            dimension = source.dimensions[dimension_id]
            needed.extend(dimension.joins)
            select.extend([dimension.id_sql, dimension.label_sql])
            group.extend([dimension.id_sql, dimension.label_sql])
        if bucket_sql:
            select.append(bucket_sql)
            group.append(bucket_sql)

        conditions = ["f.tenant_id = :tenant", *where]
        params = {**params, "tenant": self.tenant_id}
        for index, (dimension_id, values) in enumerate(scope.filters):
            dimension = source.dimensions[dimension_id]
            needed.extend(dimension.joins)
            names = []
            for position, value in enumerate(values):
                name = f"dim_{index}_{position}"
                params[name] = value
                names.append(f":{name}")
            conditions.append(f"{dimension.id_sql} IN ({', '.join(names)})")

        join_sql = " ".join(source.joins[name] for name in dict.fromkeys(needed))
        sql = (
            f"SELECT {', '.join([*select, measure])} FROM {source.table} {join_sql} "  # noqa: S608
            f"WHERE {' AND '.join(conditions)}"
        )
        if group:
            sql += f" GROUP BY {', '.join(group)}"
        self.queries.append(" ".join(sql.split()))

        count = len(scope.dimensions)
        result: Values = {}
        for row in self.db.execute(text(sql), params):
            ids = tuple(row[i * 2] for i in range(count))
            for position, dimension_id in enumerate(scope.dimensions):
                self.labels[dimension_id][ids[position]] = self._label(
                    dimension_id, row[position * 2 + 1]
                )
            bucket = row[count * 2] if bucket_sql else None
            value = row[-1]
            result[(bucket, ids)] = value if isinstance(value, Decimal) else Decimal(value)
        if not scope.dimensions and not bucket_sql and not result:
            result[(None, ())] = Decimal(0)
        return result

    def _label(self, dimension_id: str, raw: Any) -> str:
        if dimension_id == "linea":
            line = self.catalog.lineas.get(str(raw))
            return line.nombre if line else str(raw)
        if dimension_id == "antiguedad":
            return AGING_LABELS.get(str(raw), str(raw))
        return str(raw)


def _month_end(day: date) -> date:
    from engine.metrics.periods import month_end

    return month_end(day)


def _cumulative(monthly: Values, scope: Scope) -> Values:
    """Saldo a fin de cada tramo: suma de todos los movimientos hasta ese momento."""
    series: dict[tuple[Any, ...], list[tuple[date, Decimal]]] = defaultdict(list)
    for (month, dims), value in monthly.items():
        if month is not None and value is not None:
            series[dims].append((month, value))
    if not series and not scope.dimensions:
        series[()] = []  # sin desglose siempre hay un valor por tramo, aunque sea cero
    result: Values = {}
    for dims, points in series.items():
        for bucket, period in scope.bucket_periods().items():
            result[(bucket, dims)] = sum(
                (value for month, value in points if month <= period.end), Decimal(0)
            )
    return result
