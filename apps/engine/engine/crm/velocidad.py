"""Velocidad de ventas: cuánto tarda el dinero en entrar (panel 4 de la primera versión).

Ventana fija de 12 meses frente a los 12 anteriores, sea cual sea el periodo de la pantalla, para
tener muestra:

    velocidad = abiertas * tasa de cierre * importe medio ganado / ciclo medio (días)

Es lo que entraría al día con el ritmo actual si nada cambia: una referencia, no una previsión.
Además, el ciclo de las ganadas por comercial, la primera respuesta y la antigüedad de las abiertas
en su etapa actual.

Sin historial de etapas sincronizado (Odoo lo guarda en el seguimiento de mensajes), no se
conocen las estancias ya terminadas: se enseña cuánto llevan las abiertas en su etapa actual.
"""

import uuid
from datetime import date, timedelta
from decimal import Decimal
from typing import Any

from sqlalchemy import text
from sqlalchemy.orm import Session

from engine.crm.activity import _person, _ratio, _text
from engine.crm.leads import (
    FIRST_RESPONSE_SQL,
    box_stats,
    cycle_days,
    es_number,
    mean_decimal,
    med,
    quantile,
)
from engine.crm.period_reports import _base, col, table
from engine.db import limit_statement_time

CENT = Decimal("0.01")


def velocity(
    open_count: int, win_rate: Decimal | None, ticket: Decimal | None, cycle: Decimal | None
) -> Decimal | None:
    """Euros al día. None si falta algún término."""
    if not open_count or win_rate is None or not ticket or not cycle:
        return None
    return (Decimal(open_count) * win_rate * ticket / cycle).quantize(CENT)


def window_stats(
    items: list[dict[str, Any]], start: date, end: date, open_count: int
) -> dict[str, Any]:
    """Cifras de una ventana [start, end). `items` son todas las oportunidades conocidas."""
    closed = [
        i
        for i in items
        if i["estado"] != "abierta" and i["cerrada"] and start <= i["cerrada"] < end
    ]
    won = [i for i in closed if i["estado"] == "ganada"]
    win_rate = Decimal(len(won)) / Decimal(len(closed)) if closed else None
    ticket = mean_decimal([i["importe"] for i in won])
    cycles = [d for i in won if (d := cycle_days(i["creada"], i["cerrada"])) is not None]
    cycle = mean_decimal(cycles)
    created = [i for i in items if start <= i["creada"] < end]
    responses = [i["respuesta_h"] for i in created if i["respuesta_h"] is not None]
    speed = velocity(open_count, win_rate, ticket, cycle)
    return {
        "importe_velocidad_dia": _text(speed),
        "abiertas": open_count,
        "cerradas": len(closed),
        "ganadas": len(won),
        "tasa": _ratio(len(won), len(closed)),
        "importe_ticket_medio": _text(ticket),
        "ciclo_dias": round(float(cycle), 1) if cycle is not None else None,
        "ciclo_mediano_dias": med(cycles),
        "primera_respuesta": es_number(med(responses), " h"),
        "tasa_24h": _ratio(sum(1 for h in responses if h <= 24), len(responses)),
        "sin_responder": len(created) - len(responses),
        "creadas": len(created),
    }


def cycle_box(items: list[dict[str, Any]], start: date, end: date) -> dict[str, Any]:
    """Distribución del ciclo (días) de las ganadas cerradas en la ventana [start, end)."""
    cycles = [
        d
        for i in items
        if i["estado"] == "ganada"
        and i["cerrada"]
        and start <= i["cerrada"] < end
        and (d := cycle_days(i["creada"], i["cerrada"])) is not None
    ]
    stats = box_stats(cycles)
    return {"ganadas": stats.pop("n"), **stats}


def velocidad(
    db: Session, tenant: uuid.UUID, today: date, comercial: int | None = None
) -> dict[str, Any]:
    limit_statement_time(db)
    end = today + timedelta(days=1)
    start = today - timedelta(days=364)
    prev_start = start - timedelta(days=365)
    rows = db.execute(
        text(
            "SELECT o.oportunidad_id, o.comercial_id, o.comercial, o.etapa, o.etapa_orden, "
            "       o.ingreso_esperado, o.estado, o.fecha_creacion, o.fecha_cierre, "
            "       o.fecha_cambio_etapa, "
            f"      {FIRST_RESPONSE_SQL} "
            "  FROM mart.fact_oportunidades o "
            "  LEFT JOIN raw.crm_lead l ON l.tenant_id = o.tenant_id "
            "       AND l.odoo_id = o.oportunidad_id "
            " WHERE o.tenant_id = :t AND (o.fecha_creacion >= :desde OR o.estado = 'abierta' "
            "       OR o.fecha_cierre >= :desde)" + _person("o.comercial_id", comercial)
        ),
        {"t": tenant, "c": comercial, "desde": prev_start},
    ).all()
    items = [
        {
            "id": int(r[0]),
            "comercial_id": r[1],
            "comercial": r[2] or "Sin comercial",
            "etapa": r[3] or "Sin etapa",
            "etapa_orden": r[4] if r[4] is not None else 0,
            "importe": Decimal(r[5] or 0),
            "estado": r[6],
            "creada": r[7],
            "cerrada": r[8],
            "cambio_etapa": r[9],
            "respuesta_h": float(r[10]) if r[10] is not None else None,
        }
        for r in rows
    ]

    def open_at(day: date) -> int:
        return sum(
            1
            for i in items
            if i["creada"] < day
            and (i["estado"] == "abierta" or (i["cerrada"] and i["cerrada"] >= day))
        )

    current = window_stats(items, start, end, sum(1 for i in items if i["estado"] == "abierta"))
    previous = window_stats(items, prev_start, start, open_at(start))

    by_person: dict[Any, list[dict[str, Any]]] = {}
    for item in items:
        by_person.setdefault((item["comercial_id"], item["comercial"]), []).append(item)
    person_rows = []
    for (_pid, name), group in by_person.items():
        stats = window_stats(group, start, end, sum(1 for i in group if i["estado"] == "abierta"))
        if stats["cerradas"] or stats["abiertas"] or stats["creadas"]:
            person_rows.append({"comercial": name, **stats})
    person_rows.sort(
        key=lambda r: (Decimal(r["importe_velocidad_dia"] or 0), r["abiertas"]), reverse=True
    )

    stages: dict[tuple[int, str], list[int]] = {}
    for item in items:
        if item["estado"] == "abierta":
            since = item["cambio_etapa"] or item["creada"]
            stages.setdefault((item["etapa_orden"], item["etapa"]), []).append((today - since).days)
    stage_rows = [
        {
            "etapa": name,
            "abiertas": len(days),
            "mediana_dias": med(days),
            "p75_dias": round(quantile(days, 0.75) or 0, 1),
        }
        for (_order, name), days in sorted(stages.items())
    ]

    report = _base(
        "velocidad",
        "Velocidad de ventas",
        "¿Cuánto tarda en entrar el dinero y qué palanca lo frena: pipeline, cierre, ticket o"
        " ciclo?",
        today,
        today,
        today,
        comercial,
        db,
        tenant,
    )
    report["alcance"] = (
        report["alcance"].split(",")[0]
        + f", los últimos 12 meses (del {start.isoformat()} a {today.isoformat()}) frente a los 12"
        " anteriores."
    )
    lever_columns = [
        col("importe_velocidad_dia", "Velocidad (€ al día)", "money", "No evaluable"),
        col("abiertas", "Abiertas", "int"),
        col("tasa", "Tasa de cierre", "percent", "No evaluable"),
        col("importe_ticket_medio", "Importe medio ganado", "money", "No evaluable"),
        col("ciclo_dias", "Ciclo medio (días)", "days", "No evaluable"),
        col("primera_respuesta", "Primera respuesta (mediana)", "text", "Sin señal"),
        col("tasa_24h", "Respondidas en 24 h", "percent", "Sin señal"),
    ]
    report["evaluable"] = current["cerradas"] > 0
    report["tablas"] = [
        table(
            "ritmo",
            "El ritmo de ventas y sus palancas",
            "Velocidad = abiertas por tasa de cierre por importe medio ganado, entre el ciclo"
            " medio. Los 12"
            " meses anteriores usan las abiertas que había hace un año.",
            [col("ventana", "Ventana", "text"), *lever_columns],
            [
                {"ventana": "Últimos 12 meses", **current},
                {"ventana": "12 meses anteriores", **previous},
            ],
        ),
        table(
            "ciclo",
            "Ciclo de las ganadas",
            "Días desde la creación hasta el cierre, en cuartiles: la media del ritmo engaña con un"
            " ciclo muy desigual.",
            [
                col("ventana", "Ventana", "text"),
                col("ganadas", "Ganadas con ciclo", "int"),
                col("minimo", "Mínimo", "days", "No evaluable"),
                col("q1", "Primer cuartil", "days", "No evaluable"),
                col("mediana", "Mediana", "days", "No evaluable"),
                col("q3", "Tercer cuartil", "days", "No evaluable"),
                col("maximo", "Máximo", "days", "No evaluable"),
            ],
            [
                {"ventana": "Últimos 12 meses", **cycle_box(items, start, end)},
                {"ventana": "12 meses anteriores", **cycle_box(items, prev_start, start)},
            ],
        ),
        table(
            "por_comercial",
            "Palancas por comercial",
            "Mismas cifras, de las oportunidades de cada comercial.",
            [col("comercial", "Comercial", "text"), *lever_columns],
            person_rows,
        ),
        table(
            "etapas",
            "Cuánto llevan las abiertas en su etapa",
            "Días desde el último cambio de etapa, de las oportunidades abiertas ahora.",
            [
                col("etapa", "Etapa", "text"),
                col("abiertas", "Abiertas", "int"),
                col("mediana_dias", "Mediana (días)", "days", "No evaluable"),
                col("p75_dias", "Percentil 75 (días)", "days", "No evaluable"),
            ],
            stage_rows,
        ),
    ]
    report["limitaciones"] = [
        "No es una previsión: es lo que entraría al día si el ritmo de los últimos 12 meses se"
        " mantuviera. Con un ciclo muy desigual entre oportunidades, la media engaña; mira"
        " también la"
        " mediana.",
        "Las estancias ya terminadas en cada etapa necesitan el historial de etapas de Odoo, que"
        " no se"
        " sincroniza: aquí solo se ve cuánto llevan las abiertas en la etapa actual.",
        "La primera respuesta sale de los mensajes sincronizados, en horas naturales; sin mensajes,"
        " «Sin señal».",
    ]
    if current["cerradas"] < 20:
        report["limitaciones"].insert(
            0,
            f"Muestra pequeña: {current['cerradas']} cerradas en 12 meses. Las tasas y el ciclo"
            " no son"
            " concluyentes.",
        )
    return report
