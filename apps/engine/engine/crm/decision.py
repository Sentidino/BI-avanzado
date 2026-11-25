"""Informe 12 · A quién falta incorporar para cerrar una propuesta.

Para una oportunidad: quién pide, usa, evalúa y aprueba la compra, qué necesita el cliente, con
qué criterio adjudica y cuál es el próximo compromiso de cada parte. Cada dato va marcado como
confirmado, pendiente o hipótesis. Son datos propios de la app: los registra el comercial.

El motor señala un único bloqueo prioritario, por reglas:
1. Con un presupuesto enviado y sin aprobador confirmado: falta quien autoriza el gasto.
2. Sin evaluador confirmado.
3. Sin criterio de adjudicación confirmado.
4. Sin necesidad confirmada.
5. Sin próximo compromiso del cliente con fecha.
El cargo de una persona no acredita autoridad de compra: solo cuenta lo confirmado.
"""

import uuid
from datetime import date
from decimal import Decimal
from typing import Any

from sqlalchemy import text
from sqlalchemy.orm import Session

from engine.crm.activity import _lead_url, _odoo_base, _person, _text
from engine.crm.period_reports import _base, col, table
from engine.db import limit_statement_time

ROLES = {
    "solicita": "Quién lo pidió",
    "usa": "Quién va a usarlo",
    "evalua": "Quién evalúa la solución",
    "aprueba": "Quién autoriza el gasto",
}
STATES = {"confirmado": "Confirmado", "pendiente": "Pendiente", "hipotesis": "Hipótesis"}
QUOTE_STATES = {
    "draft": "Preparado",
    "sent": "Enviado",
    "sale": "Aceptado",
    "done": "Aceptado",
    "cancel": "Cancelado",
}
APPROVER_QUESTION = (
    "Cuando terminéis de revisarla, ¿quién más necesita verla y qué información le vendría bien"
    " para decidir?"
)

TITLE = "A quién falta incorporar para cerrar"
QUESTION = "¿Quién decide esta compra, qué falta por confirmar y cuál es el bloqueo prioritario?"


def _blocker(
    roles: dict[str, dict[str, Any]], deal: dict[str, Any], sent: bool, today: date
) -> dict[str, Any]:
    def confirmed(role: str) -> bool:
        return roles.get(role, {}).get("estado") == "confirmado"

    if sent and not confirmed("aprueba"):
        return {
            "bloqueo": "Falta confirmar quién autoriza el gasto",
            "motivo": "Hay una propuesta enviada y el aprobador no está confirmado.",
            "pregunta": APPROVER_QUESTION,
        }
    if not confirmed("evalua"):
        return {
            "bloqueo": "Falta confirmar quién evalúa la solución",
            "motivo": "Sin evaluador confirmado no se sabe a quién hay que convencer.",
            "pregunta": "¿Quién va a valorar la propuesta por vuestra parte y qué va a mirar?",
        }
    if deal.get("criterio_estado") != "confirmado" or not deal.get("criterio"):
        return {
            "bloqueo": "Falta el criterio de adjudicación",
            "motivo": "No consta confirmado con qué criterio se va a decidir.",
            "pregunta": "¿Qué criterios vais a usar para decidir entre las opciones?",
        }
    if deal.get("necesidad_estado") != "confirmado" or not deal.get("necesidad"):
        return {
            "bloqueo": "Falta confirmar la necesidad",
            "motivo": "La necesidad del cliente no está confirmada: conviene cualificar antes.",
            "pregunta": "¿Qué problema queréis resolver primero y qué pasa si no se resuelve?",
        }
    due = deal.get("compromiso_cliente_fecha")
    if not deal.get("compromiso_cliente") or due is None or due < today:
        return {
            "bloqueo": "Falta el próximo compromiso del cliente",
            "motivo": "No hay un siguiente paso del cliente con fecha vigente.",
            "pregunta": "¿Qué paso dais vosotros ahora y para cuándo lo vemos?",
        }
    return {
        "bloqueo": "Sin bloqueo registrado",
        "motivo": "Papeles, criterio, necesidad y próximo compromiso constan confirmados.",
        "pregunta": None,
    }


def decision(
    db: Session, tenant: uuid.UUID, today: date, lead: int, comercial: int | None = None
) -> dict[str, Any]:
    limit_statement_time(db)
    report = _base("decision", TITLE, QUESTION, today, today, today, comercial, db, tenant)
    report["oportunidad"] = lead
    row = db.execute(
        text(
            "SELECT o.nombre, o.etapa, o.comercial_id, o.comercial, o.ingreso_esperado, "
            "       o.fecha_prevista, o.empresa_nombre, o.cliente_id IS NOT NULL "
            "  FROM mart.fact_oportunidades o WHERE o.tenant_id = :t AND o.oportunidad_id = :o "
            "   AND o.estado = 'abierta' AND o.activa" + _person("o.comercial_id", comercial)
        ),
        {"t": tenant, "o": lead, "c": comercial},
    ).one_or_none()
    if row is None:
        return {
            **report,
            "alcance": "Oportunidad no disponible.",
            "evaluable": False,
            "tablas": [],
            "limitaciones": ["La oportunidad no existe, está cerrada o no es de esta cartera."],
        }
    saved = db.execute(
        text(
            "SELECT papel, persona, estado, fuente, fecha_confirmacion FROM crm_participants "
            " WHERE tenant_id = :t AND oportunidad_id = :o"
        ),
        {"t": tenant, "o": lead},
    ).all()
    roles = {r[0]: {"persona": r[1], "estado": r[2], "fuente": r[3], "fecha": r[4]} for r in saved}
    deal_row = db.execute(
        text(
            "SELECT necesidad, necesidad_estado, criterio, criterio_estado, compromiso_cliente, "
            "       compromiso_cliente_fecha, compromiso_propio, compromiso_propio_fecha "
            "  FROM crm_deal_maps WHERE tenant_id = :t AND oportunidad_id = :o"
        ),
        {"t": tenant, "o": lead},
    ).one_or_none()
    keys = (
        "necesidad",
        "necesidad_estado",
        "criterio",
        "criterio_estado",
        "compromiso_cliente",
        "compromiso_cliente_fecha",
        "compromiso_propio",
        "compromiso_propio_fecha",
    )
    deal: dict[str, Any] = dict(zip(keys, deal_row, strict=True)) if deal_row else {}
    quotes = db.execute(
        text(
            "SELECT odoo_id, name, state, amount_untaxed, (create_date AT TIME ZONE 'UTC')::date "
            "  FROM raw.sale_order WHERE tenant_id = :t AND opportunity_id = :o "
            " ORDER BY create_date DESC NULLS LAST, odoo_id DESC LIMIT 20"
        ),
        {"t": tenant, "o": lead},
    ).all()
    sent = any(q[2] == "sent" for q in quotes)

    def state(value: str | None, filled: bool) -> str:
        return STATES.get(value or "", "Pendiente") if filled else "Sin registrar"

    map_rows = []
    for role, label in ROLES.items():
        item = roles.get(role, {})
        map_rows.append(
            {
                "papel": label,
                "persona": item.get("persona"),
                "estado": state(item.get("estado"), bool(item)),
                "fuente": item.get("fuente"),
                "fecha_confirmacion": item["fecha"].isoformat() if item.get("fecha") else None,
            }
        )
    path_rows = [
        {
            "dato": "Qué necesita el cliente",
            "valor": deal.get("necesidad"),
            "estado": state(deal.get("necesidad_estado"), bool(deal.get("necesidad"))),
            "fecha": None,
        },
        {
            "dato": "Criterio de adjudicación",
            "valor": deal.get("criterio"),
            "estado": state(deal.get("criterio_estado"), bool(deal.get("criterio"))),
            "fecha": None,
        },
        {
            "dato": "Próximo compromiso del cliente",
            "valor": deal.get("compromiso_cliente"),
            "estado": "Registrado" if deal.get("compromiso_cliente") else "Sin registrar",
            "fecha": deal["compromiso_cliente_fecha"].isoformat()
            if deal.get("compromiso_cliente_fecha")
            else None,
        },
        {
            "dato": "Nuestro próximo compromiso",
            "valor": deal.get("compromiso_propio"),
            "estado": "Registrado" if deal.get("compromiso_propio") else "Sin registrar",
            "fecha": deal["compromiso_propio_fecha"].isoformat()
            if deal.get("compromiso_propio_fecha")
            else None,
        },
    ]
    base = _odoo_base(db, tenant)
    account = row[6] if row[7] else (f"«{row[6]}», sin cliente asociado" if row[6] else None)
    report.update(
        {
            "alcance": f"Oportunidad «{row[0] or lead}».",
            "evaluable": True,
            "comerciales": [{"id": int(row[2]), "nombre": row[3] or f"Comercial n.º {row[2]}"}]
            if row[2] is not None
            else [],
            "tablas": [
                table(
                    "oportunidad",
                    "La oportunidad",
                    "Datos de Odoo.",
                    [
                        col("oportunidad", "Oportunidad", "text"),
                        col("cuenta", "Cuenta", "text", "Sin cliente asociado"),
                        col("etapa", "Etapa", "text"),
                        col("comercial", "Comercial", "text"),
                        col("importe", "Importe", "money"),
                        col("cierre_previsto", "Cierre previsto", "date", "Sin fecha"),
                        col("odoo", "Odoo", "link"),
                    ],
                    [
                        {
                            "oportunidad_id": lead,
                            "oportunidad": row[0],
                            "cuenta": account,
                            "etapa": row[1],
                            "comercial": row[3],
                            "importe": _text(Decimal(row[4] or 0)),
                            "cierre_previsto": row[5].isoformat() if row[5] else None,
                            "odoo": {"text": "Abrir", "href": _lead_url(base, lead)}
                            if base
                            else None,
                        }
                    ],
                ),
                table(
                    "bloqueo",
                    "Bloqueo prioritario",
                    "Uno solo, por reglas del motor.",
                    [
                        col("bloqueo", "Bloqueo", "text"),
                        col("motivo", "Por qué", "text"),
                        col("pregunta", "Pregunta para el interlocutor", "text", "—"),
                    ],
                    [_blocker(roles, deal, sent, today)],
                ),
                table(
                    "papeles",
                    "Quién decide",
                    "Registrado por el comercial en la app. El cargo"
                    " de una persona no acredita autoridad de compra.",
                    [
                        col("papel", "Papel", "text"),
                        col("persona", "Persona", "text", "Sin identificar"),
                        col("estado", "Estado", "text"),
                        col("fuente", "Fuente", "text", "Sin fuente"),
                        col("fecha_confirmacion", "Confirmado el", "date", "—"),
                    ],
                    map_rows,
                ),
                table(
                    "recorrido",
                    "Recorrido hasta la decisión",
                    "Necesidad, criterio y próximo compromiso de cada parte.",
                    [
                        col("dato", "Dato", "text"),
                        col("valor", "Lo que consta", "text", "Sin registrar"),
                        col("estado", "Estado", "text"),
                        col("fecha", "Fecha", "date", "—"),
                    ],
                    path_rows,
                ),
                table(
                    "propuestas",
                    "Propuestas",
                    "Presupuestos de la oportunidad en Odoo.",
                    [
                        col("presupuesto", "Presupuesto", "text"),
                        col("estado", "Estado", "text"),
                        col("importe", "Importe sin IVA", "money"),
                        col("creado", "Creado", "date"),
                    ],
                    [
                        {
                            "presupuesto": q[1] or f"n.º {q[0]}",
                            "estado": QUOTE_STATES.get(q[2] or "", q[2] or "—"),
                            "importe": _text(Decimal(q[3])) if q[3] is not None else None,
                            "creado": q[4].isoformat() if q[4] else None,
                        }
                        for q in quotes
                    ],
                ),
            ],
            "limitaciones": [
                "Papeles, necesidad, criterio y compromisos son datos de la app: valen lo que el"
                " comercial haya registrado y confirmado.",
                "Odoo no guarda cuándo se envía un presupuesto: «enviado» es su estado actual.",
            ],
        }
    )
    return report
