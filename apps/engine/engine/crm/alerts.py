"""Motor de avisos del CRM: «Acción de hoy».

Las reglas se evalúan con los datos copiados de Odoo y dejan una señal por regla, entidad y
episodio en `crm_alerts`. La prioridad y el orden son del motor: refrescar la pantalla no cambia
nada. Al leer, las señales de una oportunidad se agrupan en una tarjeta.

Reglas (umbrales estándar decididos por Sentidiño, configurables más adelante):

| Regla | Dispara cuando | Prioridad |
| :--- | :--- | :--- |
| vencida | Una tarea de la oportunidad venció y sigue pendiente | alta |
| cierre_proximo | Cierre en 14 días o menos, sin próximo paso o con tareas vencidas | alta |
| parada | Más de 30 días sin cambiar de etapa | media |
| propuesta | Presupuesto enviado hace más de 10 días, sin respuesta ni cita futura | media |
| probabilidad_alta | 70 % o más en una de las dos primeras etapas | media |
| fecha_vencida | La fecha prevista de cierre ya ha pasado | media |
| cobertura | Previsión del mes por debajo del objetivo | media |
| sin_paso | Oportunidad abierta sin ninguna tarea pendiente | baja |
| sin_fecha | Con importe pero sin fecha prevista de cierre | baja |
"""

import uuid
from dataclasses import dataclass
from datetime import UTC, date, datetime, timedelta
from decimal import Decimal
from typing import Any

from sqlalchemy import text
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session

from engine.crm.forecast import forecast
from engine.db import limit_statement_time
from engine.models import CrmAlert

CENT = Decimal("0.01")
PRIORITY_RANK = {"alta": 0, "media": 1, "baja": 2}
OPEN_STATES = ("pendiente", "pospuesto")
ALLOWED_CHANGES = ("realizado", "pospuesto", "descartado", "pendiente")


@dataclass(frozen=True)
class Thresholds:
    parada_dias: int = 30
    propuesta_dias: int = 10
    cierre_dias: int = 14
    probabilidad_alta: int = 70
    primeras_etapas: int = 2

    def as_dict(self) -> dict[str, int]:
        return {
            "parada_dias": self.parada_dias,
            "propuesta_dias": self.propuesta_dias,
            "cierre_dias": self.cierre_dias,
            "probabilidad_alta": self.probabilidad_alta,
            "primeras_etapas": self.primeras_etapas,
        }


STANDARD = Thresholds()

# Lo que el motor todavía no puede evaluar con los datos de Odoo. Se enseña en la pantalla.
LIMITATIONS = [
    "La regla de actividad inferior al plan semanal no se evalúa: aún no hay plan de captación.",
    "La regla de margen y preventa no se evalúa: no hay mínimo de margen configurado ni partes"
    " de horas.",
]


@dataclass(frozen=True)
class Signal:
    clave: str
    regla: str
    prioridad: str
    oportunidad_id: int | None
    comercial_id: int | None
    evidencia: dict[str, Any]


def _money(value: Decimal | None) -> str | None:
    return None if value is None else format(Decimal(value).quantize(CENT), "f")


def _iso(value: date | None) -> str | None:
    return value.isoformat() if value else None


def _opportunities(db: Session, tenant: uuid.UUID, today: date) -> list[dict[str, Any]]:
    rows = db.execute(
        text(
            "SELECT o.oportunidad_id, o.comercial_id, o.ingreso_esperado, o.probabilidad, "
            "       o.fecha_prevista, o.etapa_id, o.etapa, o.etapa_orden, "
            "       COALESCE(o.fecha_cambio_etapa, o.fecha_creacion) AS desde, "
            "       a.pendientes, a.vencidas, a.futuras, a.ultima "
            "  FROM mart.fact_oportunidades o "
            "  LEFT JOIN ("
            "      SELECT oportunidad_id, "
            "             count(*) FILTER (WHERE NOT realizada) AS pendientes, "
            "             count(*) FILTER (WHERE NOT realizada AND fecha_limite < :hoy)"
            "                 AS vencidas,"
            "             count(*) FILTER (WHERE NOT realizada AND fecha_limite >= :hoy)"
            "                 AS futuras,"
            "             max(actividad_id) AS ultima "
            "        FROM mart.fact_actividades WHERE tenant_id = :t GROUP BY oportunidad_id"
            "  ) a ON a.oportunidad_id = o.oportunidad_id "
            " WHERE o.tenant_id = :t AND o.estado = 'abierta' AND o.activa"
        ),
        {"t": tenant, "hoy": today},
    ).all()
    return [
        {
            "id": int(r[0]),
            "comercial_id": int(r[1]) if r[1] is not None else None,
            "importe": Decimal(r[2]) if r[2] is not None else None,
            "probabilidad": Decimal(r[3] or 0),
            "fecha_prevista": r[4],
            "etapa_id": int(r[5]) if r[5] is not None else None,
            "etapa": r[6],
            "etapa_orden": r[7],
            "desde": r[8],
            "pendientes": int(r[9] or 0),
            "vencidas": int(r[10] or 0),
            "futuras": int(r[11] or 0),
            "ultima_actividad": int(r[12] or 0),
        }
        for r in rows
    ]


def _first_stage_orders(db: Session, tenant: uuid.UUID, how_many: int) -> set[int]:
    """Secuencias de las primeras etapas del embudo (sin contar las de ganada)."""
    rows = db.execute(
        text(
            "SELECT DISTINCT sequence FROM raw.crm_stage "
            " WHERE tenant_id = :t AND NOT COALESCE(is_won, false) AND sequence IS NOT NULL "
            " ORDER BY sequence LIMIT :n"
        ),
        {"t": tenant, "n": how_many},
    ).all()
    return {int(r[0]) for r in rows}


def _overdue_activities(db: Session, tenant: uuid.UUID, today: date) -> list[Any]:
    return list(
        db.execute(
            text(
                "SELECT a.actividad_id, a.oportunidad_id, a.tipo, a.resumen, a.fecha_limite, "
                "       COALESCE(o.comercial_id, a.comercial_id) "
                "  FROM mart.fact_actividades a "
                "  JOIN mart.fact_oportunidades o ON o.tenant_id = a.tenant_id "
                "   AND o.oportunidad_id = a.oportunidad_id "
                " WHERE a.tenant_id = :t AND NOT a.realizada AND a.fecha_limite < :hoy "
                "   AND o.estado = 'abierta' AND o.activa"
            ),
            {"t": tenant, "hoy": today},
        ).all()
    )


def _sent_quotes(db: Session, tenant: uuid.UUID) -> dict[int, Any]:
    """Último presupuesto vivo de cada oportunidad, si está enviado y sin confirmar."""
    rows = db.execute(
        text(
            "SELECT DISTINCT ON (s.opportunity_id) s.opportunity_id, s.odoo_id, s.name, "
            "       s.date_order::date, s.state "
            "  FROM raw.sale_order s "
            " WHERE s.tenant_id = :t AND s.opportunity_id IS NOT NULL AND s.state <> 'cancel' "
            " ORDER BY s.opportunity_id, s.date_order DESC, s.odoo_id DESC"
        ),
        {"t": tenant},
    ).all()
    return {int(r[0]): r for r in rows if r[4] == "sent"}


def evaluate_signals(
    db: Session, tenant: uuid.UUID, today: date, limits: Thresholds = STANDARD
) -> list[Signal]:
    """Señales que disparan hoy. No escribe nada."""
    signals: list[Signal] = []
    opportunities = _opportunities(db, tenant, today)
    early = _first_stage_orders(db, tenant, limits.primeras_etapas)
    quotes = _sent_quotes(db, tenant)

    for a in _overdue_activities(db, tenant, today):
        signals.append(
            Signal(
                clave=f"vencida:{a[1]}:{a[0]}",
                regla="vencida",
                prioridad="alta",
                oportunidad_id=int(a[1]),
                comercial_id=int(a[5]) if a[5] is not None else None,
                evidencia={
                    "actividad_id": int(a[0]),
                    "tipo": a[2],
                    "resumen": a[3],
                    "fecha_limite": _iso(a[4]),
                    "dias_vencida": (today - a[4]).days,
                },
            )
        )

    for o in opportunities:
        oid, who = o["id"], o["comercial_id"]

        def add(regla: str, prioridad: str, episodio: str, **evidencia: Any) -> None:
            signals.append(
                Signal(f"{regla}:{oid}:{episodio}", regla, prioridad, oid, who, evidencia)  # noqa: B023
            )

        idle = (today - o["desde"]).days if o["desde"] else None
        deadline = o["fecha_prevista"]
        soon = deadline is not None and today <= deadline <= today + timedelta(
            days=limits.cierre_dias
        )
        if soon and (o["vencidas"] or not o["pendientes"]):
            add(
                "cierre_proximo",
                "alta",
                deadline.isoformat(),
                fecha_prevista=deadline.isoformat(),
                dias_para_cierre=(deadline - today).days,
                vencidas=o["vencidas"],
                sin_proximo_paso=not o["pendientes"],
            )
        if idle is not None and idle > limits.parada_dias:
            add(
                "parada",
                "media",
                o["desde"].isoformat(),
                dias_sin_avance=idle,
                etapa=o["etapa"],
                desde=o["desde"].isoformat(),
                umbral_dias=limits.parada_dias,
            )
        quote = quotes.get(oid)
        if quote is not None and quote[3] is not None:
            age = (today - quote[3]).days
            if age > limits.propuesta_dias and not o["futuras"]:
                add(
                    "propuesta",
                    "media",
                    str(quote[1]),
                    presupuesto=quote[2],
                    fecha_presupuesto=quote[3].isoformat(),
                    dias=age,
                    umbral_dias=limits.propuesta_dias,
                )
        if (
            o["probabilidad"] >= limits.probabilidad_alta
            and o["etapa_orden"] is not None
            and int(o["etapa_orden"]) in early
        ):
            add(
                "probabilidad_alta",
                "media",
                f"{o['etapa_id']}:{format(o['probabilidad'].normalize(), 'f')}",
                probabilidad=format(o["probabilidad"].normalize(), "f"),
                etapa=o["etapa"],
                umbral=limits.probabilidad_alta,
            )
        if deadline is not None and deadline < today:
            add(
                "fecha_vencida",
                "media",
                deadline.isoformat(),
                fecha_prevista=deadline.isoformat(),
                dias=(today - deadline).days,
            )
        if not o["pendientes"]:
            add(
                "sin_paso",
                "baja",
                str(o["ultima_actividad"]),
                ultima_actividad=o["ultima_actividad"] or None,
            )
        if deadline is None and o["importe"] is not None and o["importe"] > 0:
            add("sin_fecha", "baja", "0", importe=_money(o["importe"]))

    signals.extend(_coverage_signals(db, tenant, today))
    return signals


def _coverage_signals(db: Session, tenant: uuid.UUID, today: date) -> list[Signal]:
    """Previsión del mes por debajo de su objetivo, por comercial y para la empresa."""
    month = next(w for w in forecast(db, tenant, today)["ventanas"] if w["id"] == "mes")
    episode = today.strftime("%Y-%m")
    out: list[Signal] = []
    rows: list[tuple[int | None, dict[str, Any]]] = [(None, month["total"])]
    rows += [(int(r["comercial_id"]), r) for r in month["comerciales"]]
    for person, row in rows:
        if row["cobertura"] is None or Decimal(row["cobertura"]) >= 1:
            continue
        out.append(
            Signal(
                clave=f"cobertura:{person or 0}:{episode}",
                regla="cobertura",
                prioridad="media",
                oportunidad_id=None,
                comercial_id=person,
                evidencia={
                    "mes": episode,
                    "desde": month["desde"],
                    "hasta": month["hasta"],
                    "objetivo": row["objetivo"],
                    "contratado": row["contratado"],
                    "ponderado": row["ponderado"],
                    "prevision": row["prevision"],
                    "cobertura": row["cobertura"],
                    "deficit": row["deficit"],
                    "comercial": row.get("comercial"),
                },
            )
        )
    return out


def refresh(db: Session, tenant: uuid.UUID, today: date, limits: Thresholds = STANDARD) -> None:
    """Evalúa las reglas y guarda el resultado. Idempotente: se puede llamar en cada lectura."""
    limit_statement_time(db)
    signals = evaluate_signals(db, tenant, today, limits)
    now = datetime.now(UTC)
    keys = [s.clave for s in signals]
    if signals:
        statement = insert(CrmAlert).values(
            [
                {
                    "tenant_id": tenant,
                    "clave": s.clave,
                    "regla": s.regla,
                    "oportunidad_id": s.oportunidad_id,
                    "comercial_id": s.comercial_id,
                    "prioridad": s.prioridad,
                    "evidencia": s.evidencia,
                }
                for s in signals
            ]
        )
        excluded = statement.excluded
        db.execute(
            statement.on_conflict_do_update(
                index_elements=[CrmAlert.tenant_id, CrmAlert.clave],
                set_={
                    "regla": excluded.regla,
                    "oportunidad_id": excluded.oportunidad_id,
                    # Si cambia el responsable en Odoo, el aviso pasa al nuevo.
                    "comercial_id": excluded.comercial_id,
                    "prioridad": excluded.prioridad,
                    "evidencia": excluded.evidencia,
                    "actualizado": now,
                    # El mismo episodio que vuelve tras resolverse por datos se reabre. Lo
                    # realizado o descartado no: solo vuelve con un episodio nuevo.
                    "estado": text(
                        "CASE WHEN crm_alerts.estado = 'resuelto' THEN 'pendiente'"
                        " ELSE crm_alerts.estado END"
                    ),
                    "cerrado": text(
                        "CASE WHEN crm_alerts.estado = 'resuelto' THEN NULL"
                        " ELSE crm_alerts.cerrado END"
                    ),
                },
            )
        )
    # Lo abierto que ya no dispara se ha resuelto con un cambio en los datos.
    db.execute(
        text(
            "UPDATE crm_alerts SET estado = 'resuelto', cerrado = :now, actualizado = :now "
            " WHERE tenant_id = :t AND estado IN ('pendiente', 'pospuesto') "
            "   AND NOT (clave = ANY(:keys))"
        ),
        {"t": tenant, "now": now, "keys": keys},
    )
    db.commit()


def _cards(rows: list[Any], today: date) -> list[dict[str, Any]]:
    groups: dict[str, list[Any]] = {}
    for r in rows:
        key = f"oportunidad:{r.oportunidad_id}" if r.oportunidad_id is not None else r.clave
        groups.setdefault(key, []).append(r)
    cards = []
    for key, signals in groups.items():
        signals.sort(key=lambda s: (PRIORITY_RANK[s.prioridad], s.regla))
        visible = [
            s
            for s in signals
            if s.estado == "pendiente"
            or (
                s.estado == "pospuesto"
                and (s.pospuesto_hasta is None or s.pospuesto_hasta <= today)
            )
        ]
        postponed = [s for s in signals if s not in visible]
        current = visible or postponed
        cards.append(
            {
                "clave": key,
                "oportunidad_id": signals[0].oportunidad_id,
                "comercial_id": signals[0].comercial_id,
                "prioridad": current[0].prioridad,
                "estado": "pendiente" if visible else "pospuesto",
                "pospuesto_hasta": _iso(
                    max((s.pospuesto_hasta for s in postponed if s.pospuesto_hasta), default=None)
                )
                if not visible
                else None,
                "senales": [
                    {
                        "id": s.id,
                        "regla": s.regla,
                        "prioridad": s.prioridad,
                        "evidencia": s.evidencia,
                        "desde": s.creado.date().isoformat(),
                    }
                    for s in current
                ],
            }
        )
    return cards


def _urgency(card: dict[str, Any]) -> date:
    """Lo más antiguo que vence en la tarjeta: tarea vencida, cierre previsto o fecha de alta."""
    dates = []
    for s in card["senales"]:
        e = s["evidencia"]
        for field in ("fecha_limite", "fecha_prevista", "fecha_presupuesto"):
            if e.get(field):
                dates.append(date.fromisoformat(e[field]))
        dates.append(date.fromisoformat(s["desde"]))
    return min(dates)


def list_cards(
    db: Session, tenant: uuid.UUID, today: date, comercial: int | None = None
) -> dict[str, Any]:
    """Tarjetas abiertas, en el orden del motor: prioridad, vencimiento e importe conocido."""
    refresh(db, tenant, today)
    query = "SELECT * FROM crm_alerts WHERE tenant_id = :t AND estado IN ('pendiente', 'pospuesto')"
    params: dict[str, Any] = {"t": tenant}
    if comercial is not None:
        query += " AND comercial_id = :c"
        params["c"] = comercial
    rows = list(db.execute(text(query), params).all())
    cards = _cards(rows, today)
    details = _opportunity_details(db, tenant, [c["oportunidad_id"] for c in cards])
    for card in cards:
        card["oportunidad"] = details.get(card["oportunidad_id"])

    def impact(card: dict[str, Any]) -> Decimal:
        amount = (card["oportunidad"] or {}).get("importe")
        return -Decimal(amount) if amount is not None else Decimal(0)

    visible = [c for c in cards if c["estado"] == "pendiente"]
    visible.sort(key=lambda c: (PRIORITY_RANK[c["prioridad"]], _urgency(c), impact(c)))
    later = sorted(
        (c for c in cards if c["estado"] == "pospuesto"),
        key=lambda c: c["pospuesto_hasta"] or "",
    )
    return {
        "corte": today.isoformat(),
        "umbrales": STANDARD.as_dict(),
        "tarjetas": visible,
        "pospuestas": later,
        "resumen": {
            p: sum(1 for c in visible if c["prioridad"] == p) for p in ("alta", "media", "baja")
        },
        "limitaciones": LIMITATIONS,
    }


def _opportunity_details(
    db: Session, tenant: uuid.UUID, ids: list[int | None]
) -> dict[int, dict[str, Any]]:
    wanted = [i for i in ids if i is not None]
    if not wanted:
        return {}
    base = db.execute(
        text("SELECT url FROM odoo_connections WHERE tenant_id = :t"), {"t": tenant}
    ).scalar_one_or_none()
    rows = db.execute(
        text(
            "SELECT oportunidad_id, nombre, etapa, comercial_id, comercial, ingreso_esperado, "
            "       probabilidad, fecha_prevista, empresa_nombre, contacto_nombre, "
            "       tiene_correo, tiene_telefono, cliente_id "
            "  FROM mart.fact_oportunidades WHERE tenant_id = :t AND oportunidad_id = ANY(:ids)"
        ),
        {"t": tenant, "ids": wanted},
    ).all()
    return {
        int(r[0]): {
            "id": int(r[0]),
            "nombre": r[1],
            "etapa": r[2],
            "comercial_id": int(r[3]) if r[3] is not None else None,
            "comercial": r[4],
            "importe": _money(r[5]),
            "probabilidad": format(Decimal(r[6] or 0).normalize(), "f"),
            "fecha_prevista": _iso(r[7]),
            "empresa": r[8],
            "contacto": r[9],
            "tiene_correo": bool(r[10]),
            "tiene_telefono": bool(r[11]),
            "cliente_asociado": r[12] is not None,
            "url_odoo": (
                f"{base.rstrip('/')}/web#id={int(r[0])}&model=crm.lead&view_type=form"
                if base
                else None
            ),
        }
        for r in rows
    }


def change_state(
    db: Session,
    tenant: uuid.UUID,
    ids: list[int],
    estado: str,
    user: uuid.UUID,
    today: date,
    hasta: date | None = None,
    motivo: str | None = None,
    comercial: int | None = None,
) -> int:
    """Cambia el estado de las señales de una tarjeta. Solo las abiertas y, con `comercial`, solo
    las suyas. Devuelve cuántas ha cambiado."""
    if estado not in ALLOWED_CHANGES:
        raise ValueError("Estado no válido.")
    if estado == "pospuesto" and (hasta is None or hasta <= today):
        raise ValueError("Para posponer hace falta una fecha posterior a hoy.")
    if estado == "descartado" and not (motivo and motivo.strip()):
        raise ValueError("Para descartar un aviso hace falta un motivo.")
    closing = estado in ("realizado", "descartado")
    query = (
        "UPDATE crm_alerts SET estado = :e, pospuesto_hasta = :h, motivo = :m, "
        "       cambiado_por = :u, actualizado = now(), "
        "       cerrado = CASE WHEN :cerrar THEN now() ELSE NULL END "
        " WHERE tenant_id = :t AND id = ANY(:ids) AND estado IN ('pendiente', 'pospuesto')"
    )
    params: dict[str, Any] = {
        "t": tenant,
        "ids": ids,
        "e": estado,
        "h": hasta if estado == "pospuesto" else None,
        "m": motivo.strip()[:500] if motivo else None,
        "u": user,
        "cerrar": closing,
    }
    if comercial is not None:
        query += " AND comercial_id = :c"
        params["c"] = comercial
    changed = db.execute(text(query), params).rowcount  # type: ignore[attr-defined]
    db.commit()
    return int(changed or 0)
