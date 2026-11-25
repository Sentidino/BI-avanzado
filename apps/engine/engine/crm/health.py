"""Informe 14 · Salud de las propuestas y revisión con dirección.

Dos relojes por operación: la última señal del comprador y la última gestión del comercial.
Salen de los metadatos de los mensajes de Odoo (fecha, tipo y autor; nunca el contenido) y de las
actividades. Una nota interna no es avance del comprador: se enseña aparte.

Causas de aviso (umbral estándar del equipo mientras no haya cohortes para derivarlo por etapa):
- Tres seguimientos o más sin respuesta registrada: revisar canal o interlocutor.
- Comprador sin señal registrada desde hace más del umbral, sin espera acordada.
- Un solo interlocutor con un presupuesto enviado: comprobar si falta otra función.
- Cierre previsto movido dos veces o más en las instantáneas.
- Sin compromiso vigente (ninguna actividad pendiente).
Si hay una actividad futura (fecha acordada), se respeta: la operación figura «en espera
acordada» y no se avisa por falta de señal.
"""

import uuid
from collections import defaultdict
from datetime import date, datetime, timedelta
from decimal import Decimal
from typing import Any
from zoneinfo import ZoneInfo

from sqlalchemy import text
from sqlalchemy.orm import Session

from engine.crm.activity import _lead_url, _odoo_base, _person, _text
from engine.crm.alerts import STANDARD
from engine.crm.period_reports import _base, _es, col, table
from engine.db import limit_statement_time

MADRID = ZoneInfo("Europe/Madrid")
FOLLOWUPS = 3
MOVES = 2
LIMIT = 50


def _day(value: datetime | None) -> date | None:
    return value.astimezone(MADRID).date() if value else None


def health(
    db: Session, tenant: uuid.UUID, today: date, comercial: int | None = None
) -> dict[str, Any]:
    limit_statement_time(db)
    threshold = STANDARD.propuesta_dias
    params = {"t": tenant, "c": comercial, "hoy": today}
    rows = db.execute(
        text(
            "SELECT o.oportunidad_id, o.nombre, o.etapa, o.comercial, o.ingreso_esperado, "
            "       m.comprador, m.comercial, m.interna, m.compradores, m.mensajes, "
            "       (SELECT count(*) FROM mart.fact_mensajes x WHERE x.tenant_id = o.tenant_id "
            "          AND x.oportunidad_id = o.oportunidad_id AND x.parte = 'comercial' "
            "          AND NOT x.interna AND x.fecha > COALESCE(m.comprador, '-infinity')), "
            "       a.ultima_hecha, a.proxima, a.proxima_resumen, "
            "       EXISTS (SELECT 1 FROM raw.sale_order s WHERE s.tenant_id = o.tenant_id "
            "          AND s.opportunity_id = o.oportunidad_id AND s.state = 'sent'), "
            "       (SELECT GREATEST(count(DISTINCT p.fecha_prevista) - 1, 0) "
            "          FROM pipeline_snapshots p WHERE p.tenant_id = o.tenant_id "
            "           AND p.oportunidad_id = o.oportunidad_id AND p.fecha_prevista IS NOT NULL) "
            "  FROM mart.fact_oportunidades o "
            "  LEFT JOIN ("
            "      SELECT oportunidad_id, "
            "             max(fecha) FILTER (WHERE parte = 'comprador' AND NOT interna) "
            "                 AS comprador,"
            "             max(fecha) FILTER (WHERE parte = 'comercial' AND NOT interna) "
            "                 AS comercial,"
            "             max(fecha) FILTER (WHERE interna) AS interna, "
            "             count(DISTINCT autor_id) FILTER (WHERE parte = 'comprador') "
            "                 AS compradores,"
            "             count(*) AS mensajes "
            "        FROM mart.fact_mensajes WHERE tenant_id = :t GROUP BY oportunidad_id"
            "  ) m ON m.oportunidad_id = o.oportunidad_id "
            "  LEFT JOIN LATERAL ("
            "      SELECT max(fecha_realizada) FILTER (WHERE realizada) AS ultima_hecha, "
            "             min(fecha_limite) FILTER (WHERE NOT realizada) AS proxima, "
            "             (array_agg(resumen ORDER BY fecha_limite) "
            "                 FILTER (WHERE NOT realizada))[1] AS proxima_resumen "
            "        FROM mart.fact_actividades x WHERE x.tenant_id = o.tenant_id "
            "         AND x.oportunidad_id = o.oportunidad_id"
            "  ) a ON true "
            " WHERE o.tenant_id = :t AND o.estado = 'abierta' AND o.activa"
            + _person("o.comercial_id", comercial)
        ),
        params,
    ).all()
    base = _odoo_base(db, tenant)
    operations = []
    for r in rows:
        buyer, seller, internal = _day(r[5]), _day(r[6]), _day(r[7])
        last_done = r[11]
        seller_last = max((d for d in (seller, last_done) if d), default=None)
        next_date = r[12]
        followups = int(r[10] or 0)
        buyers = int(r[8] or 0)
        moves = int(r[15] or 0)
        waiting = next_date is not None and next_date >= today
        since_buyer = (today - buyer).days if buyer else None
        causes = []
        if followups >= FOLLOWUPS:
            causes.append(
                f"{followups} seguimientos sin respuesta registrada: revisar canal o interlocutor"
            )
        if not waiting and (since_buyer is None or since_buyer > threshold):
            causes.append(
                "Sin señal registrada del comprador"
                if since_buyer is None
                else f"Comprador sin señal desde hace {since_buyer} días"
            )
        if r[14] and buyers == 1:
            causes.append("Un solo interlocutor con presupuesto enviado: ¿falta otra función?")
        if moves >= MOVES:
            causes.append(f"Cierre previsto movido {moves} veces")
        if next_date is None:
            causes.append("Sin compromiso vigente")
        evidence = []
        if internal and (buyer is None or internal > buyer):
            evidence.append("Nota interna posterior a la última señal: no es avance del comprador")
        if waiting:
            evidence.append(f"Espera acordada hasta el {next_date.isoformat()}")
        operations.append(
            {
                "oportunidad_id": int(r[0]),
                "oportunidad": r[1],
                "etapa": r[2] or "Sin etapa",
                "comercial": r[3],
                "importe": _text(Decimal(r[4] or 0)),
                "ultima_senal_comprador": buyer.isoformat() if buyer else None,
                "ultima_gestion_comercial": seller_last.isoformat() if seller_last else None,
                "seguimientos_sin_respuesta": followups,
                "compromiso": r[13] if next_date else None,
                "dias_hasta_hito": (next_date - today).days if next_date else None,
                "aplazamientos": moves,
                "interlocutores": buyers,
                "causa": "; ".join(causes) if causes else None,
                "evidencia": "; ".join(evidence) if evidence else None,
                "odoo": {"text": "Abrir", "href": _lead_url(base, int(r[0]))} if base else None,
            }
        )
    operations.sort(key=lambda o: (o["causa"] is None, -Decimal(o["importe"] or 0)))
    flagged = [o for o in operations if o["causa"]]

    groups: dict[tuple[str, str], list[dict[str, Any]]] = defaultdict(list)
    for op in flagged:
        for cause in op["causa"].split("; "):
            # Agrupa por la causa sin cifras («Comprador sin señal desde hace N días»).
            key = cause.split(" desde hace ")[0].split(":")[0]
            key = "Seguimientos sin respuesta" if "seguimientos" in key else key
            key = "Cierre previsto movido varias veces" if key.startswith("Cierre") else key
            groups[(op["etapa"], key)].append(op)
    direction_rows = [
        {
            "etapa": stage,
            "causa": cause,
            "operaciones": len(ops),
            "importe": _text(sum((Decimal(o["importe"] or 0) for o in ops), Decimal(0))),
        }
        for (stage, cause), ops in sorted(groups.items(), key=lambda item: (-len(item[1]), item[0]))
    ]

    coverage = db.execute(
        text(
            "SELECT count(*), count(DISTINCT oportunidad_id), "
            "       count(*) FILTER (WHERE parte = 'comprador'), "
            "       count(*) FILTER (WHERE parte = 'automatica'), "
            "       (SELECT count(*) FROM raw.res_users u WHERE u.tenant_id = :t) "
            "  FROM mart.fact_mensajes WHERE tenant_id = :t AND fecha >= :desde"
        ),
        {"t": tenant, "desde": today - timedelta(days=90)},
    ).one()
    report = _base(
        "salud",
        "Salud de las propuestas y revisión con dirección",
        "¿Qué operaciones abiertas necesitan ayuda y por qué, con la última señal del"
        " comprador y del comercial?",
        today,
        today,
        today,
        comercial,
        db,
        tenant,
    )
    report["alcance"] = (
        report["alcance"].split(",")[0] + f", oportunidades abiertas a {_es(today)}."
    )
    report["tablas"] = [
        table(
            "operaciones",
            "Operaciones abiertas",
            f"Primero las que tienen una causa de aviso, por importe. Umbral de seguimiento:"
            f" {threshold} días (estándar del equipo).",
            [
                col("oportunidad", "Oportunidad", "text"),
                col("etapa", "Etapa", "text"),
                col("comercial", "Comercial", "text"),
                col("importe", "Importe", "money"),
                col(
                    "ultima_senal_comprador",
                    "Última señal del comprador",
                    "date",
                    "Sin señal registrada",
                ),
                col(
                    "ultima_gestion_comercial", "Última gestión comercial", "date", "Sin registrar"
                ),
                col("seguimientos_sin_respuesta", "Seguimientos sin respuesta", "int"),
                col("compromiso", "Compromiso vigente", "text", "Ninguno"),
                col("dias_hasta_hito", "Días hasta el hito", "int", "—", oculta=True),
                col("aplazamientos", "Cierre movido", "int", oculta=True),
                col("interlocutores", "Interlocutores", "int", oculta=True),
                col("causa", "Causa del aviso", "text", "Sin aviso"),
                col("evidencia", "Evidencia", "text", "—", oculta=True),
                col("odoo", "Odoo", "link"),
            ],
            operations[:LIMIT],
        ),
        table(
            "direccion",
            "Para dirección: bloqueos por etapa y causa",
            "Dónde conviene ayudar al comercial. Una operación puede tener varias causas.",
            [
                col("etapa", "Etapa", "text"),
                col("causa", "Causa", "text"),
                col("operaciones", "Operaciones", "int"),
                col("importe", "Importe", "money"),
            ],
            direction_rows,
        ),
        table(
            "cobertura",
            "Cobertura de las señales (últimos 90 días)",
            "Sin correo sincronizado, la falta de señal puede ser falta de datos.",
            [
                col("canal", "Canal", "text"),
                col("n", "Registros", "int", "—"),
                col("nota", "Nota", "text"),
            ],
            [
                {
                    "canal": "Mensajes de Odoo (metadatos)",
                    "n": int(coverage[0]),
                    "nota": f"{int(coverage[1])} oportunidades con mensajes;"
                    f" {int(coverage[2])} del comprador.",
                },
                {
                    "canal": "Respuestas automáticas detectadas",
                    "n": int(coverage[3]),
                    "nota": "Solo las versiones de Odoo que las marcan (fuera de la oficina).",
                },
                {
                    "canal": "Usuarios internos conocidos",
                    "n": int(coverage[4]),
                    "nota": "Sirven para saber si el autor de un mensaje es de la casa.",
                },
                {
                    "canal": "Llamadas y WhatsApp",
                    "n": None,
                    "nota": "No integrados: solo cuentan si se registran como actividad.",
                },
            ],
        ),
    ]
    report["limitaciones"] = [
        f"Umbral de seguimiento estándar del equipo ({threshold} días): aún no hay cohortes para"
        " derivar el tiempo típico de cada etapa.",
        "Señales del comprador: correos entrantes y comentarios de personas que no son usuarios"
        " internos. Solo se leen fecha, tipo y autor; nunca el contenido.",
        "La espera acordada se toma de la próxima actividad con fecha futura.",
    ]
    return report
