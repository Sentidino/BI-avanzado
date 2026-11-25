"""Informes comerciales de un periodo: captación (3), conversión (4), contratación (5) y
referidos (6). Mismo formato de tablas que `reports.py`; Claude solo los interpreta.

Lo que Odoo no registra no se inventa: objetivos de actividad, demos, horas de preventa y cobros
por pedido salen como None («No evaluable») con su motivo en las limitaciones. Los indicadores
indirectos se nombran como tales.
"""

import uuid
from datetime import date, timedelta
from decimal import Decimal
from statistics import median
from typing import Any

from sqlalchemy import text
from sqlalchemy.orm import Session

from engine.crm.activity import (
    CONFIRMED,
    _lead_url,
    _odoo_base,
    _person,
    _ratio,
    _text,
    contracting,
    conversion,
    funnel,
)
from engine.crm.forecast import people_names
from engine.db import limit_statement_time

ZERO = Decimal(0)
# Tipos de actividad que se cuentan como reunión: indicador indirecto, por el nombre del tipo.
MEETING = "(a.tipo ~* '(reuni|meeting|cita|visita|demo)')"
ACTIVE_MONTHS = 12
TOP_ACCOUNTS = 15


def col(
    cid: str, label: str, kind: str, vacio: str | None = None, oculta: bool = False
) -> dict[str, Any]:
    """Columna de una tabla. `oculta`: no se ve al empezar; se puede mostrar desde «Columnas»."""
    column: dict[str, Any] = {"id": cid, "label": label, "kind": kind}
    if vacio:
        column["vacio"] = vacio
    if oculta:
        column["oculta"] = True
    return column


def table(
    tid: str,
    titulo: str,
    descripcion: str,
    columnas: list[dict[str, Any]],
    filas: list[dict[str, Any]],
    pie: dict[str, Any] | None = None,
) -> dict[str, Any]:
    out: dict[str, Any] = {
        "id": tid,
        "titulo": titulo,
        "descripcion": descripcion,
        "columnas": columnas,
        "filas": filas,
    }
    if pie is not None:
        out["pie"] = pie
    return out


def _base(
    informe: str,
    titulo: str,
    pregunta: str,
    today: date,
    start: date,
    end: date,
    comercial: int | None,
    db: Session,
    tenant: uuid.UUID,
) -> dict[str, Any]:
    names = people_names(db, tenant)
    scope = (
        f"Cartera de {names.get(comercial, f'el comercial n.º {comercial}')}"
        if comercial is not None
        else "Toda la empresa"
    )
    people = names if comercial is None else {comercial: names.get(comercial, str(comercial))}
    return {
        "informe": informe,
        "titulo": titulo,
        "pregunta": pregunta,
        "corte": today.isoformat(),
        "desde": start.isoformat(),
        "hasta": end.isoformat(),
        "alcance": f"{scope}, del {_es(start)} al {_es(end)}.",
        "comercial": comercial,
        "comerciales": [{"id": p, "nombre": n} for p, n in sorted(people.items())],
    }


MONTHS = ("ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sept", "oct", "nov", "dic")


def _es(day: date) -> str:
    return f"{day.day} {MONTHS[day.month - 1]} {day.year}"


# ---------------------------------------------------------------------------------------------
# 3 · Captación y actividad del embudo


def _segments(
    db: Session, tenant: uuid.UUID, start: date, end: date, comercial: int | None, dimension: str
) -> list[dict[str, Any]]:
    """Empresas contactadas (cohorte de leads del periodo) y cuántas llegaron a oportunidad,
    por canal, sector o zona. Una empresa es el contacto vinculado o el nombre escrito."""
    expression = {
        "canal": "COALESCE(l.source_id_name, 'Sin origen registrado')",
        "sector": "COALESCE(c.sector, 'Sin sector')",
        "zona": "COALESCE(c.provincia, c.pais, 'Sin zona')",
    }[dimension]
    rows = db.execute(
        text(
            f"SELECT {expression} AS segmento, "
            "       count(DISTINCT COALESCE(l.partner_id::text, lower(trim(l.partner_name)))), "
            "       count(DISTINCT COALESCE(l.partner_id::text, lower(trim(l.partner_name)))) "
            "           FILTER (WHERE l.type = 'opportunity') "
            "  FROM raw.crm_lead l "
            "  LEFT JOIN mart.dim_cliente c ON c.tenant_id = l.tenant_id "
            "        AND c.cliente_id = l.partner_id "
            " WHERE l.tenant_id = :t AND (l.create_date AT TIME ZONE 'UTC')::date BETWEEN :a AND :b"
            "   AND COALESCE(l.partner_id::text, nullif(trim(l.partner_name), '')) IS NOT NULL"
            + _person("l.user_id", comercial)
            + " GROUP BY 1 ORDER BY 2 DESC, 1"
        ),
        {"t": tenant, "a": start, "b": end, "c": comercial},
    ).all()
    return [
        {
            "dimension": dimension,
            "segmento": r[0],
            "empresas": int(r[1]),
            "cualificadas": int(r[2]),
            "conversion": _ratio(int(r[2]), int(r[1])),
        }
        for r in rows
    ]


def acquisition(
    db: Session, tenant: uuid.UUID, today: date, start: date, end: date, comercial: int | None
) -> dict[str, Any]:
    limit_statement_time(db)
    data = funnel(db, tenant, start, end, comercial)
    params = {"t": tenant, "a": start, "b": end, "c": comercial}
    companies = db.execute(
        text(
            "SELECT count(DISTINCT COALESCE(l.partner_id::text, "
            "                               lower(nullif(trim(l.partner_name), '')))), "
            "       count(*) FILTER (WHERE l.partner_id IS NULL "
            "                          AND nullif(trim(l.partner_name), '') IS NULL) "
            "  FROM raw.crm_lead l WHERE l.tenant_id = :t "
            "   AND (l.create_date AT TIME ZONE 'UTC')::date BETWEEN :a AND :b"
            + _person("l.user_id", comercial)
        ),
        params,
    ).one()
    meetings = int(
        db.execute(
            text(
                "SELECT count(*) FROM mart.fact_actividades a WHERE a.tenant_id = :t "
                f"  AND a.realizada AND {MEETING} AND a.fecha_realizada BETWEEN :a AND :b"
                + _person("a.comercial_id", comercial)
            ),
            params,
        ).scalar_one()
    )
    stages = {s["id"]: s for s in data["etapas"]}
    funnel_rows = [
        {"etapa": "Leads nuevos", "real": stages["leads"]["real"], "nota": stages["leads"]["nota"]},
        {
            "etapa": "Cualificadas",
            "real": stages["cualificadas"]["real"],
            "nota": stages["cualificadas"]["nota"],
        },
        {
            "etapa": "Reuniones o demos",
            "real": meetings,
            "nota": "Indicador indirecto: actividades realizadas de tipo reunión, cita, visita o"
            " demo.",
        },
        {
            "etapa": "Con presupuesto",
            "real": stages["propuestas"]["real"],
            "nota": stages["propuestas"]["nota"],
        },
        {"etapa": "Ganadas", "real": stages["ganadas"]["real"], "nota": stages["ganadas"]["nota"]},
    ]
    for row in funnel_rows:
        # Sin plan de actividad aprobado no hay objetivo: cumplimiento y pendiente No evaluable.
        row.update({"objetivo": None, "cumplimiento": None, "pendiente": None})
    segments = [
        row
        for dimension in ("canal", "sector", "zona")
        for row in _segments(db, tenant, start, end, comercial, dimension)
    ]
    report = _base(
        "captacion",
        "Captación y actividad del embudo",
        "¿Qué etapa del embudo necesita actividad esta semana y en qué segmento hay"
        " evidencia de oportunidad?",
        today,
        start,
        end,
        comercial,
        db,
        tenant,
    )
    report["tablas"] = [
        table(
            "embudo",
            "Embudo del periodo",
            "Volumen de actividad del periodo, cada hito por su propia fecha: no es una cohorte.",
            [
                col("etapa", "Etapa", "text"),
                col("objetivo", "Objetivo", "int", "Sin plan"),
                col("real", "Real", "int"),
                col("cumplimiento", "Cumplimiento", "percent"),
                col("pendiente", "Pendiente", "int", "Sin plan"),
                col("nota", "Cómo se cuenta", "text"),
            ],
            funnel_rows,
        ),
        table(
            "empresas",
            "Empresas contactadas",
            "Empresas distintas con lead creado en el periodo (contacto vinculado o nombre"
            " escrito) y leads sin empresa identificable.",
            [col("concepto", "Concepto", "text"), col("n", "Número", "int")],
            [
                {"concepto": "Empresas contactadas", "n": int(companies[0])},
                {"concepto": "Leads sin empresa identificable", "n": int(companies[1])},
            ],
        ),
        table(
            "segmentos",
            "De empresa contactada a oportunidad, por segmento",
            "Cohorte de leads del periodo: cuántas empresas llegaron a oportunidad. Con pocas"
            " empresas, la tasa no permite comparar.",
            [
                col("dimension", "Por", "text"),
                col("segmento", "Segmento", "text"),
                col("empresas", "Empresas", "int"),
                col("cualificadas", "Con oportunidad", "int"),
                col("conversion", "Conversión", "percent"),
            ],
            segments,
        ),
    ]
    report["limitaciones"] = [
        "No hay plan de actividad aprobado: objetivo, cumplimiento y pendiente son No evaluable.",
        "Odoo no registra reuniones realizadas como hito: se cuentan actividades realizadas cuyo"
        " tipo es reunión, cita, visita o demo.",
        "Sector y zona salen de la ficha del contacto vinculado; los leads sin contacto vinculado"
        " van a «Sin sector» y «Sin zona».",
    ]
    return report


# ---------------------------------------------------------------------------------------------
# 4 · Conversión, presupuestos y operaciones bloqueadas


def conversion_report(
    db: Session, tenant: uuid.UUID, today: date, start: date, end: date, comercial: int | None
) -> dict[str, Any]:
    limit_statement_time(db)
    data = conversion(db, tenant, start, end, today, comercial)
    params = {"t": tenant, "a": start, "b": end, "c": comercial}
    # Presupuestos: una oportunidad cuenta una vez, por el estado más avanzado de sus presupuestos.
    quotes = db.execute(
        text(
            "SELECT q.fase, count(*), COALESCE(sum(q.importe), 0) FROM ("
            "  SELECT s.opportunity_id, "
            "         CASE WHEN bool_or(s.state IN ('sale', 'done')) THEN 'aceptado' "
            "              WHEN bool_or(s.state = 'sent') AND bool_or(o.estado = 'perdida')"
            "                  THEN 'rechazado' "
            "              WHEN bool_or(s.state = 'sent') THEN 'enviado' "
            "              ELSE 'preparado' END AS fase, "
            "         max(s.amount_untaxed) AS importe "
            "    FROM raw.sale_order s "
            "    JOIN mart.fact_oportunidades o ON o.tenant_id = s.tenant_id "
            "         AND o.oportunidad_id = s.opportunity_id "
            "   WHERE s.tenant_id = :t AND s.opportunity_id IS NOT NULL "
            "     AND COALESCE(s.state, '') <> 'cancel' "
            "     AND (s.create_date AT TIME ZONE 'UTC')::date BETWEEN :a AND :b"
            + _person("o.comercial_id", comercial)
            + "   GROUP BY s.opportunity_id) q GROUP BY q.fase"
        ),
        params,
    ).all()
    phase = {r[0]: (int(r[1]), Decimal(r[2])) for r in quotes}
    accepted = phase.get("aceptado", (0, ZERO))[0]
    rejected = phase.get("rechazado", (0, ZERO))[0]
    labels = [
        ("preparado", "Preparado, sin enviar"),
        ("enviado", "Enviado, pendiente de decisión"),
        ("aceptado", "Aceptado"),
        ("rechazado", "Enviado y perdido"),
    ]
    quote_rows = [
        {
            "fase": label,
            "oportunidades": phase.get(key, (0, ZERO))[0],
            "importe": _text(phase.get(key, (0, ZERO))[1]),
        }
        for key, label in labels
    ]
    stages = db.execute(
        text(
            "SELECT COALESCE(o.etapa, 'Sin etapa'), min(o.etapa_orden), count(*), "
            "       array_agg(:hoy - COALESCE(o.fecha_cambio_etapa, o.fecha_creacion)), "
            "       COALESCE(sum(o.ingreso_esperado), 0) "
            "  FROM mart.fact_oportunidades o WHERE o.tenant_id = :t AND o.estado = 'abierta' "
            "   AND o.activa" + _person("o.comercial_id", comercial) + " GROUP BY 1 ORDER BY 2, 1"
        ),
        {**params, "hoy": today},
    ).all()
    threshold = data["estancadas"]["umbral_dias"]
    stage_rows = []
    for r in stages:
        days = [int(d) for d in r[3] if d is not None]
        stage_rows.append(
            {
                "etapa": r[0],
                "abiertas": int(r[2]),
                "importe": _text(Decimal(r[4])),
                "mediana_dias": round(median(days), 1) if days else None,
                "paradas": sum(1 for d in days if d > threshold),
            }
        )
    base = _odoo_base(db, tenant)
    blocked = [
        {
            "oportunidad_id": op["id"],
            "oportunidad": op["nombre"],
            "etapa": op["etapa"],
            "comercial": op["comercial"],
            "importe": op["importe"],
            "dias_sin_avance": op["dias_sin_avance"],
            "ultima_actividad": op["ultima_actividad_realizada"],
            "proxima_actividad": op["proxima_actividad"],
            "actividades_vencidas": op["actividades_vencidas"],
            "odoo": {"text": "Abrir", "href": _lead_url(base, op["id"])} if base else None,
        }
        for op in data["estancadas"]["operaciones"]
    ]
    ex, cyc = data["exito"], data["ciclo_dias"]
    report = _base(
        "conversion",
        "Conversión, presupuestos y operaciones bloqueadas",
        "¿Dónde se frena la venta y qué operaciones requieren seguimiento?",
        today,
        start,
        end,
        comercial,
        db,
        tenant,
    )
    report["tablas"] = [
        table(
            "exito",
            "Éxito y ciclo de venta",
            "Decisiones del periodo por fecha de cierre. Ciclo en días desde la cualificación.",
            [
                col("concepto", "Concepto", "text"),
                col("n", "Casos", "int"),
                col("tasa", "Tasa", "percent", "—"),
                col("mediana_dias", "Mediana", "days", "—"),
                col("media_dias", "Media", "days", "—"),
            ],
            [
                {
                    "concepto": "Tasa de éxito (ganadas / decididas)",
                    "n": ex["ganadas"] + ex["perdidas"],
                    "tasa": ex["tasa"],
                    "mediana_dias": None,
                    "media_dias": None,
                },
                {
                    "concepto": "Aceptación de presupuestos (aceptados / con decisión)",
                    "n": accepted + rejected,
                    "tasa": _ratio(accepted, accepted + rejected),
                    "mediana_dias": None,
                    "media_dias": None,
                },
                {
                    "concepto": "Ciclo de las ganadas",
                    "n": cyc["ganadas"]["n"],
                    "tasa": None,
                    "mediana_dias": cyc["ganadas"]["mediana"],
                    "media_dias": cyc["ganadas"]["media"],
                },
                {
                    "concepto": "Ciclo de las perdidas",
                    "n": cyc["perdidas"]["n"],
                    "tasa": None,
                    "mediana_dias": cyc["perdidas"]["mediana"],
                    "media_dias": cyc["perdidas"]["media"],
                },
            ],
        ),
        table(
            "presupuestos",
            "Presupuestos del periodo",
            "Una oportunidad cuenta una vez, por su presupuesto más avanzado.",
            [
                col("fase", "Fase", "text"),
                col("oportunidades", "Oportunidades", "int"),
                col("importe", "Importe sin IVA", "money"),
            ],
            quote_rows,
        ),
        table(
            "etapas",
            "Dónde se frena la venta",
            f"Oportunidades abiertas por etapa: mediana de días en la etapa y cuántas llevan más"
            f" de {threshold} días sin avanzar.",
            [
                col("etapa", "Etapa", "text"),
                col("abiertas", "Abiertas", "int"),
                col("importe", "Importe", "money"),
                col("mediana_dias", "Mediana en la etapa", "days"),
                col("paradas", f"Más de {threshold} días", "int"),
            ],
            stage_rows,
        ),
        table(
            "motivos",
            "Motivos de pérdida",
            "Pérdidas del periodo. Un motivo que aparece una vez es un caso aislado.",
            [
                col("motivo", "Motivo", "text"),
                col("n", "Casos", "int"),
                col("porcentaje", "De las pérdidas", "percent"),
                col("caso", "Lectura", "text"),
            ],
            [
                {
                    "motivo": m["motivo"],
                    "n": m["n"],
                    "porcentaje": m["porcentaje"],
                    "caso": "Caso aislado" if m["caso_aislado"] else "Se repite",
                }
                for m in data["motivos_perdida"]
            ],
        ),
        table(
            "seguimiento",
            "Operaciones que requieren seguimiento",
            f"Abiertas con más de {threshold} días sin cambiar de etapa, de mayor a menor importe.",
            [
                col("oportunidad", "Oportunidad", "text"),
                col("etapa", "Etapa", "text"),
                col("comercial", "Comercial", "text"),
                col("importe", "Importe", "money"),
                col("dias_sin_avance", "Sin avance", "days"),
                col("ultima_actividad", "Última hecha", "date", "Sin registrar"),
                col("proxima_actividad", "Próxima", "date", "Ninguna"),
                col("actividades_vencidas", "Vencidas", "int"),
                col("odoo", "Odoo", "link"),
            ],
            blocked,
        ),
    ]
    report["limitaciones"] = [
        "Odoo no guarda cuándo se envía un presupuesto: «enviado» es su estado actual.",
        "El ciclo de venta cuenta desde la conversión en oportunidad o, si no consta, desde la"
        " creación.",
    ]
    return report


# ---------------------------------------------------------------------------------------------
# 5 · Contratación, margen y preventa


def contracting_report(
    db: Session, tenant: uuid.UUID, today: date, start: date, end: date, comercial: int | None
) -> dict[str, Any]:
    limit_statement_time(db)
    data = contracting(db, tenant, start, end, comercial)
    params = {"t": tenant, "a": start, "b": end, "c": comercial}
    lines = db.execute(
        text(
            "SELECT COALESCE(p.categoria, 'Sin categoría'), COALESCE(sum(v.base_empresa), 0), "
            "       count(DISTINCT v.pedido_id), sum(v.margen), "
            "       count(*) FILTER (WHERE v.margen IS NULL), "
            "       COALESCE(sum(v.base_empresa * CASE WHEN v.cantidad > 0 "
            "           THEN least(v.cantidad_facturada / v.cantidad, 1) ELSE 0 END), 0) "
            "  FROM mart.fact_ventas v "
            "  LEFT JOIN mart.dim_producto p ON p.tenant_id = v.tenant_id "
            "        AND p.producto_id = v.producto_id "
            f" WHERE v.tenant_id = :t AND v.estado IN {CONFIRMED} AND v.fecha BETWEEN :a AND :b"
            + _person("v.comercial_id", comercial)
            + " GROUP BY 1 ORDER BY 2 DESC"
        ),
        params,
    ).all()
    line_rows = []
    for r in lines:
        amount, orders = Decimal(r[1]), int(r[2])
        margin = None if r[3] is None or int(r[4]) else Decimal(r[3])
        line_rows.append(
            {
                "linea": r[0],
                "contratado": _text(amount),
                "pedidos": orders,
                "ticket_medio": _text(amount / orders) if orders else None,
                "margen": _text(margin),
                "margen_pct": _ratio(margin, amount) if margin is not None and amount else None,
                "lineas_sin_coste": int(r[4]),
                "facturado": _text(Decimal(r[5])),
            }
        )
    won_without_order = db.execute(
        text(
            "SELECT count(*), COALESCE(sum(o.ingreso_esperado), 0) "
            "  FROM mart.fact_oportunidades o WHERE o.tenant_id = :t AND o.estado = 'ganada' "
            "   AND o.fecha_cierre BETWEEN :a AND :b"
            + _person("o.comercial_id", comercial)
            + "   AND NOT EXISTS (SELECT 1 FROM mart.fact_ventas v WHERE v.tenant_id = :t "
            f"        AND v.oportunidad_id = o.oportunidad_id AND v.estado IN {CONFIRMED})"
        ),
        params,
    ).one()
    total = data["total"]
    report = _base(
        "contratacion",
        "Contratación, margen y preventa",
        "¿Qué se ha contratado, con qué margen y qué desviación pide una decisión?",
        today,
        start,
        end,
        comercial,
        db,
        tenant,
    )
    money_cols = [
        col("contratado", "Contratado sin IVA", "money"),
        col("pedidos", "Pedidos", "int"),
        col("ticket_medio", "Ticket medio", "money"),
        col("margen", "Margen previsto", "money"),
        col("margen_pct", "Margen %", "percent"),
        col("lineas_sin_coste", "Líneas sin coste", "int"),
    ]
    report["tablas"] = [
        table(
            "comerciales",
            "Por comercial",
            "Pedidos confirmados por fecha de confirmación. Con líneas sin coste en Odoo, el"
            " margen no es fiable y no se da.",
            [
                col("comercial", "Comercial", "text"),
                *money_cols,
                col("sin_oportunidad", "Sin oportunidad en el CRM", "money"),
            ],
            [{k: v for k, v in row.items()} for row in data["comerciales"]],
            {
                "comercial": "Total",
                "contratado": total["contratado"],
                "pedidos": total["pedidos"],
                "ticket_medio": total["ticket_medio"],
                "sin_oportunidad": total["sin_oportunidad"],
            },
        ),
        table(
            "lineas",
            "Por línea de servicio",
            "Categoría del producto. «Facturado» es la parte de cada línea ya facturada según"
            " sus cantidades.",
            [
                col("linea", "Línea de servicio", "text"),
                *money_cols,
                col("facturado", "Facturado", "money"),
            ],
            line_rows,
        ),
        table(
            "conciliacion",
            "Conciliaciones pendientes",
            "Ganadas en el CRM sin pedido confirmado y pedidos sin oportunidad.",
            [
                col("concepto", "Concepto", "text"),
                col("n", "Casos", "int"),
                col("importe", "Importe", "money"),
            ],
            [
                {
                    "concepto": "Ganadas sin pedido confirmado",
                    "n": int(won_without_order[0]),
                    "importe": _text(Decimal(won_without_order[1])),
                },
                {
                    "concepto": "Pedidos sin oportunidad",
                    "n": sum(r["pedidos_sin_oportunidad"] for r in data["comerciales"]),
                    "importe": total["sin_oportunidad"],
                },
            ],
        ),
    ]
    report["limitaciones"] = [
        "Sin partes de horas (decisión de Sentidiño): horas y coste de preventa no se calculan.",
        "Cobrado: Odoo no vincula los cobros al pedido; no se muestra.",
        "Margen previsto: precio de venta menos coste del producto en Odoo, sin costes indirectos.",
    ]
    return report


# ---------------------------------------------------------------------------------------------
# 6 · Referidos y desarrollo de clientes actuales


def referrals_report(
    db: Session, tenant: uuid.UUID, today: date, start: date, end: date, comercial: int | None
) -> dict[str, Any]:
    limit_statement_time(db)
    since = start - timedelta(days=ACTIVE_MONTHS * 31)
    params = {"t": tenant, "a": start, "b": end, "c": comercial, "desde": since}
    person = _person("v.comercial_id", comercial)
    new_customers = db.execute(
        text(
            "WITH primero AS ("
            f"  SELECT v.cliente_id, min(v.fecha) AS fecha FROM mart.fact_ventas v "
            f"   WHERE v.tenant_id = :t AND v.estado IN {CONFIRMED} AND v.cliente_id IS NOT NULL"
            "   GROUP BY v.cliente_id), "
            "nuevos AS (SELECT p.cliente_id FROM primero p WHERE p.fecha BETWEEN :a AND :b "
            f"   AND EXISTS (SELECT 1 FROM mart.fact_ventas v WHERE v.tenant_id = :t "
            f"     AND v.cliente_id = p.cliente_id AND v.fecha = p.fecha{person})) "
            "SELECT n.cliente_id, "
            "       bool_or(nullif(trim(o.referido), '') IS NOT NULL "
            "               OR o.origen ~* '(referid|recomend|prescript)'), "
            "       bool_or(o.oportunidad_id IS NOT NULL AND o.origen IS NOT NULL) "
            "  FROM nuevos n LEFT JOIN mart.fact_oportunidades o ON o.tenant_id = :t "
            "       AND o.cliente_id = n.cliente_id "
            " GROUP BY n.cliente_id"
        ),
        params,
    ).all()
    total_new = len(new_customers)
    referred = sum(1 for r in new_customers if r[1])
    unknown = sum(1 for r in new_customers if not r[1] and not r[2])
    # Cartera inicial: clientes con pedido en los 12 meses anteriores al periodo.
    expansion = db.execute(
        text(
            "WITH cartera AS ("
            f"  SELECT DISTINCT v.cliente_id FROM mart.fact_ventas v WHERE v.tenant_id = :t "
            f"   AND v.estado IN {CONFIRMED} AND v.fecha >= :desde AND v.fecha < :a"
            "    AND v.cliente_id IS NOT NULL), "
            "previas AS ("
            "  SELECT DISTINCT v.cliente_id, p.categoria_id FROM mart.fact_ventas v "
            "  LEFT JOIN mart.dim_producto p ON p.tenant_id = v.tenant_id "
            "       AND p.producto_id = v.producto_id "
            f" WHERE v.tenant_id = :t AND v.estado IN {CONFIRMED} AND v.fecha < :a) "
            "SELECT CASE WHEN pr.cliente_id IS NULL THEN 'cruzada' ELSE 'ampliacion' END, "
            "       COALESCE(sum(v.base_empresa), 0), count(DISTINCT v.cliente_id) "
            "  FROM mart.fact_ventas v "
            "  JOIN cartera c ON c.cliente_id = v.cliente_id "
            "  LEFT JOIN mart.dim_producto p ON p.tenant_id = v.tenant_id "
            "       AND p.producto_id = v.producto_id "
            "  LEFT JOIN previas pr ON pr.cliente_id = v.cliente_id "
            "       AND pr.categoria_id IS NOT DISTINCT FROM p.categoria_id "
            f" WHERE v.tenant_id = :t AND v.estado IN {CONFIRMED} AND v.fecha BETWEEN :a AND :b"
            + person
            + " GROUP BY 1"
        ),
        params,
    ).all()
    kinds = {r[0]: (Decimal(r[1]), int(r[2])) for r in expansion}
    portfolio = db.execute(
        text(
            "WITH cartera AS ("
            f"  SELECT v.cliente_id, max(v.fecha) AS ultima, sum(v.base_empresa) AS importe "
            f"    FROM mart.fact_ventas v WHERE v.tenant_id = :t AND v.estado IN {CONFIRMED} "
            "    AND v.fecha >= :desde AND v.fecha < :a AND v.cliente_id IS NOT NULL"
            + person
            + "  GROUP BY v.cliente_id) "
            "SELECT c.cliente_id, COALESCE(d.nombre, 'Cliente n.º ' || c.cliente_id), c.ultima, "
            "       c.importe, o.oportunidad_id, o.nombre, o.etapa, o.fecha_creacion "
            "  FROM cartera c "
            "  LEFT JOIN mart.dim_cliente d ON d.tenant_id = :t AND d.cliente_id = c.cliente_id "
            "  LEFT JOIN LATERAL (SELECT oportunidad_id, nombre, etapa, fecha_creacion "
            "         FROM mart.fact_oportunidades x WHERE x.tenant_id = :t "
            "          AND x.cliente_id = c.cliente_id "
            "          AND COALESCE(x.fecha_conversion, x.fecha_creacion) BETWEEN :a AND :b "
            "        ORDER BY x.ingreso_esperado DESC NULLS LAST LIMIT 1) o ON true "
            " ORDER BY o.oportunidad_id IS NULL, c.importe DESC"
        ),
        params,
    ).all()
    with_new = sum(1 for r in portfolio if r[4] is not None)
    accounts = [
        {
            "cliente": r[1],
            "ultima_compra": r[2].isoformat() if r[2] else None,
            "importe_12m": _text(Decimal(r[3])),
            "oportunidad_id": int(r[4]) if r[4] is not None else None,
            "senal": f"Nueva oportunidad «{r[5]}» ({r[6] or 'sin etapa'})" if r[4] else None,
        }
        for r in portfolio[:TOP_ACCOUNTS]
    ]
    report = _base(
        "referidos",
        "Referidos y desarrollo de clientes actuales",
        "¿Cuánto negocio llega por recomendación y qué clientes actuales muestran una"
        " señal para ampliar?",
        today,
        start,
        end,
        comercial,
        db,
        tenant,
    )
    report["tablas"] = [
        table(
            "indicadores",
            "Indicadores del periodo",
            f"Cartera inicial: clientes con pedido en los {ACTIVE_MONTHS} meses anteriores al"
            " periodo.",
            [
                col("indicador", "Indicador", "text"),
                col("n", "Casos", "int", "—"),
                col("de", "De", "int", "—"),
                col("porcentaje", "Porcentaje", "percent", "—"),
                col("importe", "Importe", "money", "—"),
            ],
            [
                {
                    "indicador": "Nuevos clientes referidos",
                    "n": referred,
                    "de": total_new,
                    "porcentaje": _ratio(referred, total_new),
                    "importe": None,
                },
                {
                    "indicador": "Nuevos clientes con origen desconocido",
                    "n": unknown,
                    "de": total_new,
                    "porcentaje": _ratio(unknown, total_new),
                    "importe": None,
                },
                {
                    "indicador": "Cartera con nueva oportunidad",
                    "n": with_new,
                    "de": len(portfolio),
                    "porcentaje": _ratio(with_new, len(portfolio)),
                    "importe": None,
                },
                {
                    "indicador": "Venta cruzada (categoría nueva para el cliente)",
                    "n": kinds.get("cruzada", (ZERO, 0))[1],
                    "de": None,
                    "porcentaje": None,
                    "importe": _text(kinds.get("cruzada", (ZERO, 0))[0]),
                },
                {
                    "indicador": "Ampliación (categoría que ya compraba)",
                    "n": kinds.get("ampliacion", (ZERO, 0))[1],
                    "de": None,
                    "porcentaje": None,
                    "importe": _text(kinds.get("ampliacion", (ZERO, 0))[0]),
                },
            ],
        ),
        table(
            "cuentas",
            "Clientes actuales priorizados",
            "Primero los que tienen una oportunidad nueva en el periodo; después, por importe"
            f" de los {ACTIVE_MONTHS} meses anteriores.",
            [
                col("cliente", "Cliente", "text"),
                col("ultima_compra", "Última compra", "date"),
                col("importe_12m", "Comprado antes del periodo", "money"),
                col("senal", "Señal registrada", "text", "Sin señal registrada"),
            ],
            accounts,
        ),
    ]
    report["limitaciones"] = [
        "Referido: campo «Referido por» u origen de referido o recomendación en una oportunidad"
        " del cliente. Sin prescriptor confirmado no se propone pedir presentación.",
        "Una necesidad nueva (ERP, BI, IA, automatización) solo se puede sugerir con una señal"
        " registrada; las notas y correos no se leen.",
    ]
    return report
