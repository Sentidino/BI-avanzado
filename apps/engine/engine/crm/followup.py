"""Informe 11 · Qué seguimiento corresponde hoy.

Una fila por seguimiento pendiente de las oportunidades abiertas. El motor decide qué toca y
cuándo, por reglas; Claude solo redacta el texto sugerido.

Reglas, por orden:
1. Petición de no contacto (registrada en la app): se suprime el recordatorio.
2. Cita confirmada (actividad pendiente de tipo reunión, cita, visita o demo con fecha futura):
   toca preparar la reunión, no insistir.
3. Respuesta humana del comprador posterior al último intento: se pausa la cadencia y toca
   atender la respuesta. Una respuesta automática no pausa nada.
4. Fecha acordada (próxima actividad con fecha): manda sobre la cadencia estándar.
5. Tres intentos o más sin respuesta: revisar canal o interlocutor antes de insistir.
6. Cadencia estándar: el último intento más un intervalo en días laborables.
Las oportunidades de una misma cuenta con el mismo motivo se agrupan en un solo seguimiento.
"""

import uuid
from datetime import date, datetime, timedelta
from decimal import Decimal
from typing import Any
from zoneinfo import ZoneInfo

from sqlalchemy import text
from sqlalchemy.orm import Session

from engine.crm.activity import _lead_url, _odoo_base, _person, _text
from engine.crm.linkedin import normalize
from engine.crm.period_reports import _base, _es, col, table
from engine.db import limit_statement_time

MADRID = ZoneInfo("Europe/Madrid")
CADENCE_WORKDAYS = 3
MAX_ATTEMPTS = 3
HORIZON_DAYS = 7
MEETING = "(x.tipo ~* '(reuni|meeting|cita|visita|demo)')"
CHANNELS = {"correo": "Correo", "telefono": "Teléfono"}


def add_workdays(day: date, workdays: int) -> date:
    """Suma días laborables (lunes a viernes). No conoce los festivos."""
    current = day
    while workdays > 0:
        current += timedelta(days=1)
        if current.weekday() < 5:
            workdays -= 1
    return current


def _day(value: datetime | None) -> date | None:
    return value.astimezone(MADRID).date() if value else None


def _channels(has_mail: bool, has_phone: bool, allowed: str) -> str | None:
    available = [
        label
        for key, label in CHANNELS.items()
        if (has_mail if key == "correo" else has_phone) and allowed in ("cualquiera", key)
    ]
    return " y ".join(available) if available else None


def followups(
    db: Session, tenant: uuid.UUID, today: date, comercial: int | None = None
) -> dict[str, Any]:
    limit_statement_time(db)
    rows = db.execute(
        text(
            "SELECT o.oportunidad_id, o.nombre, o.etapa, o.comercial, o.ingreso_esperado, "
            "       o.cliente_id, o.empresa_nombre, nullif(trim(o.referido), ''), "
            "       o.tiene_correo, o.tiene_telefono, "
            "       m.comprador, m.comercial, m.automatica, m.mensajes, "
            "       (SELECT count(*) FROM mart.fact_mensajes y WHERE y.tenant_id = o.tenant_id "
            "          AND y.oportunidad_id = o.oportunidad_id AND y.parte = 'comercial' "
            "          AND NOT y.interna AND y.fecha > COALESCE(m.comprador, '-infinity')), "
            "       a.ultima_hecha, a.proxima, a.proxima_resumen, a.cita, a.reuniones, "
            "       EXISTS (SELECT 1 FROM raw.sale_order s WHERE s.tenant_id = o.tenant_id "
            "          AND s.opportunity_id = o.oportunidad_id AND s.state = 'sent'), "
            "       COALESCE(p.no_contactar, false), COALESCE(p.canal, 'cualquiera') "
            "  FROM mart.fact_oportunidades o "
            "  LEFT JOIN ("
            "      SELECT oportunidad_id, "
            "             max(fecha) FILTER (WHERE parte = 'comprador' AND NOT interna) "
            "                 AS comprador, "
            "             max(fecha) FILTER (WHERE parte = 'comercial' AND NOT interna) "
            "                 AS comercial, "
            "             max(fecha) FILTER (WHERE parte = 'automatica') AS automatica, "
            "             count(*) AS mensajes "
            "        FROM mart.fact_mensajes WHERE tenant_id = :t GROUP BY oportunidad_id"
            "  ) m ON m.oportunidad_id = o.oportunidad_id "
            "  LEFT JOIN LATERAL ("
            "      SELECT max(x.fecha_realizada) FILTER (WHERE x.realizada) AS ultima_hecha, "
            "             min(x.fecha_limite) FILTER (WHERE NOT x.realizada) AS proxima, "
            "             (array_agg(x.resumen ORDER BY x.fecha_limite) "
            "                 FILTER (WHERE NOT x.realizada))[1] AS proxima_resumen, "
            f"            min(x.fecha_limite) FILTER (WHERE NOT x.realizada AND {MEETING} "
            "                 AND x.fecha_limite >= :hoy) AS cita, "
            f"            count(*) FILTER (WHERE {MEETING}) AS reuniones "
            "        FROM mart.fact_actividades x WHERE x.tenant_id = o.tenant_id "
            "         AND x.oportunidad_id = o.oportunidad_id"
            "  ) a ON true "
            "  LEFT JOIN crm_followup_prefs p ON p.tenant_id = o.tenant_id "
            "        AND p.oportunidad_id = o.oportunidad_id "
            " WHERE o.tenant_id = :t AND o.estado = 'abierta' AND o.activa"
            + _person("o.comercial_id", comercial)
        ),
        {"t": tenant, "c": comercial, "hoy": today},
    ).all()
    base = _odoo_base(db, tenant)
    items: list[dict[str, Any]] = []
    paused: list[dict[str, Any]] = []
    stats: dict[str, dict[str, int]] = {}
    for r in rows:
        buyer, seller, auto = _day(r[10]), _day(r[11]), _day(r[12])
        attempts = int(r[14] or 0)
        last_done, next_date, meeting = r[15], r[16], r[18]
        last_attempt = max((d for d in (seller, last_done) if d), default=None)
        sent = bool(r[20])
        if sent:
            reason = "Propuesta enviada"
        elif r[7] and buyer is None:
            reason = "Referido: pedir presentación al prescriptor"
        else:
            reason = "Oportunidad abierta"
        stat = stats.setdefault(reason, {"n": 0, "respuestas": 0, "reuniones": 0})
        stat["n"] += 1
        stat["respuestas"] += 1 if buyer else 0
        stat["reuniones"] += 1 if int(r[19] or 0) else 0

        answered = buyer is not None and attempts == 0 and (last_done is None or last_done <= buyer)
        if buyer and answered:
            reply = f"Respuesta humana el {_es(buyer)}"
        elif auto and (buyer is None or auto > buyer):
            reply = f"Respuesta automática el {_es(auto)}: no cuenta como respuesta"
        elif buyer:
            reply = f"Última respuesta el {_es(buyer)}; sin respuesta a lo posterior"
        else:
            reply = None
        common = {
            "oportunidad_id": int(r[0]),
            "oportunidad": r[1],
            "cuenta": r[6],
            "comercial": r[3],
            "importe": _text(Decimal(r[4] or 0)),
            "motivo": reason,
            "ultimo_intento": last_attempt.isoformat() if last_attempt else None,
            "respuesta": reply,
            "canal": _channels(bool(r[8]), bool(r[9]), r[22]),
            "odoo": {"text": "Abrir", "href": _lead_url(base, int(r[0]))} if base else None,
        }
        if r[21]:
            paused.append({**common, "causa": "El cliente ha pedido que no se le contacte"})
            continue
        note = None
        if meeting:
            action, due = "Preparar la reunión", meeting
        elif answered:
            action, due = "Atender la respuesta: cadencia en pausa", today
        elif next_date:
            action, due = f"Fecha acordada: {r[17] or 'actividad pendiente'}", next_date
        elif attempts >= MAX_ATTEMPTS:
            action, due = f"Revisar canal o interlocutor ({attempts} intentos sin respuesta)", today
        else:
            due = add_workdays(last_attempt, CADENCE_WORKDAYS) if last_attempt else today
            action = "Seguimiento estándar" if last_attempt else "Primer contacto"
            if not int(r[13] or 0):
                note = "Sin mensajes sincronizados de esta oportunidad: revisar antes de insistir"
        items.append(
            {
                **common,
                "que_toca": action,
                "fecha_recomendada": due.isoformat(),
                "nota": note,
                "otras_de_la_cuenta": 0,
                "_account": r[5] if r[5] is not None else normalize(r[6] or "") or f"op{r[0]}",
                "_standard": action in ("Seguimiento estándar", "Primer contacto"),
            }
        )
    # Una cuenta, un seguimiento: las demás oportunidades con el mismo motivo se agrupan.
    kept: dict[tuple[Any, str], dict[str, Any]] = {}
    result: list[dict[str, Any]] = []
    for item in sorted(items, key=lambda i: -Decimal(i["importe"] or 0)):
        key = (item["_account"], item["motivo"])
        if item["_standard"] and key in kept:
            kept[key]["otras_de_la_cuenta"] += 1
            continue
        if item["_standard"]:
            kept[key] = item
        result.append(item)
    for item in result:
        item.pop("_account")
        item.pop("_standard")
    result.sort(key=lambda i: (i["fecha_recomendada"], -Decimal(i["importe"] or 0)))
    horizon = (today + timedelta(days=HORIZON_DAYS)).isoformat()
    due_now = [i for i in result if i["fecha_recomendada"] <= today.isoformat()]
    soon = [i for i in result if today.isoformat() < i["fecha_recomendada"] <= horizon]

    columns = [
        col("oportunidad", "Oportunidad", "text"),
        col("cuenta", "Cuenta", "text", "Sin cuenta"),
        col("comercial", "Comercial", "text"),
        col("motivo", "Motivo del contacto", "text"),
        col("que_toca", "Qué toca", "text"),
        col("fecha_recomendada", "Fecha recomendada", "date"),
        col("ultimo_intento", "Último intento", "date", "Sin intentos registrados"),
        col("respuesta", "Respuesta conocida", "text", "Sin respuesta registrada"),
        col("canal", "Canal disponible", "text", "Sin canal disponible"),
        col("importe", "Importe", "money", oculta=True),
        col("otras_de_la_cuenta", "Otras de la cuenta", "int", oculta=True),
        col("nota", "Nota", "text", "—", oculta=True),
        col("odoo", "Odoo", "link"),
    ]
    report = _base(
        "seguimiento",
        "Qué seguimiento corresponde hoy",
        "¿A quién hay que escribir o llamar hoy, por qué y por qué canal?",
        today,
        today,
        today,
        comercial,
        db,
        tenant,
    )
    report["alcance"] = report["alcance"].split(",")[0] + f", seguimientos a {_es(today)}."
    report["tablas"] = [
        table(
            "hoy",
            "Para hoy",
            "Seguimientos cuya fecha recomendada es hoy o ya ha pasado. Una fecha acordada manda"
            " sobre la cadencia estándar.",
            columns,
            due_now,
        ),
        table(
            "proximos",
            f"Próximos {HORIZON_DAYS} días",
            "Lo que viene, para no adelantarse a una fecha acordada.",
            columns,
            soon,
        ),
        table(
            "suprimidos",
            "Sin recordatorios",
            "Oportunidades con petición de no contacto registrada en la app.",
            [
                col("oportunidad", "Oportunidad", "text"),
                col("cuenta", "Cuenta", "text", "Sin cuenta"),
                col("comercial", "Comercial", "text"),
                col("causa", "Causa", "text"),
            ],
            paused,
        ),
        table(
            "medicion",
            "Medición por motivo",
            "Oportunidades abiertas de cada motivo, cuántas tienen alguna respuesta humana y"
            " cuántas alguna reunión registrada.",
            [
                col("motivo", "Motivo", "text"),
                col("oportunidades", "Oportunidades", "int"),
                col("con_respuesta", "Con respuesta humana", "int"),
                col("con_reunion", "Con reunión", "int"),
            ],
            [
                {
                    "motivo": reason,
                    "oportunidades": s["n"],
                    "con_respuesta": s["respuestas"],
                    "con_reunion": s["reuniones"],
                }
                for reason, s in sorted(stats.items())
            ],
        ),
    ]
    report["limitaciones"] = [
        f"Cadencia estándar: {CADENCE_WORKDAYS} días laborables tras el último intento. No tiene"
        " en cuenta festivos y aún no se configura por equipo.",
        "Intentos y respuestas salen de los metadatos de los mensajes de Odoo (fecha, tipo y"
        " autor) y de las actividades; las llamadas solo cuentan si se registran.",
        "Una cita se reconoce por el tipo de actividad: reunión, cita, visita o demo.",
    ]
    return report
