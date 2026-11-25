"""Informe 10 · A qué leads dedicar tiempo esta semana.

Dos ejes por cuenta (lead u oportunidad abierta), valorados por separado:

- Encaje: lo define cada cliente en Ajustes (sectores y zonas prioritarios, banda de plantilla).
  Alto si cumple todos los criterios configurados; bajo si incumple alguno; desconocido si falta
  algún dato o no hay criterios. El sector y la zona salen del contacto de Odoo o, si faltan, de
  lo registrado en la app; la plantilla, solo de la app.
- Interés: señales del comprador con fecha. Alto si hay una respuesta suya dentro de la vigencia
  configurada o una reunión futura. Sin señal vigente, desconocido. Una llamada o un correo
  nuestro miden esfuerzo comercial, no interés.

La prioridad ordena el trabajo; no es una probabilidad de cierre.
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
MEETING = "(a.activity_type_id_name ~* '(reuni|meeting|cita|visita|demo)')"
LIMIT = 100
HIGH, LOW, UNKNOWN = "Alto", "Bajo", "Desconocido"

# Celdas de la matriz, en orden de prioridad, con su próxima acción.
CELLS: list[tuple[str, str, str, str]] = [
    ("solicitud", "Solicitud sin respuesta", "", "Responder hoy y aclarar la necesidad"),
    ("alto_alto", "Encaje alto e interés alto", "", "Preparar la conversación de cualificación"),
    (
        "interes",
        "Interés alto, encaje por confirmar",
        "",
        "Responder y aclarar la necesidad y el tamaño",
    ),
    ("encaje", "Encaje alto, interés desconocido", "", "Identificar interlocutor y vía de entrada"),
    ("enriquecer", "Sin evidencia en los dos ejes", "", "Enriquecer un dato: {dato}"),
    ("bajo", "Encaje bajo", "", "No dedicar tiempo esta semana salvo señal nueva"),
]
CELL_LABEL = {key: label for key, label, _, _ in CELLS}
CELL_ACTION = {key: action for key, _, _, action in CELLS}
CELL_RANK = {key: index for index, (key, _, _, _) in enumerate(CELLS)}


def load_config(db: Session, tenant: uuid.UUID) -> dict[str, Any]:
    row = db.execute(
        text(
            "SELECT sectores, zonas, plantilla_min, plantilla_max, interes_dias "
            "  FROM crm_fit_config WHERE tenant_id = :t"
        ),
        {"t": tenant},
    ).one_or_none()
    if row is None:
        return {"sectores": [], "zonas": [], "min": None, "max": None, "dias": 30}
    return {
        "sectores": list(row[0] or []),
        "zonas": list(row[1] or []),
        "min": row[2],
        "max": row[3],
        "dias": int(row[4] or 30),
    }


def fit(
    config: dict[str, Any], sector: str | None, zone: str | None, staff: int | None
) -> tuple[str, list[str], str | None]:
    """Encaje, evidencias y el primer dato que falta (para enriquecer)."""
    checks: list[tuple[str, bool | None, str]] = []
    if config["sectores"]:
        wanted = {normalize(s) for s in config["sectores"]}
        ok = None if not sector else normalize(sector) in wanted
        checks.append(("sector", ok, f"sector {sector}" if sector else "sector sin dato"))
    if config["zonas"]:
        wanted = {normalize(z) for z in config["zonas"]}
        ok = None if not zone else normalize(zone) in wanted
        checks.append(("zona", ok, f"zona {zone}" if zone else "zona sin dato"))
    if config["min"] is not None or config["max"] is not None:
        low = config["min"] if config["min"] is not None else 0
        high = config["max"] if config["max"] is not None else 10**9
        ok = None if staff is None else low <= staff <= high
        checks.append(
            ("plantilla", ok, f"{staff} empleados" if staff is not None else "plantilla sin dato")
        )
    if not checks:
        return UNKNOWN, ["sin criterios de encaje configurados"], None
    evidence = [label for _, _, label in checks]
    missing = next((name for name, ok, _ in checks if ok is None), None)
    if any(ok is False for _, ok, _ in checks):
        return LOW, evidence, missing
    if missing:
        return UNKNOWN, evidence, missing
    return HIGH, evidence, None


def _day(value: datetime | None) -> date | None:
    return value.astimezone(MADRID).date() if value else None


def priority(
    db: Session, tenant: uuid.UUID, today: date, comercial: int | None = None
) -> dict[str, Any]:
    limit_statement_time(db)
    config = load_config(db, tenant)
    rows = db.execute(
        text(
            "SELECT l.odoo_id, COALESCE(nullif(trim(l.partner_name), ''), l.name), l.type, "
            "       l.user_id_name, l.expected_revenue, l.source_id_name, "
            "       COALESCE(f.sector, c.sector), COALESCE(f.zona, c.provincia, c.pais), "
            "       f.plantilla, m.comprador, m.comercial, "
            "       (SELECT min(a.date_deadline) FROM raw.mail_activity a "
            "         WHERE a.tenant_id = l.tenant_id AND a.res_model = 'crm.lead' "
            "           AND a.res_id = l.odoo_id AND COALESCE(a.active, true) "
            f"          AND a.date_done IS NULL AND a.date_deadline >= :hoy AND {MEETING}), "
            "       (SELECT min(a.date_deadline) FROM raw.mail_activity a "
            "         WHERE a.tenant_id = l.tenant_id AND a.res_model = 'crm.lead' "
            "           AND a.res_id = l.odoo_id AND COALESCE(a.active, true) "
            "           AND a.date_done IS NULL), "
            "       (SELECT count(*) FROM raw.mail_activity a "
            "         WHERE a.tenant_id = l.tenant_id AND a.res_model = 'crm.lead' "
            f"          AND a.res_id = l.odoo_id AND {MEETING}) "
            "  FROM raw.crm_lead l "
            "  LEFT JOIN mart.dim_cliente c ON c.tenant_id = l.tenant_id "
            "        AND c.cliente_id = l.partner_id "
            "  LEFT JOIN crm_account_facts f ON f.tenant_id = l.tenant_id "
            "        AND f.oportunidad_id = l.odoo_id "
            "  LEFT JOIN ("
            "      SELECT oportunidad_id, "
            "             max(fecha) FILTER (WHERE parte = 'comprador' AND NOT interna) "
            "                 AS comprador, "
            "             max(fecha) FILTER (WHERE parte = 'comercial' AND NOT interna) "
            "                 AS comercial "
            "        FROM mart.fact_mensajes WHERE tenant_id = :t GROUP BY oportunidad_id"
            "  ) m ON m.oportunidad_id = l.odoo_id "
            " WHERE l.tenant_id = :t AND COALESCE(l.active, true) "
            "   AND COALESCE(l.won_status, 'pending') NOT IN ('won', 'lost') "
            "   AND NOT (l.won_status IS NULL AND COALESCE(l.probability, 0) >= 100)"
            + _person("l.user_id", comercial)
        ),
        {"t": tenant, "c": comercial, "hoy": today},
    ).all()
    base = _odoo_base(db, tenant)
    valid_from = today - timedelta(days=config["dias"])
    queue: list[dict[str, Any]] = []
    cohorts: dict[str, dict[str, int]] = {key: {"n": 0, "r": 0, "m": 0} for key in CELL_RANK}
    for r in rows:
        level, fit_evidence, missing = fit(config, r[6], r[7], r[8])
        buyer, seller, meeting, next_date = _day(r[9]), _day(r[10]), r[11], r[12]
        signals = []
        if meeting:
            signals.append(f"reunión el {_es(meeting)}")
        if buyer and buyer >= valid_from:
            signals.append(f"respuesta del comprador el {_es(buyer)}")
        elif buyer:
            signals.append(f"última respuesta el {_es(buyer)}, ya no vigente")
        interest = HIGH if meeting or (buyer and buyer >= valid_from) else UNKNOWN
        unanswered = bool(
            buyer and buyer >= valid_from and (r[10] is None or r[9] > r[10]) and not meeting
        )
        if unanswered:
            cell = "solicitud"
        elif level == LOW:
            cell = "bajo"
        elif level == HIGH and interest == HIGH:
            cell = "alto_alto"
        elif interest == HIGH:
            cell = "interes"
        elif level == HIGH:
            cell = "encaje"
        else:
            cell = "enriquecer"
        action = CELL_ACTION[cell].format(dato=missing or "interlocutor")
        cohort = cohorts[cell]
        cohort["n"] += 1
        cohort["r"] += 1 if buyer else 0
        cohort["m"] += 1 if int(r[13] or 0) else 0
        queue.append(
            {
                "oportunidad_id": int(r[0]),
                "cuenta": r[1],
                "tipo": "Oportunidad" if r[2] == "opportunity" else "Lead",
                "comercial": r[3],
                "encaje": level,
                "interes": interest,
                "evidencia": "; ".join([*signals, *fit_evidence])
                + (f"; origen {r[5]}" if r[5] else ""),
                "motivo": CELL_LABEL[cell],
                "proxima_accion": action,
                "compromiso": next_date.isoformat() if next_date else None,
                "ultimo_contacto_nuestro": seller.isoformat() if seller else None,
                "importe": _text(Decimal(r[4])) if r[4] is not None else None,
                "odoo": {"text": "Abrir", "href": _lead_url(base, int(r[0]))} if base else None,
                "_rank": CELL_RANK[cell],
            }
        )
    # Primero las solicitudes sin respuesta; dentro de cada celda, los compromisos con fecha.
    queue.sort(key=lambda q: (q["_rank"], q["compromiso"] or "9999", q["cuenta"] or ""))
    for item in queue:
        item.pop("_rank")

    staff = None
    if config["min"] is not None or config["max"] is not None:
        top = config["max"] if config["max"] is not None else "sin tope"
        staff = f"de {config['min'] if config['min'] is not None else 0} a {top} empleados"
    criteria: list[dict[str, Any]] = [
        {"criterio": "Sectores prioritarios", "valor": ", ".join(config["sectores"]) or None},
        {"criterio": "Zonas prioritarias", "valor": ", ".join(config["zonas"]) or None},
        {"criterio": "Plantilla", "valor": staff},
        {"criterio": "Vigencia de una señal de interés", "valor": f"{config['dias']} días"},
    ]
    configured = bool(
        config["sectores"]
        or config["zonas"]
        or config["min"] is not None
        or config["max"] is not None
    )
    report = _base(
        "prioridad",
        "A qué leads dedicar tiempo esta semana",
        "¿Qué cuentas merecen tiempo esta semana, por qué y cuál es el siguiente paso?",
        today,
        today,
        today,
        comercial,
        db,
        tenant,
    )
    report["alcance"] = (
        report["alcance"].split(",")[0] + f", leads y oportunidades abiertos a {_es(today)}."
    )
    report["tablas"] = [
        table(
            "cola",
            "Cola de la semana",
            "Por orden de prioridad. La prioridad ordena el trabajo: no es una probabilidad de"
            " cierre.",
            [
                col("cuenta", "Cuenta", "text"),
                col("comercial", "Comercial", "text", "Sin asignar"),
                col("encaje", "Encaje", "text"),
                col("interes", "Interés", "text"),
                col("motivo", "Motivo de prioridad", "text"),
                col("proxima_accion", "Próxima acción", "text"),
                col("evidencia", "Evidencia", "text"),
                col("compromiso", "Compromiso con fecha", "date", "Ninguno"),
                col("tipo", "Tipo", "text", oculta=True),
                col(
                    "ultimo_contacto_nuestro",
                    "Nuestro último contacto",
                    "date",
                    "Sin registrar",
                    oculta=True,
                ),
                col("importe", "Importe", "money", "Sin importe", oculta=True),
                col("odoo", "Odoo", "link"),
            ],
            queue[:LIMIT],
        ),
        table(
            "cohortes",
            "Para evaluar la regla",
            "Cuentas abiertas de cada grupo de prioridad, cuántas han respondido alguna vez y"
            " cuántas tienen alguna reunión.",
            [
                col("grupo", "Grupo de prioridad", "text"),
                col("cuentas", "Cuentas", "int"),
                col("con_respuesta", "Con respuesta", "int"),
                col("con_reunion", "Con reunión", "int"),
            ],
            [
                {
                    "grupo": CELL_LABEL[key],
                    "cuentas": cohorts[key]["n"],
                    "con_respuesta": cohorts[key]["r"],
                    "con_reunion": cohorts[key]["m"],
                }
                for key in CELL_RANK
            ],
        ),
        table(
            "criterios",
            "Criterios de encaje",
            "Los define la administración en Ajustes > Encaje.",
            [col("criterio", "Criterio", "text"), col("valor", "Valor", "text", "Sin configurar")],
            criteria,
        ),
    ]
    report["limitaciones"] = [
        "Interés: respuestas del comprador (solo su fecha, nunca el contenido) y reuniones"
        " futuras. Peticiones de demo o de propuesta por otros canales no se ven.",
        "La plantilla no está en Odoo: sale de lo que se registre en la app.",
    ]
    if not configured:
        report["limitaciones"].insert(
            0,
            "No hay criterios de encaje configurados: el encaje es «Desconocido» en todas las"
            " cuentas. Un administrador puede definirlos en Ajustes > Encaje.",
        )
    return report
