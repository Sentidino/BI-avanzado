"""Ganadas y perdidas: las oportunidades cerradas en el periodo (panel 5 de la primera versión).

- Tasa de cierre (ganadas entre cerradas, en número y en importe) frente al periodo anterior,
  por comercial, por origen, por tramo de importe y por etapa de pérdida.
- Motivos de pérdida, con número, importe y peso.
- Perfil mediano de las ganadas frente a las perdidas: importe, ciclo, actividades realizadas y
  horas hasta la primera respuesta.
- Calidad del dato: perdidas sin motivo, ganadas sin pedido o sin importe, cerradas sin cliente y
  abiertas sin fecha de cierre prevista.
"""

import uuid
from collections import defaultdict
from datetime import date
from decimal import Decimal
from typing import Any

from sqlalchemy import text
from sqlalchemy.orm import Session

from engine.crm.activity import _lead_url, _odoo_base, _person, _ratio, _text
from engine.crm.leads import (
    FIRST_RESPONSE_SQL,
    NO_SOURCE,
    ZERO,
    box_stats,
    cycle_days,
    es_number,
    med,
    money_median,
    previous_period,
)
from engine.crm.period_reports import _base, col, table
from engine.db import limit_statement_time

LIMIT = 100
BANDS = (
    ("Menos de 2.000 €", ZERO, Decimal(2000)),
    ("De 2.000 a 5.000 €", Decimal(2000), Decimal(5000)),
    ("De 5.000 a 15.000 €", Decimal(5000), Decimal(15000)),
    ("15.000 € o más", Decimal(15000), None),
)


def _closed(
    db: Session, tenant: uuid.UUID, start: date, end: date, comercial: int | None
) -> list[dict[str, Any]]:
    rows = db.execute(
        text(
            "SELECT o.oportunidad_id, o.nombre, o.comercial_id, o.comercial, o.etapa, "
            "       o.ingreso_esperado, COALESCE(o.origen, :sin), o.motivo_perdida, o.estado, "
            "       o.fecha_creacion, o.fecha_cierre, o.cliente_id, "
            "       (SELECT count(*) FROM mart.fact_actividades a "
            "         WHERE a.tenant_id = o.tenant_id AND a.oportunidad_id = o.oportunidad_id "
            "           AND a.realizada), "
            "       EXISTS (SELECT 1 FROM raw.sale_order s WHERE s.tenant_id = o.tenant_id "
            "                 AND s.opportunity_id = o.oportunidad_id "
            "                 AND s.state IN ('sale', 'done')), "
            f"       {FIRST_RESPONSE_SQL} "
            "  FROM mart.fact_oportunidades o "
            "  LEFT JOIN raw.crm_lead l ON l.tenant_id = o.tenant_id "
            "       AND l.odoo_id = o.oportunidad_id "
            " WHERE o.tenant_id = :t AND o.estado IN ('ganada', 'perdida') "
            "   AND o.fecha_cierre BETWEEN :a AND :b" + _person("o.comercial_id", comercial)
        ),
        {"t": tenant, "a": start, "b": end, "c": comercial, "sin": NO_SOURCE},
    ).all()
    return [
        {
            "id": int(r[0]),
            "nombre": r[1],
            "comercial_id": r[2],
            "comercial": r[3] or "Sin comercial",
            "etapa": r[4] or "Sin etapa",
            "importe": Decimal(r[5] or 0),
            "origen": r[6],
            "motivo": r[7],
            "ganada": r[8] == "ganada",
            "creada": r[9],
            "cerrada": r[10],
            "cliente_id": r[11],
            "actividades": int(r[12]),
            "pedido": bool(r[13]),
            "respuesta_h": float(r[14]) if r[14] is not None else None,
        }
        for r in rows
    ]


def _rate(items: list[dict[str, Any]]) -> dict[str, Any]:
    won = [i for i in items if i["ganada"]]
    total = sum((i["importe"] for i in items), ZERO)
    won_amount = sum((i["importe"] for i in won), ZERO)
    return {
        "cerradas": len(items),
        "ganadas": len(won),
        "perdidas": len(items) - len(won),
        "tasa": _ratio(len(won), len(items)),
        "tasa_valor": _ratio(won_amount, total),
        "importe_ganado": _text(won_amount),
        "importe_perdido": _text(total - won_amount),
    }


def _grouped(items: list[dict[str, Any]], key: str, label: str) -> list[dict[str, Any]]:
    groups: dict[Any, list[dict[str, Any]]] = defaultdict(list)
    for item in items:
        groups[item[key]].append(item)
    rows = [{label: name, **_rate(group)} for name, group in groups.items()]
    return sorted(rows, key=lambda r: (-r["cerradas"], str(r[label])))


def _profile(items: list[dict[str, Any]]) -> dict[str, Any]:
    return {
        "oportunidades": len(items),
        "importe_mediano": _text(money_median([i["importe"] for i in items if i["importe"] > 0])),
        "ciclo_mediano_dias": med(
            [d for i in items if (d := cycle_days(i["creada"], i["cerrada"])) is not None]
        ),
        "actividades_medianas": es_number(med([i["actividades"] for i in items])),
        "primera_respuesta_horas": es_number(
            med([i["respuesta_h"] for i in items if i["respuesta_h"] is not None]), " h"
        ),
    }


def _cycle_box(items: list[dict[str, Any]]) -> dict[str, Any]:
    """Distribución del ciclo en días. `oportunidades` cuenta solo las que tienen ciclo."""
    stats = box_stats(
        [d for i in items if (d := cycle_days(i["creada"], i["cerrada"])) is not None]
    )
    return {"oportunidades": stats.pop("n"), **stats}


def ganadas(
    db: Session, tenant: uuid.UUID, today: date, start: date, end: date, comercial: int | None
) -> dict[str, Any]:
    limit_statement_time(db)
    prev_start, prev_end = previous_period(start, end)
    both = _closed(db, tenant, prev_start, end, comercial)
    current = [i for i in both if start <= i["cerrada"] <= end]
    previous = [i for i in both if prev_start <= i["cerrada"] <= prev_end]
    won = [i for i in current if i["ganada"]]
    lost = [i for i in current if not i["ganada"]]

    open_without_date = int(
        db.execute(
            text(
                "SELECT count(*) FROM mart.fact_oportunidades o WHERE o.tenant_id = :t "
                "AND o.estado = 'abierta' AND o.activa AND o.fecha_prevista IS NULL"
                + _person("o.comercial_id", comercial)
            ),
            {"t": tenant, "c": comercial},
        ).scalar_one()
    )
    open_total = int(
        db.execute(
            text(
                "SELECT count(*) FROM mart.fact_oportunidades o WHERE o.tenant_id = :t "
                "AND o.estado = 'abierta' AND o.activa" + _person("o.comercial_id", comercial)
            ),
            {"t": tenant, "c": comercial},
        ).scalar_one()
    )
    checks = [
        ("Perdidas sin motivo", [i for i in lost if not i["motivo"]], len(lost)),
        ("Ganadas sin pedido de venta confirmado", [i for i in won if not i["pedido"]], len(won)),
        ("Ganadas sin importe esperado", [i for i in won if i["importe"] <= 0], len(won)),
        ("Cerradas sin cliente", [i for i in current if not i["cliente_id"]], len(current)),
    ]
    quality = [
        {"control": name, "casos": len(items), "sobre": base, "peso": _ratio(len(items), base)}
        for name, items, base in checks
    ]
    quality.append(
        {
            "control": "Abiertas sin fecha de cierre prevista",
            "casos": open_without_date,
            "sobre": open_total,
            "peso": _ratio(open_without_date, open_total),
        }
    )

    lost_total = len(lost)
    reasons: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for item in lost:
        reasons[item["motivo"] or "Sin motivo"].append(item)
    reason_rows = sorted(
        (
            {
                "motivo": name,
                "oportunidades": len(items),
                "importe": _text(sum((i["importe"] for i in items), ZERO)),
                "peso": _ratio(len(items), lost_total),
            }
            for name, items in reasons.items()
        ),
        key=lambda r: (-int(str(r["oportunidades"])), str(r["motivo"])),
    )
    by_stage: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for item in lost:
        by_stage[item["etapa"]].append(item)
    stage_rows = sorted(
        (
            {
                "etapa": name,
                "oportunidades": len(items),
                "importe": _text(sum((i["importe"] for i in items), ZERO)),
            }
            for name, items in by_stage.items()
        ),
        key=lambda r: (-int(str(r["oportunidades"])), str(r["etapa"])),
    )
    band_rows = []
    for name, low, high in BANDS:
        band = [i for i in current if i["importe"] >= low and (high is None or i["importe"] < high)]
        band_rows.append({"tramo": name, **_rate(band)})

    base = _odoo_base(db, tenant)
    lost_list = [
        {
            "oportunidad_id": i["id"],
            "oportunidad": i["nombre"],
            "comercial": i["comercial"],
            "etapa": i["etapa"],
            "importe": _text(i["importe"]),
            "motivo": i["motivo"] or "Sin motivo",
            "cerrada": i["cerrada"].isoformat(),
            "odoo": {"text": "Abrir", "href": _lead_url(base, i["id"])} if base else None,
        }
        for i in sorted(lost, key=lambda i: -i["importe"])[:LIMIT]
    ]

    report = _base(
        "ganadas",
        "Ganadas y perdidas",
        "¿Qué se gana y qué se pierde, dónde y por qué, frente al periodo anterior?",
        today,
        start,
        end,
        comercial,
        db,
        tenant,
    )
    rate_columns = [
        col("cerradas", "Cerradas", "int"),
        col("ganadas", "Ganadas", "int"),
        col("perdidas", "Perdidas", "int"),
        col("tasa", "Tasa de cierre", "percent", "No evaluable"),
        col("tasa_valor", "Tasa por importe", "percent", "No evaluable"),
        col("importe_ganado", "Importe ganado", "money"),
        col("importe_perdido", "Importe perdido", "money"),
    ]
    report["evaluable"] = len(current) > 0
    report["tablas"] = [
        table(
            "resumen",
            "Cierre del periodo frente al anterior",
            "Tasa de cierre en número de oportunidades y en importe esperado.",
            [col("periodo", "Periodo", "text"), *rate_columns],
            [
                {"periodo": "Este periodo", **_rate(current)},
                {"periodo": "Periodo anterior", **_rate(previous)},
            ],
        ),
        table(
            "por_comercial",
            "Por comercial",
            "Solo con cerradas en el periodo.",
            [col("comercial", "Comercial", "text"), *rate_columns],
            _grouped(current, "comercial", "comercial"),
        ),
        table(
            "por_origen",
            "Por origen",
            "El origen es el campo de origen de Odoo; sin él, «Sin origen registrado».",
            [col("origen", "Origen", "text"), *rate_columns],
            _grouped(current, "origen", "origen"),
        ),
        table(
            "por_tramo",
            "Por tramo de importe",
            "Importe esperado de la oportunidad.",
            [col("tramo", "Tramo", "text"), *rate_columns],
            band_rows,
        ),
        table(
            "motivos",
            "Motivos de pérdida",
            "Sobre las perdidas del periodo.",
            [
                col("motivo", "Motivo", "text"),
                col("oportunidades", "Oportunidades", "int"),
                col("importe", "Importe", "money"),
                col("peso", "Peso", "percent", "No evaluable"),
            ],
            reason_rows,
        ),
        table(
            "perdidas_etapa",
            "Etapa en la que se pierde",
            "La etapa en la que estaba la oportunidad al perderse.",
            [
                col("etapa", "Etapa", "text"),
                col("oportunidades", "Oportunidades", "int"),
                col("importe", "Importe", "money"),
            ],
            stage_rows,
        ),
        table(
            "perfil",
            "Perfil mediano: ganadas frente a perdidas",
            "Medianas, no medias. Las horas hasta la primera respuesta son naturales y salen de los"
            " mensajes sincronizados.",
            [
                col("grupo", "Grupo", "text"),
                col("oportunidades", "Oportunidades", "int"),
                col("importe_mediano", "Importe mediano", "money", "No evaluable"),
                col("ciclo_mediano_dias", "Ciclo mediano (días)", "days", "No evaluable"),
                col(
                    "actividades_medianas",
                    "Actividades realizadas (mediana)",
                    "text",
                    "No evaluable",
                ),
                col("primera_respuesta_horas", "Primera respuesta (mediana)", "text", "Sin señal"),
            ],
            [{"grupo": "Ganadas", **_profile(won)}, {"grupo": "Perdidas", **_profile(lost)}],
        ),
        table(
            "ciclo",
            "Ciclo de venta: ganadas frente a perdidas",
            "Días desde la creación hasta el cierre. Cuartiles de las cerradas del periodo; con"
            " pocas, la caja no es concluyente.",
            [
                col("grupo", "Grupo", "text"),
                col("oportunidades", "Con ciclo conocido", "int"),
                col("minimo", "Mínimo", "days", "No evaluable"),
                col("q1", "Primer cuartil", "days", "No evaluable"),
                col("mediana", "Mediana", "days", "No evaluable"),
                col("q3", "Tercer cuartil", "days", "No evaluable"),
                col("maximo", "Máximo", "days", "No evaluable"),
            ],
            [
                {"grupo": "Ganadas", **_cycle_box(won)},
                {"grupo": "Perdidas", **_cycle_box(lost)},
            ],
        ),
        table(
            "calidad",
            "Calidad del dato",
            "Lo que falta en Odoo y limita las conclusiones.",
            [
                col("control", "Control", "text"),
                col("casos", "Casos", "int"),
                col("sobre", "Sobre", "int"),
                col("peso", "Peso", "percent", "No evaluable"),
            ],
            quality,
        ),
        table(
            "perdidas",
            "Mayores pérdidas del periodo",
            f"Las {LIMIT} de más importe, con su motivo.",
            [
                col("oportunidad", "Oportunidad", "text"),
                col("comercial", "Comercial", "text"),
                col("etapa", "Etapa", "text"),
                col("importe", "Importe", "money"),
                col("motivo", "Motivo", "text"),
                col("cerrada", "Cerrada", "date"),
                col("odoo", "Odoo", "link"),
            ],
            lost_list,
        ),
    ]
    report["limitaciones"] = [
        "Una oportunidad cuenta en el periodo en que se cierra. El importe es el esperado de Odoo,"
        " no lo facturado ni lo contratado.",
        "Perfil: las actividades realizadas y la primera respuesta salen de lo sincronizado; sin"
        " mensajes, la primera respuesta sale «Sin señal».",
    ]
    if len(current) < 20:
        report["limitaciones"].insert(
            0, f"Muestra pequeña: {len(current)} cerradas. Las tasas por grupo no son concluyentes."
        )
    return report
