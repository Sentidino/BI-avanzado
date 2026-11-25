"""Informe 13 · Reparto de consultas y tiempo de primera atención.

Para cada consulta (lead u oportunidad) que entra en el periodo se miden, en minutos laborables:

- de la entrada a la asignación (fecha de asignación de Odoo), y
- de la asignación a la primera gestión humana: el primer mensaje de un usuario interno que no
  sea una nota, o la primera actividad realizada. A falta de ambos, la conversión del lead en
  oportunidad o su primer presupuesto.

Una respuesta automática o una tarea creada no cuentan como gestión humana. Los casos pendientes
siguen abiertos y se enseña su antigüedad. El horario laborable y el objetivo por canal los
define cada cliente en Ajustes; no se conocen los festivos.

Responsable sugerido: solo por continuidad de cuenta (el titular del cliente o de otra
oportunidad abierta de la misma empresa). Sin ese dato, la asignación queda para revisión del
equipo: no hay especialidad, disponibilidad ni capacidad declaradas.
"""

import math
import uuid
from datetime import date, datetime, time, timedelta
from statistics import median
from typing import Any
from zoneinfo import ZoneInfo

from sqlalchemy import text
from sqlalchemy.orm import Session

from engine.crm.activity import _lead_url, _odoo_base, _person, _ratio
from engine.crm.linkedin import normalize
from engine.crm.period_reports import _base, col, table
from engine.db import limit_statement_time

MADRID = ZoneInfo("Europe/Madrid")
NO_SOURCE = "Sin origen registrado"
LIMIT = 100


def load_config(db: Session, tenant: uuid.UUID) -> dict[str, Any]:
    row = db.execute(
        text(
            "SELECT hora_inicio, hora_fin, objetivo_min, objetivos FROM crm_response_config "
            " WHERE tenant_id = :t"
        ),
        {"t": tenant},
    ).one_or_none()
    if row is None:
        return {"inicio": 9, "fin": 18, "objetivo": 240, "canales": {}, "configurado": False}
    return {
        "inicio": int(row[0]),
        "fin": int(row[1]),
        "objetivo": int(row[2]),
        "canales": {normalize(k): int(v) for k, v in dict(row[3] or {}).items()},
        "configurado": True,
    }


def work_minutes(start: datetime, end: datetime, first_hour: int, last_hour: int) -> int:
    """Minutos entre dos momentos contando solo de lunes a viernes dentro del horario (hora de
    Madrid). No conoce los festivos."""
    start, end = start.astimezone(MADRID), end.astimezone(MADRID)
    if end <= start:
        return 0
    total = 0.0
    day = start.date()
    while day <= end.date():
        if day.weekday() < 5:
            opens = datetime.combine(day, time(first_hour), MADRID)
            closes = datetime.combine(day, time(0), MADRID) + timedelta(hours=last_hour)
            lower, upper = max(start, opens), min(end, closes)
            if upper > lower:
                total += (upper - lower).total_seconds() / 60
        day += timedelta(days=1)
    return int(total)


def human(minutes: int | None, day_minutes: int) -> str | None:
    """«2 días laborables y 3 h» para leer; la cifra exacta va en su columna de minutos."""
    if minutes is None:
        return None
    days, rest = divmod(minutes, day_minutes)
    hours, mins = divmod(rest, 60)
    parts = []
    if days:
        parts.append(f"{days} {'jornada' if days == 1 else 'jornadas'}")
    if hours:
        parts.append(f"{hours} h")
    if mins or not parts:
        parts.append(f"{mins} min")
    return " ".join(parts)


def percentile(values: list[int], q: float) -> int | None:
    """Percentil por rango más cercano."""
    if not values:
        return None
    ordered = sorted(values)
    return ordered[max(0, math.ceil(q * len(ordered)) - 1)]


def response(
    db: Session,
    tenant: uuid.UUID,
    today: date,
    start: date,
    end: date,
    comercial: int | None,
    now: datetime | None = None,
) -> dict[str, Any]:
    """`now` solo se pasa en las pruebas: la espera de lo pendiente se mide hasta ahora."""
    limit_statement_time(db)
    config = load_config(db, tenant)
    h0, h1 = config["inicio"], config["fin"]
    day_minutes = (h1 - h0) * 60
    now = now or datetime.now(MADRID)
    rows = db.execute(
        text(
            "SELECT l.odoo_id, COALESCE(nullif(trim(l.partner_name), ''), l.name), "
            "       COALESCE(l.source_id_name, :sin), l.create_date, l.user_id, l.user_id_name, "
            "       CASE WHEN l.user_id IS NOT NULL "
            "            THEN GREATEST(COALESCE(l.date_open, l.create_date), l.create_date) END, "
            "       (SELECT min(m.fecha) FROM mart.fact_mensajes m WHERE m.tenant_id = l.tenant_id "
            "          AND m.oportunidad_id = l.odoo_id AND m.parte = 'comercial' "
            "          AND NOT m.interna AND m.fecha >= l.create_date), "
            "       LEAST("
            "         CASE WHEN l.date_conversion > l.create_date + interval '1 minute' "
            "              THEN l.date_conversion END, "
            "         (SELECT min(s.create_date) FROM raw.sale_order s "
            "           WHERE s.tenant_id = l.tenant_id AND s.opportunity_id = l.odoo_id "
            "             AND s.create_date >= l.create_date)), "
            "       (SELECT min(a.date_done) FROM raw.mail_activity a "
            "         WHERE a.tenant_id = l.tenant_id AND a.res_model = 'crm.lead' "
            "           AND a.res_id = l.odoo_id AND a.date_done IS NOT NULL), "
            "       (COALESCE(l.active, true) "
            "        AND COALESCE(l.won_status, 'pending') NOT IN ('won', 'lost')), "
            "       l.partner_id, c.comercial_id, c.comercial, "
            "       (SELECT o.user_id_name FROM raw.crm_lead o WHERE o.tenant_id = l.tenant_id "
            "          AND o.odoo_id <> l.odoo_id AND o.user_id IS NOT NULL "
            "          AND COALESCE(o.active, true) "
            "          AND nullif(trim(l.partner_name), '') IS NOT NULL "
            "          AND lower(trim(o.partner_name)) = lower(trim(l.partner_name)) "
            "        ORDER BY o.create_date DESC LIMIT 1) "
            "  FROM raw.crm_lead l "
            "  LEFT JOIN mart.dim_cliente c ON c.tenant_id = l.tenant_id "
            "        AND c.cliente_id = l.partner_id "
            " WHERE l.tenant_id = :t AND l.create_date IS NOT NULL "
            "   AND (l.create_date AT TIME ZONE 'Europe/Madrid')::date BETWEEN :a AND :b"
            + _person("l.user_id", comercial)
        ),
        {"t": tenant, "a": start, "b": end, "c": comercial, "sin": NO_SOURCE},
    ).all()
    base = _odoo_base(db, tenant)
    pending: list[dict[str, Any]] = []
    late: list[dict[str, Any]] = []
    by_source: dict[str, dict[str, Any]] = {}
    for r in rows:
        created: datetime = r[3]
        assigned: datetime | None = r[6]
        handled: datetime | None = r[7]
        # Sin mensajes, convertir el lead en oportunidad o crearle un presupuesto también
        # demuestra que alguien lo ha trabajado.
        if r[8] is not None and (handled is None or r[8] < handled):
            handled = r[8]
        if r[9] is not None:
            # Una actividad realizada solo tiene fecha: se cuenta al cierre de esa jornada.
            done = datetime.combine(r[9], time(0), MADRID) + timedelta(hours=h1)
            if done >= created and (handled is None or done < handled):
                handled = done
        target = config["canales"].get(normalize(r[2]), config["objetivo"])
        to_assign = work_minutes(created, assigned, h0, h1) if assigned else None
        total = work_minutes(created, handled, h0, h1) if handled else None
        to_handle = None
        if handled and assigned:
            to_handle = work_minutes(max(assigned, created), handled, h0, h1)
        waiting = work_minutes(created, now, h0, h1) if handled is None else None
        source = by_source.setdefault(
            r[2],
            {"n": 0, "total": [], "asignacion": [], "gestion": [], "pend": 0, "ok": 0, "eval": 0},
        )
        source["n"] += 1
        if to_assign is not None:
            source["asignacion"].append(to_assign)
        if to_handle is not None:
            source["gestion"].append(to_handle)
        if total is not None:
            source["total"].append(total)
            source["eval"] += 1
            source["ok"] += 1 if total <= target else 0
        elif r[10]:
            source["pend"] += 1
            # Un caso pendiente solo es evaluable cuando ya ha superado su objetivo.
            if waiting is not None and waiting > target:
                source["eval"] += 1
        continuity = r[13] if r[12] is not None else r[14]
        common = {
            "oportunidad_id": int(r[0]),
            "cuenta": r[1],
            "canal": r[2],
            "entrada": created.astimezone(MADRID).date().isoformat(),
            "objetivo_min": target,
            "odoo": {"text": "Abrir", "href": _lead_url(base, int(r[0]))} if base else None,
        }
        if handled is None and r[10]:
            pending.append(
                {
                    **common,
                    "estado": "Sin dueño" if r[4] is None else "Asignada sin atender",
                    "responsable": r[5],
                    "espera_min": waiting,
                    "espera": human(waiting, day_minutes),
                    "fuera_de_objetivo": "Sí" if (waiting or 0) > target else "Aún en plazo",
                    "sugerido": (continuity if r[4] is None else None)
                    or ("Revisión de equipo" if r[4] is None else None),
                    "evidencia": (
                        f"Continuidad de cuenta: {continuity} ya lleva esta empresa"
                        if r[4] is None and continuity
                        else "Sin titular conocido de la cuenta ni reglas de reparto configuradas"
                        if r[4] is None
                        else f"Asignada a {r[5]}; sin gestión humana registrada"
                    ),
                }
            )
        elif total is not None and total > target:
            late.append(
                {
                    **common,
                    "responsable": r[5],
                    "atencion_min": total,
                    "atencion": human(total, day_minutes),
                    "hasta_asignar_min": to_assign,
                    "desde_asignar_min": to_handle,
                }
            )
    pending.sort(key=lambda p: (p["estado"] != "Sin dueño", -(p["espera_min"] or 0)))
    late.sort(key=lambda p: -p["atencion_min"])
    source_rows = [
        {
            "canal": name,
            "solicitudes": s["n"],
            "atendidas": len(s["total"]),
            "pendientes": s["pend"],
            "mediana_min": int(median(s["total"])) if s["total"] else None,
            "p90_min": percentile(s["total"], 0.9),
            "mediana_asignacion_min": int(median(s["asignacion"])) if s["asignacion"] else None,
            "mediana_gestion_min": int(median(s["gestion"])) if s["gestion"] else None,
            "objetivo_min": config["canales"].get(normalize(name), config["objetivo"]),
            "evaluables": s["eval"],
            "dentro_pct": _ratio(s["ok"], s["eval"]),
        }
        for name, s in sorted(by_source.items(), key=lambda item: -item[1]["n"])
    ]
    load = db.execute(
        text(
            "SELECT l.user_id_name, count(*) FROM raw.crm_lead l WHERE l.tenant_id = :t "
            "   AND l.user_id IS NOT NULL AND COALESCE(l.active, true) "
            "   AND COALESCE(l.won_status, 'pending') NOT IN ('won', 'lost')"
            + _person("l.user_id", comercial)
            + " GROUP BY 1 ORDER BY 2 DESC, 1"
        ),
        {"t": tenant, "c": comercial},
    ).all()

    report = _base(
        "atencion",
        "Reparto de consultas y primera atención",
        "¿Qué consultas esperan dueño o atención, cuánto se tarda y a quién conviene asignarlas?",
        today,
        start,
        end,
        comercial,
        db,
        tenant,
    )
    pending_columns = [
        col("cuenta", "Consulta", "text"),
        col("canal", "Canal", "text"),
        col("estado", "Estado", "text"),
        col("entrada", "Entrada", "date"),
        col("espera", "Esperando", "text"),
        col("fuera_de_objetivo", "Fuera de objetivo", "text"),
        col("responsable", "Responsable", "text", "Sin asignar"),
        col("sugerido", "Responsable sugerido", "text", "—"),
        col("evidencia", "Evidencia", "text"),
        col("espera_min", "Espera (min laborables)", "int", oculta=True),
        col("objetivo_min", "Objetivo (min)", "int", oculta=True),
        col("odoo", "Odoo", "link"),
    ]
    report["tablas"] = [
        table(
            "pendientes",
            "Consultas que esperan",
            "Primero las que no tienen dueño; después, las asignadas sin gestión humana. La espera"
            " cuenta solo el horario laborable.",
            pending_columns,
            pending[:LIMIT],
        ),
        table(
            "tarde",
            "Atendidas fuera de objetivo",
            "Consultas del periodo cuya primera gestión humana superó el objetivo de su canal.",
            [
                col("cuenta", "Consulta", "text"),
                col("canal", "Canal", "text"),
                col("responsable", "Responsable", "text", "Sin asignar"),
                col("entrada", "Entrada", "date"),
                col("atencion", "Primera atención", "text"),
                col("atencion_min", "Minutos laborables", "int"),
                col("objetivo_min", "Objetivo (min)", "int"),
                col("hasta_asignar_min", "Hasta asignar (min)", "int", "—"),
                col("desde_asignar_min", "De asignar a atender (min)", "int", "—"),
                col("odoo", "Odoo", "link"),
            ],
            late[:LIMIT],
        ),
        table(
            "origen",
            "Por canal de entrada",
            "Minutos laborables hasta la primera gestión humana. «Dentro de objetivo» solo cuenta"
            " los casos evaluables: los atendidos y los pendientes que ya han superado su plazo.",
            [
                col("canal", "Canal", "text"),
                col("solicitudes", "Consultas", "int"),
                col("atendidas", "Atendidas", "int"),
                col("pendientes", "Pendientes", "int"),
                col("mediana_min", "Mediana (min)", "int", "Sin atendidas"),
                col("p90_min", "Percentil 90 (min)", "int", "Sin atendidas"),
                col("objetivo_min", "Objetivo (min)", "int"),
                col("dentro_pct", "Dentro de objetivo", "percent"),
                col("evaluables", "Evaluables", "int"),
                col(
                    "mediana_asignacion_min",
                    "Hasta asignar, mediana (min)",
                    "int",
                    "—",
                    oculta=True,
                ),
                col(
                    "mediana_gestion_min",
                    "De asignar a atender, mediana (min)",
                    "int",
                    "—",
                    oculta=True,
                ),
            ],
            source_rows,
        ),
        table(
            "carga",
            "Carga abierta por comercial",
            "Leads y oportunidades abiertos que tiene asignados cada persona. Es un dato para la"
            " revisión del equipo, no una regla de reparto.",
            [col("comercial", "Comercial", "text"), col("abiertas", "Abiertas", "int")],
            [{"comercial": r[0], "abiertas": int(r[1])} for r in load],
        ),
    ]
    report["limitaciones"] = [
        f"Horario laborable: de lunes a viernes, de {h0} a {h1} h (hora de Madrid). No se conocen"
        " los festivos.",
        "Primera gestión humana: primer mensaje de un usuario interno que no sea una nota, o"
        " primera actividad realizada (se cuenta al cierre de esa jornada). Las respuestas"
        " automáticas y las tareas creadas no cuentan. Si no hay ninguno, vale como gestión la"
        " conversión del lead en oportunidad o su primer presupuesto.",
        "Una consulta atendida solo por teléfono, sin registrarlo en Odoo, sale como pendiente.",
        "Responsable sugerido solo por continuidad de cuenta: no hay especialidad, disponibilidad"
        " ni capacidad declaradas. El cambio de responsable se hace en Odoo.",
    ]
    if not config["configurado"]:
        report["limitaciones"].insert(
            0,
            "Horario y objetivo por defecto (de 9 a 18 h y 240 minutos laborables): un"
            " administrador puede cambiarlos en Ajustes > Atención.",
        )
    return report
