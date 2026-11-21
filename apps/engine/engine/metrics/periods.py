"""Periodos, tramos temporales y periodos de comparación."""

import calendar
from dataclasses import dataclass
from datetime import date, timedelta
from typing import Literal

Granularity = Literal["mes", "trimestre", "anio"]
Comparison = Literal["periodo_anterior", "anio_anterior", "acumulado_ejercicio", "presupuesto"]

MONTHS_PER_BUCKET: dict[Granularity, int] = {"mes": 1, "trimestre": 3, "anio": 12}


class PeriodError(ValueError):
    """El periodo o la comparación no se pueden resolver."""


def month_end(day: date) -> date:
    return day.replace(day=calendar.monthrange(day.year, day.month)[1])


def add_months(day: date, months: int) -> date:
    """Suma meses conservando el día, o el último día del mes si no existe."""
    index = day.year * 12 + day.month - 1 + months
    year, month = divmod(index, 12)
    return date(year, month + 1, min(day.day, calendar.monthrange(year, month + 1)[1]))


@dataclass(frozen=True)
class Period:
    start: date
    end: date  # incluido

    def __post_init__(self) -> None:
        if self.end < self.start:
            raise PeriodError("El periodo termina antes de empezar.")

    @property
    def days(self) -> int:
        return (self.end - self.start).days + 1

    @property
    def month_aligned(self) -> bool:
        """Empieza el día 1 y termina el último día de un mes."""
        return self.start.day == 1 and self.end == month_end(self.end)

    @property
    def months(self) -> int:
        return (self.end.year - self.start.year) * 12 + self.end.month - self.start.month + 1

    def shift_months(self, months: int) -> "Period":
        end = add_months(self.end, months)
        # Un periodo que acaba en fin de mes sigue acabando en fin de mes (28 feb -> 31 mar).
        if self.end == month_end(self.end):
            end = month_end(end)
        return Period(add_months(self.start, months), end)

    def to_dict(self) -> dict[str, str]:
        return {"desde": self.start.isoformat(), "hasta": self.end.isoformat()}


def bucket_start(day: date, granularity: Granularity) -> date:
    if granularity == "mes":
        return day.replace(day=1)
    if granularity == "trimestre":
        return date(day.year, (day.month - 1) // 3 * 3 + 1, 1)
    return date(day.year, 1, 1)


def buckets(period: Period, granularity: Granularity) -> list[Period]:
    """Tramos del periodo. El primero y el último se recortan a sus límites."""
    result = []
    start = bucket_start(period.start, granularity)
    while start <= period.end:
        following = add_months(start, MONTHS_PER_BUCKET[granularity])
        result.append(
            Period(max(start, period.start), min(following - timedelta(days=1), period.end))
        )
        start = following
    return result


def fiscal_year_start(day: date, start_month: int) -> date:
    year = day.year if day.month >= start_month else day.year - 1
    return date(year, start_month, 1)


def comparison_period(period: Period, comparison: Comparison, fiscal_start_month: int) -> Period:
    if comparison == "anio_anterior":
        return period.shift_months(-12)
    if comparison == "periodo_anterior":
        if period.month_aligned:
            return period.shift_months(-period.months)
        return Period(period.start - timedelta(days=period.days), period.start - timedelta(days=1))
    if comparison == "acumulado_ejercicio":
        return Period(fiscal_year_start(period.end, fiscal_start_month), period.end)
    raise PeriodError(
        "No hay presupuesto disponible: todavía no se sincronizan los presupuestos de Odoo."
    )


def comparison_shift_months(period: Period, comparison: Comparison) -> int:
    """Meses que separan un tramo del periodo de su tramo de comparación."""
    if comparison == "anio_anterior":
        return 12
    if comparison == "periodo_anterior" and period.month_aligned:
        return period.months
    raise PeriodError(
        "Con desglose temporal solo se puede comparar con el año anterior o con el periodo "
        "anterior de meses completos."
    )
