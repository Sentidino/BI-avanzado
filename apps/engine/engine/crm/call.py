"""Preparar la llamada: la ficha de una oportunidad con todo lo que Claude necesita.

El motor reúne y calcula los datos (importes, días, tasas y muestras). Claude solo los interpreta y
redacta el guion, de modo que una oportunidad tiene las mismas cifras en el tablero y en la llamada.
Solo se usan campos estructurados y el título de las actividades: nunca cuerpos de correo ni notas.
"""

import uuid
from datetime import date, timedelta
from decimal import Decimal
from typing import Any

from sqlalchemy import text
from sqlalchemy.orm import Session

from engine.crm.alerts import refresh
from engine.db import limit_statement_time

CENT = Decimal("0.01")
HISTORY_DAYS = 365
MAX_ACTIVITIES = 15
MAX_OPTIONS = 500


def _money(value: Decimal | None) -> str | None:
    return None if value is None else format(Decimal(value).quantize(CENT), "f")


def _number(value: Decimal | None) -> str | None:
    return None if value is None else format(Decimal(value).normalize(), "f")


def _iso(value: date | None) -> str | None:
    return value.isoformat() if value else None


def _odoo_base(db: Session, tenant: uuid.UUID) -> str | None:
    base = db.execute(
        text("SELECT url FROM odoo_connections WHERE tenant_id = :t"), {"t": tenant}
    ).scalar_one_or_none()
    return str(base).rstrip("/") if base else None


def _scope(comercial: int | None) -> str:
    return " AND o.comercial_id = :c" if comercial is not None else ""


def _in_today(db: Session, tenant: uuid.UUID, today: date) -> set[int]:
    """Oportunidades con una tarjeta visible hoy en «Acción de hoy»."""
    rows = db.execute(
        text(
            "SELECT DISTINCT oportunidad_id FROM crm_alerts "
            " WHERE tenant_id = :t AND oportunidad_id IS NOT NULL "
            "   AND (estado = 'pendiente' "
            "        OR (estado = 'pospuesto' AND COALESCE(pospuesto_hasta, :hoy) <= :hoy))"
        ),
        {"t": tenant, "hoy": today},
    ).all()
    return {int(r[0]) for r in rows}


def call_options(
    db: Session, tenant: uuid.UUID, today: date, comercial: int | None = None
) -> dict[str, Any]:
    """Oportunidades abiertas del selector: primero las de «Acción de hoy», luego por importe."""
    limit_statement_time(db)
    refresh(db, tenant, today)
    marked = _in_today(db, tenant, today)
    rows = db.execute(
        text(
            "SELECT o.oportunidad_id, o.nombre, o.cliente_id IS NOT NULL, o.empresa_nombre, "
            "       o.comercial, o.ingreso_esperado, o.etapa "
            "  FROM mart.fact_oportunidades o "
            " WHERE o.tenant_id = :t AND o.estado = 'abierta' AND o.activa" + _scope(comercial)
        ),
        {"t": tenant, "c": comercial},
    ).all()
    options = [
        {
            "id": int(r[0]),
            "nombre": r[1],
            "cliente_asociado": bool(r[2]),
            "empresa": r[3],
            "comercial": r[4],
            "importe": _money(r[5]),
            "etapa": r[6],
            "accion_hoy": int(r[0]) in marked,
        }
        for r in rows
    ]
    options.sort(
        key=lambda o: (
            not o["accion_hoy"],
            -Decimal(o["importe"]) if o["importe"] is not None else Decimal(0),
            o["nombre"] or "",
        )
    )
    return {"corte": today.isoformat(), "oportunidades": options[:MAX_OPTIONS]}


def _win_rate(db: Session, tenant: uuid.UUID, today: date, equipo: str | None) -> dict[str, Any]:
    """Tasa histórica de éxito: ganadas / decididas en los últimos 12 meses. Primero del equipo; si
    no hay decisiones, de la empresa. Es una referencia de grupo, no la probabilidad de esta
    oportunidad."""
    since = today - timedelta(days=HISTORY_DAYS)
    for level, team in (("equipo", equipo), ("empresa", None)):
        if level == "equipo" and not team:
            continue
        row = db.execute(
            text(
                "SELECT count(*) FILTER (WHERE estado = 'ganada'), count(*) "
                "  FROM mart.fact_oportunidades "
                " WHERE tenant_id = :t AND estado IN ('ganada', 'perdida') "
                "   AND fecha_cierre BETWEEN :a AND :b" + (" AND equipo = :e" if team else "")
            ),
            {"t": tenant, "a": since, "b": today, "e": team},
        ).one()
        won, decided = int(row[0]), int(row[1])
        if decided:
            return {
                "nivel": level,
                "equipo": team,
                "tasa": format((Decimal(won) / Decimal(decided)).quantize(Decimal("0.0001")), "f"),
                "ganadas": won,
                "n": decided,
                "desde": since.isoformat(),
                "hasta": today.isoformat(),
            }
    return {
        "nivel": None,
        "equipo": equipo,
        "tasa": None,
        "ganadas": 0,
        "n": 0,
        "desde": since.isoformat(),
        "hasta": today.isoformat(),
    }


def _activities(db: Session, tenant: uuid.UUID, lead: int, today: date) -> dict[str, Any]:
    rows = db.execute(
        text(
            "SELECT actividad_id, tipo, resumen, fecha_limite, fecha_realizada, comercial, "
            "       realizada "
            "  FROM mart.fact_actividades WHERE tenant_id = :t AND oportunidad_id = :o "
            " ORDER BY COALESCE(fecha_realizada, fecha_limite) DESC NULLS LAST, actividad_id DESC"
        ),
        {"t": tenant, "o": lead},
    ).all()

    def item(r: Any) -> dict[str, Any]:
        return {
            "id": int(r[0]),
            "tipo": r[1],
            "resumen": r[2],
            "fecha_limite": _iso(r[3]),
            "fecha_realizada": _iso(r[4]),
            "responsable": r[5],
            "dias_vencida": (today - r[3]).days if not r[6] and r[3] and r[3] < today else None,
        }

    done = [item(r) for r in rows if r[6]]
    overdue = [item(r) for r in rows if not r[6] and r[3] is not None and r[3] < today]
    pending = [item(r) for r in rows if not r[6] and (r[3] is None or r[3] >= today)]
    overdue.sort(key=lambda a: a["fecha_limite"] or "")
    pending.sort(key=lambda a: a["fecha_limite"] or "9999")
    return {
        "realizadas": done[:MAX_ACTIVITIES],
        "pendientes": pending[:MAX_ACTIVITIES],
        "vencidas": overdue[:MAX_ACTIVITIES],
        "total_realizadas": len(done),
    }


def _quotes(db: Session, tenant: uuid.UUID, lead: int) -> list[dict[str, Any]]:
    rows = db.execute(
        text(
            "SELECT odoo_id, name, state, amount_untaxed, (date_order AT TIME ZONE 'UTC')::date, "
            "       (create_date AT TIME ZONE 'UTC')::date, validity_date "
            "  FROM raw.sale_order WHERE tenant_id = :t AND opportunity_id = :o "
            " ORDER BY create_date DESC NULLS LAST, odoo_id DESC LIMIT 20"
        ),
        {"t": tenant, "o": lead},
    ).all()
    labels = {
        "draft": "borrador",
        "sent": "enviado",
        "sale": "confirmado",
        "done": "bloqueado",
        "cancel": "cancelado",
    }
    return [
        {
            "id": int(r[0]),
            "nombre": r[1],
            "estado": labels.get(r[2] or "", r[2]),
            "importe_sin_iva": _money(r[3]),
            "fecha_pedido": _iso(r[4]),
            "creado": _iso(r[5]),
            "validez": _iso(r[6]),
        }
        for r in rows
    ]


def _losses(db: Session, tenant: uuid.UUID, today: date, comercial: int | None) -> dict[str, Any]:
    """Motivos de pérdida del mismo comercial en 12 meses, con n: dice poco con pocos casos."""
    if comercial is None:
        return {"n": 0, "motivos": []}
    rows = db.execute(
        text(
            "SELECT COALESCE(motivo_perdida, 'Sin motivo registrado'), count(*) "
            "  FROM mart.fact_oportunidades "
            " WHERE tenant_id = :t AND comercial_id = :c AND estado = 'perdida' "
            "   AND fecha_cierre BETWEEN :a AND :b GROUP BY 1 ORDER BY 2 DESC, 1"
        ),
        {"t": tenant, "c": comercial, "a": today - timedelta(days=HISTORY_DAYS), "b": today},
    ).all()
    reasons = [{"motivo": r[0], "n": int(r[1])} for r in rows]
    return {"n": sum(r["n"] for r in reasons), "motivos": reasons}


def _alerts(db: Session, tenant: uuid.UUID, lead: int, today: date) -> list[dict[str, Any]]:
    rows = db.execute(
        text(
            "SELECT id, regla, prioridad, evidencia, estado, pospuesto_hasta "
            "  FROM crm_alerts WHERE tenant_id = :t AND oportunidad_id = :o "
            "   AND (estado = 'pendiente' "
            "        OR (estado = 'pospuesto' AND COALESCE(pospuesto_hasta, :hoy) <= :hoy)) "
            " ORDER BY CASE prioridad WHEN 'alta' THEN 0 WHEN 'media' THEN 1 ELSE 2 END, regla"
        ),
        {"t": tenant, "o": lead, "hoy": today},
    ).all()
    return [{"id": int(r[0]), "regla": r[1], "prioridad": r[2], "evidencia": r[3]} for r in rows]


def call_context(
    db: Session, tenant: uuid.UUID, lead: int, today: date, comercial: int | None = None
) -> dict[str, Any] | None:
    """Ficha de la oportunidad para preparar la llamada. None si no existe, está cerrada o no
    pertenece al comercial que la pide."""
    limit_statement_time(db)
    refresh(db, tenant, today)
    row = db.execute(
        text(
            "SELECT o.oportunidad_id, o.nombre, o.etapa, o.equipo, o.comercial_id, o.comercial, "
            "       o.ingreso_esperado, o.probabilidad, o.probabilidad_automatica, "
            "       o.fecha_creacion, COALESCE(o.fecha_cambio_etapa, o.fecha_creacion), "
            "       o.fecha_prevista, o.origen, o.medio, o.campana, o.referido, "
            "       o.cliente_id IS NOT NULL, o.empresa_nombre, o.contacto_nombre, "
            "       o.tiene_correo, o.tiene_telefono "
            "  FROM mart.fact_oportunidades o "
            " WHERE o.tenant_id = :t AND o.oportunidad_id = :o "
            "   AND o.estado = 'abierta' AND o.activa" + _scope(comercial)
        ),
        {"t": tenant, "o": lead, "c": comercial},
    ).one_or_none()
    if row is None:
        return None
    base = _odoo_base(db, tenant)
    activities = _activities(db, tenant, lead, today)
    quotes = _quotes(db, tenant, lead)
    probability = Decimal(row[7]) if row[7] is not None else None
    automatic = Decimal(row[8]) if row[8] is not None else None

    limitations = []
    if not activities["total_realizadas"]:
        limitations.append("Sin actividad realizada registrada en el historial disponible.")
    if row[11] is None:
        limitations.append("Sin fecha prevista de cierre: queda fuera de la previsión fechada.")
    if row[6] is None or Decimal(row[6]) == 0:
        limitations.append("Sin importe registrado: no suma a la previsión.")
    limitations.append(
        "La valoración propia del comercial no existe en Odoo como dato aparte: solo constan la"
        " probabilidad de la oportunidad y la automática de Odoo."
    )

    return {
        "corte": today.isoformat(),
        "moneda": "EUR",
        "ficha": {
            "id": int(row[0]),
            "nombre": row[1],
            "etapa": row[2],
            "equipo": row[3],
            "comercial_id": int(row[4]) if row[4] is not None else None,
            "comercial": row[5],
            "importe": _money(row[6]),
            "probabilidades": {
                "oportunidad": _number(probability),
                "automatica_odoo": _number(automatic),
                "historica": _win_rate(db, tenant, today, row[3]),
            },
            "dias_abierta": (today - row[9]).days if row[9] else None,
            "dias_en_etapa": (today - row[10]).days if row[10] else None,
            "creada": _iso(row[9]),
            "en_etapa_desde": _iso(row[10]),
            "cierre_previsto": _iso(row[11]),
            "origen": {
                "origen": row[12],
                "medio": row[13],
                "campana": row[14],
                "referido": row[15],
            },
            "presupuestos": quotes,
            "canales": {"correo": bool(row[19]), "telefono": bool(row[20])},
            "url_odoo": f"{base}/web#id={int(row[0])}&model=crm.lead&view_type=form"
            if base
            else None,
        },
        "actividad": activities,
        "cliente": {
            "cliente_asociado": bool(row[16]),
            "empresa": row[17],
            "contacto": row[18],
            "nombre_en_titulo": row[1],
        },
        "historico": {"perdidas_del_comercial": _losses(db, tenant, today, row[4])},
        "candidatos": _alerts(db, tenant, lead, today),
        "limitaciones": limitations,
    }
