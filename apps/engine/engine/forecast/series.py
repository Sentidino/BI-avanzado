"""Series mensuales que se prevén y cómo se montan a partir del catálogo de métricas.

La historia son meses completos y seguidos: el mes en curso se deja fuera del modelo porque
está a medias, y se devuelve aparte con lo que lleva contabilizado.
"""

import uuid
from dataclasses import dataclass
from datetime import date, timedelta
from decimal import Decimal
from typing import Any

from sqlalchemy import text
from sqlalchemy.orm import Session

from engine.forecast.stats import HORIZON, Forecast, forecast_series
from engine.metrics.catalog import Catalog
from engine.metrics.evaluator import Evaluator, Scope
from engine.metrics.periods import Period, add_months, buckets, fiscal_year_start, month_end

ZERO = Decimal(0)
CENT = Decimal("0.01")
MAX_HISTORY_MONTHS = 60
MAX_FAMILIES = 6
FAMILY_METRIC = "importe_pedidos"
FAMILY_DIMENSION = "categoria"


@dataclass(frozen=True)
class SeriesSpec:
    id: str
    name: str
    description: str
    metrics: tuple[str, ...]  # se suman


SERIES: tuple[SeriesSpec, ...] = (
    SeriesSpec("ingresos", "Ingresos", "Ventas netas contabilizadas.", ("ingresos",)),
    SeriesSpec(
        "gastos",
        "Gastos de explotación",
        "Coste de ventas, personal y otros gastos de explotación.",
        ("coste_ventas", "gastos_personal", "otros_gastos_explotacion"),
    ),
    SeriesSpec("margen_bruto", "Margen bruto", "Ingresos menos coste de ventas.", ("margen_bruto",)),
    SeriesSpec("ebitda", "EBITDA", "Resultado antes de amortizaciones, intereses e impuestos.", ("ebitda",)),
    SeriesSpec("resultado_neto", "Resultado neto", "Resultado después de impuestos.", ("resultado_neto",)),
)  # fmt: skip
SERIES_BY_ID = {spec.id: spec for spec in SERIES}


def _cents(value: Decimal) -> str:
    return str(value.quantize(CENT))


class SeriesBuilder:
    def __init__(
        self,
        db: Session,
        tenant_id: uuid.UUID,
        catalog: Catalog,
        today: date | None = None,
        company: int = 0,
    ) -> None:
        self.db = db
        self.tenant_id = tenant_id
        # 0 son todas las empresas; otro valor limita toda la serie a esa empresa de Odoo.
        self.company = company
        self.scope_filters: tuple[tuple[str, tuple[Any, ...]], ...] = (
            (("empresa", (company,)),) if company else ()
        )
        self.evaluator = Evaluator(db, tenant_id, catalog)
        self.today = today or date.today()
        self.fiscal_start_month = int(
            db.execute(
                text("SELECT fiscal_year_start_month FROM tenants WHERE id = :t"),
                {"t": tenant_id},
            ).scalar_one_or_none()
            or 1
        )

    # --- Ventanas de fechas ---------------------------------------------------------------

    def _first_month(self, table: str, column: str) -> date | None:
        # `table` y `column` son constantes de este módulo, nunca datos de una petición.
        first = self.db.execute(
            text(
                f"SELECT min({column}) FROM {table} WHERE tenant_id = :t"  # noqa: S608
                " AND (CAST(:company AS bigint) IS NULL OR empresa_id = :company)"
            ),
            {"t": self.tenant_id, "company": self.company or None},
        ).scalar_one_or_none()
        return first.replace(day=1) if first else None

    def history_period(self, first: date | None) -> Period | None:
        """Del primer mes con datos al último mes completo, con un tope de cinco años."""
        current = self.today.replace(day=1)
        last_complete = current - timedelta(days=1)
        if first is None or first >= current:
            return None
        start = max(first, add_months(current, -MAX_HISTORY_MONTHS))
        return Period(start, last_complete)

    # --- Montaje --------------------------------------------------------------------------

    def _monthly(
        self, metrics: tuple[str, ...], period: Period, filters: tuple[Any, ...] = ()
    ) -> list[tuple[date, Decimal]]:
        totals: dict[date, Decimal] = {b.start.replace(day=1): ZERO for b in buckets(period, "mes")}
        for metric in metrics:
            scope = Scope(period, filters=(*self.scope_filters, *filters), granularity="mes")
            for (bucket, _dims), value in self.evaluator.evaluate(metric, scope).items():
                if bucket in totals and value is not None:
                    totals[bucket] += value
        return sorted(totals.items())

    def _payload(
        self,
        series_id: str,
        name: str,
        description: str,
        metrics: tuple[str, ...],
        first: date | None,
        filters: tuple[Any, ...] = (),
    ) -> dict[str, Any]:
        period = self.history_period(first)
        history = self._monthly(metrics, period, filters) if period else []
        forecast = forecast_series(history, HORIZON) if history else Forecast(False, 0, (
            "Todavía no hay ningún mes completo con datos."))  # fmt: skip
        current = self.today.replace(day=1)
        to_date = self._monthly(metrics, Period(current, self.today), filters)
        return {
            "id": series_id,
            "nombre": name,
            "descripcion": description,
            "unidad": "moneda",
            "historia": [{"mes": m.isoformat(), "valor": _cents(v)} for m, v in history],
            "mes_en_curso": {
                "mes": current.isoformat(),
                "hasta": self.today.isoformat(),
                "valor": _cents(to_date[0][1]) if to_date else "0.00",
            },
            **forecast.to_dict(),
            "cierre_ejercicio": self._year_end(history, forecast),
        }

    def _year_end(
        self, history: list[tuple[date, Decimal]], forecast: Forecast
    ) -> dict[str, Any] | None:
        """Cierre del ejercicio en curso: lo real de los meses cerrados más lo previsto."""
        if not forecast.available:
            return None
        start = fiscal_year_start(self.today, self.fiscal_start_month)
        end = month_end(add_months(start, 11))
        actual = sum((v for m, v in history if m >= start), ZERO)
        rest = [p for p in forecast.points if p.month <= end]
        return {
            "desde": start.isoformat(),
            "hasta": end.isoformat(),
            "meses_reales": sum(1 for m, _v in history if m >= start),
            "meses_previstos": len(rest),
            "real": _cents(actual),
            "previsto": _cents(sum((p.value for p in rest), ZERO)),
            "total": _cents(actual + sum((p.value for p in rest), ZERO)),
            # Sumar los extremos de cada mes da un intervalo algo más ancho que el real:
            # se prefiere pecar de prudente.
            "inf80": _cents(actual + sum((p.low80 for p in rest), ZERO)),
            "sup80": _cents(actual + sum((p.high80 for p in rest), ZERO)),
            "inf95": _cents(actual + sum((p.low95 for p in rest), ZERO)),
            "sup95": _cents(actual + sum((p.high95 for p in rest), ZERO)),
        }

    def build(self, spec: SeriesSpec) -> dict[str, Any]:
        first = self._first_month("mart.fact_asientos", "fecha")
        return self._payload(spec.id, spec.name, spec.description, spec.metrics, first)

    def families(self) -> list[tuple[int, str]]:
        """Familias de producto con más ventas en los últimos doce meses."""
        current = self.today.replace(day=1)
        period = Period(add_months(current, -12), current - timedelta(days=1))
        scope = Scope(period, dimensions=(FAMILY_DIMENSION,), filters=self.scope_filters)
        rows = [
            (dims[0], value)
            for (_bucket, dims), value in self.evaluator.evaluate(FAMILY_METRIC, scope).items()
            if value is not None and value > 0 and dims[0] is not None
        ]
        rows.sort(key=lambda row: row[1], reverse=True)
        labels = self.evaluator.labels.get(FAMILY_DIMENSION, {})
        return [(int(key), labels.get(key, "Sin categoría")) for key, _value in rows[:MAX_FAMILIES]]

    def build_family(self, family_id: int, label: str) -> dict[str, Any]:
        first = self._first_month("mart.fact_ventas", "fecha")
        payload = self._payload(
            f"familia:{family_id}",
            label,
            "Pedidos de venta confirmados de esta familia de producto.",
            (FAMILY_METRIC,),
            first,
            ((FAMILY_DIMENSION, (family_id,)),),
        )
        payload["familia_id"] = family_id
        return payload
