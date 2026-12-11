"""Salud de mi empresa (I01, AF2-09): resultado neto del último cierre, flujo libre de los
últimos 12 meses cerrados y menor colchón a 13 semanas.

Todo sale del mismo evaluador de métricas que usa el resto de la aplicación, para que una cifra
concilie con su informe de origen. El mes en curso no es cierre: el periodo termina el mes anterior
al corte. El flujo libre usa la definición actual del catálogo, marcada como provisional hasta
que se cierre la política de intereses e impuestos (AF2-10).
"""

import uuid
from datetime import date, timedelta
from decimal import Decimal

from sqlalchemy import text
from sqlalchemy.orm import Session

from engine.af2 import tesoreria
from engine.af2.paquete import Chart, Comparison, Evidence, Fact, Limit, Point, Result, Series
from engine.af2.plantillas import Context
from engine.metrics.catalog import get_catalog
from engine.metrics.evaluator import Evaluator, Scope
from engine.metrics.periods import Period, add_months

MONTHS = 12
ZERO = Decimal(0)
TREASURY_FACTS = (
    "caja_utilizable",
    "linea_disponible",
    "reserva",
    "holgura_hoy",
    "base_min",
    "base_argmin",
)
SOURCE = "Libro mayor de la copia de Odoo (resultado neto y flujo de caja libre del catálogo)"


def _closed_months(corte: date) -> tuple[Period, list[date]]:
    """Los 12 meses cerrados antes del corte, y su primer día en orden ascendente."""
    current = date(corte.year, corte.month, 1)
    starts = [add_months(current, -offset) for offset in range(MONTHS, 0, -1)]
    return Period(starts[0], current - timedelta(days=1)), starts


def _filters(empresa: int) -> tuple[tuple[str, tuple[int, ...]], ...]:
    return (("empresa", (empresa,)),)


def _first_entry(db: Session, tenant: uuid.UUID, empresa: int) -> date | None:
    """Primer apunte de la empresa en el libro: a partir de ahí el historial está completo."""
    return db.execute(
        text("SELECT min(fecha) FROM mart.fact_asientos WHERE tenant_id = :t AND empresa_id = :e"),
        {"t": tenant, "e": empresa},
    ).scalar()


def monthly_net_result(context: Context) -> Result:
    db, tenant, empresa, corte = context.db, context.tenant, context.empresa_id, context.corte
    evaluator = Evaluator(db, tenant, get_catalog())
    period, starts = _closed_months(corte)
    filters = _filters(empresa)

    monthly = evaluator.evaluate(
        "resultado_neto", Scope(period, filters=filters, granularity="mes")
    )
    by_month = {
        bucket.replace(day=1): value
        for (bucket, _dims), value in monthly.items()
        if bucket is not None
    }
    # Un mes que el libro no cubre entero (anterior al primer apunte, o que empieza a mitad) no es
    # un cero: sin datos, no se muestra como beneficio nulo.
    first_entry = _first_entry(db, tenant, empresa)
    covered = [first_entry is not None and first_entry <= start for start in starts]
    values = [
        by_month.get(start) if ok else None for start, ok in zip(starts, covered, strict=True)
    ]
    last_closed = period.end
    last, previous = values[-1], values[-2]

    comparison = None
    if last is not None and previous is not None:
        difference = last - previous
        # Con base nula o negativa, el cambio se explica en euros, no en porcentaje.
        percent = (difference / previous * 100) if previous > ZERO else None
        comparison = Comparison("Mes anterior", previous, difference, percent)

    free = evaluator.evaluate("flujo_caja_libre", Scope(period, filters=filters))
    free_total = free.get((None, ()))

    treasury = tesoreria.weekly_liquidity(
        Context(db, tenant, empresa, context.moneda, corte, tesoreria.Params())
    )
    # Lo que I01 necesita de la tesorería: el colchón de hoy y el mínimo de las 13 semanas.
    treasury_facts = [item for item in treasury.hechos if item.id in TREASURY_FACTS]

    facts = [
        Fact(
            "resultado_neto_ultimo_cierre",
            "Resultado neto del último mes cerrado",
            last,
            "moneda",
            fecha=last_closed,
            comparacion=comparison,
            evidencias=("resultado_neto",),
        ),
        Fact(
            "flujo_caja_libre_12m",
            "Flujo de caja libre, 12 meses cerrados (definición actual, provisional)",
            free_total,
            "moneda",
            fecha=last_closed,
            evidencias=("flujo_caja_libre",),
        ),
    ]
    facts.extend(treasury_facts)

    points = tuple(
        Point(start.isoformat(), value, "real", f"{start.month:02d}/{start.year}")
        for start, value in zip(starts, values, strict=True)
    )
    series = (
        Series("resultado_mensual", "Resultado neto por mes", "mes", "Mes", "moneda", points),
    )
    chart = Chart(
        "net_result_by_month",
        "lineas",
        "Resultado neto por mes, 12 meses cerrados",
        ("resultado_mensual",),
        ZERO,
        "Beneficio cero",
    )

    limits = [
        Limit(
            "definicion_provisional",
            ("flujo_caja_libre_12m",),
            "C01 y C03 esperan la política de intereses e impuestos (AF2-10).",
        )
    ]
    if last is None:
        limits.append(
            Limit(
                "sin_datos",
                ("resultado_neto_ultimo_cierre",),
                "Mes fuera del historial completo del libro.",
            )
        )
    if free_total is None:
        limits.append(Limit("sin_datos", ("flujo_caja_libre_12m",)))
    # Solo las limitaciones de la tesorería cuyos hechos este paquete trae.
    shown = {item.id for item in facts} | {"resultado_mensual", "net_result_by_month"}
    limits.extend(item for item in treasury.limitaciones if set(item.afecta) <= shown)

    evidence = [
        Evidence(
            "resultado_neto",
            "consulta",
            "Resultado neto por mes",
            {"metrica": "resultado_neto", "meses": MONTHS},
        ),
        Evidence(
            "flujo_caja_libre",
            "consulta",
            "Flujo de caja libre, 12 meses cerrados",
            {"metrica": "flujo_caja_libre", "definicion": "actual"},
        ),
        *treasury.evidencias,
    ]
    return Result(
        hechos=tuple(facts),
        series=series,
        graficas=(chart,),
        evidencias=tuple(evidence),
        limitaciones=tuple(limits),
        fuentes=(SOURCE, *treasury.fuentes),
    )
