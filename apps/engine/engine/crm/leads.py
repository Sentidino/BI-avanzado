"""Piezas comunes de los informes «Previsión de cierre», «Ganadas y perdidas», «Origen» y
«Velocidad» (paneles del CRM de la primera versión de Sentidiño BI).

Todo se calcula sobre la copia de PostgreSQL, nunca sobre Odoo en vivo. Los importes son
`Decimal`; las medianas de días y horas son números normales porque no son dinero.
"""

from collections.abc import Sequence
from datetime import date, timedelta
from decimal import Decimal
from statistics import median

NO_SOURCE = "Sin origen registrado"
ZERO = Decimal(0)


def quantile(values: Sequence[float], q: float) -> float | None:
    """Cuantil con interpolación lineal. None sin valores."""
    data = sorted(values)
    if not data:
        return None
    position = (len(data) - 1) * q
    low = int(position)
    high = min(low + 1, len(data) - 1)
    return data[low] + (data[high] - data[low]) * (position - low)


def box_stats(values: Sequence[float], digits: int = 1) -> dict[str, float | int | None]:
    """Resumen de una distribución para un diagrama de caja: n, mínimo, cuartiles y máximo.

    Sin valores solo se sabe que n es 0: el resto es None («No evaluable»), nunca ceros inventados.
    """
    data = sorted(float(v) for v in values)
    if not data:
        return {"n": 0, "minimo": None, "q1": None, "mediana": None, "q3": None, "maximo": None}

    def at(q: float) -> float:
        value = quantile(data, q)  # con datos nunca es None
        return round(data[0] if value is None else value, digits)

    return {
        "n": len(data),
        "minimo": round(data[0], digits),
        "q1": at(0.25),
        "mediana": at(0.5),
        "q3": at(0.75),
        "maximo": round(data[-1], digits),
    }


def med(values: Sequence[float]) -> float | None:
    """Mediana redondeada a un decimal. None sin valores."""
    return round(float(median(values)), 1) if values else None


def mean_decimal(values: Sequence[Decimal | int]) -> Decimal | None:
    return sum((Decimal(v) for v in values), ZERO) / len(values) if values else None


def previous_period(start: date, end: date) -> tuple[date, date]:
    """El periodo inmediatamente anterior, con los mismos días."""
    days = (end - start).days + 1
    prev_end = start - timedelta(days=1)
    return prev_end - timedelta(days=days - 1), prev_end


def money_median(values: list[Decimal]) -> Decimal | None:
    return median(values) if values else None


def cycle_days(created: date | None, closed: date | None) -> int | None:
    if created is None or closed is None:
        return None
    return max(0, (closed - created).days)


# Primera respuesta: horas desde que se crea la consulta hasta el primer mensaje de la parte
# comercial que no sea una nota interna. Se mide en horas naturales, no laborables (el informe de
# primera atención usa minutos laborables). Sin mensajes sincronizados no hay dato: None.
FIRST_RESPONSE_SQL = (
    "(SELECT extract(epoch FROM (min(m.fecha) - l.create_date)) / 3600.0 "
    "   FROM mart.fact_mensajes m "
    "  WHERE m.tenant_id = o.tenant_id AND m.oportunidad_id = o.oportunidad_id "
    "    AND m.parte = 'comercial' AND NOT m.interna AND m.fecha >= l.create_date)"
)


def es_number(value: float | None, suffix: str = "") -> str | None:
    """Número con coma decimal («12,5 h»), sin «,0» sobrante. None se queda en None."""
    if value is None:
        return None
    body = f"{value:.1f}".replace(".", ",")
    body = body[:-2] if body.endswith(",0") else body
    return f"{body}{suffix}"
