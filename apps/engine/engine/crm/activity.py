"""Captación, conversión y contratación (documento de CRM, apartados 3.2 y 3.3).

Cada cifra dice de dónde sale y cuántos casos tiene (n), porque con muestras pequeñas no se
puede concluir nada. Lo que Odoo no registra no se inventa: se devuelve None con el motivo.
"""

import uuid
from datetime import date
from decimal import Decimal
from statistics import median
from typing import Any

from sqlalchemy import text
from sqlalchemy.orm import Session

from engine.crm.forecast import people_names
from engine.db import limit_statement_time

CONFIRMED = "('sale', 'done')"
STALLED_DAYS = 30
STALLED_LIMIT = 20
CENT = Decimal("0.01")


def _text(value: Decimal | None) -> str | None:
    return None if value is None else format(value.quantize(CENT), "f")


def _ratio(numerator: int | Decimal, denominator: int | Decimal) -> str | None:
    if not denominator:
        return None
    return format((Decimal(numerator) / Decimal(denominator)).quantize(Decimal("0.0001")), "f")


def _person(column: str, comercial: int | None) -> str:
    """Filtro por comercial. La columna es una constante de este módulo."""
    return "" if comercial is None else f" AND {column} = :c"


def _odoo_base(db: Session, tenant: uuid.UUID) -> str | None:
    base = db.execute(
        text("SELECT url FROM odoo_connections WHERE tenant_id = :t"), {"t": tenant}
    ).scalar_one_or_none()
    return base.rstrip("/") if base else None


def _lead_url(base: str | None, odoo_id: int) -> str | None:
    return f"{base}/web#id={odoo_id}&model=crm.lead&view_type=form" if base else None


def funnel(
    db: Session, tenant: uuid.UUID, start: date, end: date, comercial: int | None = None
) -> dict[str, Any]:
    """Actividad del periodo, hito a hito, y conversión por origen de la cohorte de leads."""
    limit_statement_time(db)
    params = {"t": tenant, "a": start, "b": end, "c": comercial}
    leads = int(
        db.execute(
            text(
                "SELECT count(*) FROM raw.crm_lead l WHERE l.tenant_id = :t "
                "AND (l.create_date AT TIME ZONE 'UTC')::date BETWEEN :a AND :b"
                + _person("l.user_id", comercial)
            ),
            params,
        ).scalar_one()
    )
    qualified = int(
        db.execute(
            text(
                "SELECT count(*) FROM mart.fact_oportunidades o WHERE o.tenant_id = :t "
                "AND COALESCE(o.fecha_conversion, o.fecha_creacion) BETWEEN :a AND :b"
                + _person("o.comercial_id", comercial)
            ),
            params,
        ).scalar_one()
    )
    # Odoo no guarda cuándo se envía una propuesta: se usa la creación del primer presupuesto
    # de la oportunidad, y se dice que es un indicador indirecto.
    quoted = int(
        db.execute(
            text(
                "SELECT count(*) FROM ("
                "  SELECT s.opportunity_id,"
                "         min((s.create_date AT TIME ZONE 'UTC')::date) AS primero"
                "    FROM raw.sale_order s"
                "   WHERE s.tenant_id = :t AND s.opportunity_id IS NOT NULL"
                "     AND COALESCE(s.state, '') <> 'cancel'"
                + _person("s.user_id", comercial)
                + "   GROUP BY s.opportunity_id"
                ") p WHERE p.primero BETWEEN :a AND :b"
            ),
            params,
        ).scalar_one()
    )
    closed = db.execute(
        text(
            "SELECT o.estado, count(*) FROM mart.fact_oportunidades o WHERE o.tenant_id = :t "
            "AND o.estado IN ('ganada', 'perdida') AND o.fecha_cierre BETWEEN :a AND :b"
            + _person("o.comercial_id", comercial)
            + " GROUP BY o.estado"
        ),
        params,
    ).all()
    outcome = {row[0]: int(row[1]) for row in closed}

    cohort = db.execute(
        text(
            "SELECT COALESCE(l.source_id_name, 'Sin origen registrado') AS origen, count(*), "
            "       count(*) FILTER (WHERE l.type = 'opportunity'), "
            "       count(*) FILTER (WHERE l.won_status = 'won' "
            "           OR (l.won_status IS NULL AND COALESCE(l.probability, 0) >= 100)) "
            "  FROM raw.crm_lead l WHERE l.tenant_id = :t "
            "   AND (l.create_date AT TIME ZONE 'UTC')::date BETWEEN :a AND :b"
            + _person("l.user_id", comercial)
            + " GROUP BY 1 ORDER BY 2 DESC"
        ),
        params,
    ).all()

    return {
        "periodo": {"desde": start.isoformat(), "hasta": end.isoformat()},
        "etapas": [
            {
                "id": "leads",
                "nombre": "Leads nuevos",
                "real": leads,
                "nota": "Registros creados en el CRM.",
            },
            {
                "id": "cualificadas",
                "nombre": "Oportunidades cualificadas",
                "real": qualified,
                "nota": "Convertidas en oportunidad en el periodo.",
            },
            {
                "id": "propuestas",
                "nombre": "Con presupuesto",
                "real": quoted,
                "nota": (
                    "Indicador indirecto: primer presupuesto de la oportunidad, no fecha de envío."
                ),
            },
            {
                "id": "ganadas",
                "nombre": "Ganadas",
                "real": outcome.get("ganada", 0),
                "nota": "Por fecha de cierre.",
            },
            {
                "id": "perdidas",
                "nombre": "Perdidas",
                "real": outcome.get("perdida", 0),
                "nota": "Por fecha de cierre.",
            },
        ],
        "reuniones": None,
        "reuniones_motivo": "Odoo no registra reuniones realizadas como hito; no se cuentan.",
        "por_origen": [
            {
                "origen": row[0],
                "leads": int(row[1]),
                "cualificadas": int(row[2]),
                "ganadas": int(row[3]),
                "conversion": _ratio(int(row[2]), int(row[1])),
            }
            for row in cohort
        ],
    }


def conversion(
    db: Session,
    tenant: uuid.UUID,
    start: date,
    end: date,
    today: date,
    comercial: int | None = None,
    stalled_days: int = STALLED_DAYS,
) -> dict[str, Any]:
    """Éxito, ciclo de venta, motivos de pérdida y operaciones estancadas."""
    limit_statement_time(db)
    params = {"t": tenant, "a": start, "b": end, "c": comercial}
    closed = db.execute(
        text(
            "SELECT o.estado, o.fecha_cierre - COALESCE(o.fecha_conversion, o.fecha_creacion), "
            "       COALESCE(o.motivo_perdida, 'Sin clasificar') "
            "  FROM mart.fact_oportunidades o WHERE o.tenant_id = :t "
            "   AND o.estado IN ('ganada', 'perdida') AND o.fecha_cierre BETWEEN :a AND :b"
            + _person("o.comercial_id", comercial)
        ),
        params,
    ).all()
    won = [r for r in closed if r[0] == "ganada"]
    lost = [r for r in closed if r[0] == "perdida"]

    def cycle(rows: list[Any]) -> dict[str, Any]:
        days = [int(r[1]) for r in rows if r[1] is not None and r[1] >= 0]
        return {
            "n": len(days),
            "media": round(sum(days) / len(days), 1) if days else None,
            "mediana": median(days) if days else None,
        }

    reasons: dict[str, int] = {}
    for row in lost:
        reasons[row[2]] = reasons.get(row[2], 0) + 1

    base = _odoo_base(db, tenant)
    stalled = db.execute(
        text(
            "SELECT o.oportunidad_id, o.nombre, o.etapa, o.comercial, o.ingreso_esperado, "
            "       :hoy - COALESCE(o.fecha_cambio_etapa, o.fecha_creacion) AS dias, "
            "       a.proxima, a.vencidas, a.ultima_realizada, o.tiene_correo, o.tiene_telefono "
            "  FROM mart.fact_oportunidades o "
            "  LEFT JOIN ("
            "      SELECT oportunidad_id, "
            "             min(fecha_limite) FILTER (WHERE NOT realizada) AS proxima, "
            "             count(*) FILTER (WHERE NOT realizada AND fecha_limite < :hoy)"
            "                 AS vencidas, "
            "             max(fecha_realizada) FILTER (WHERE realizada) AS ultima_realizada "
            "        FROM mart.fact_actividades WHERE tenant_id = :t GROUP BY oportunidad_id"
            "  ) a ON a.oportunidad_id = o.oportunidad_id "
            " WHERE o.tenant_id = :t AND o.estado = 'abierta' AND o.activa "
            "   AND :hoy - COALESCE(o.fecha_cambio_etapa, o.fecha_creacion) > :umbral"
            + _person("o.comercial_id", comercial)
            + " ORDER BY o.ingreso_esperado DESC NULLS LAST, dias DESC LIMIT :limite"
        ),
        {**params, "hoy": today, "umbral": stalled_days, "limite": STALLED_LIMIT},
    ).all()

    return {
        "periodo": {"desde": start.isoformat(), "hasta": end.isoformat()},
        "exito": {
            "ganadas": len(won),
            "perdidas": len(lost),
            "tasa": _ratio(len(won), len(won) + len(lost)),
        },
        "ciclo_dias": {"ganadas": cycle(won), "perdidas": cycle(lost)},
        "motivos_perdida": [
            {
                "motivo": reason,
                "n": n,
                "porcentaje": _ratio(n, len(lost)),
                # Un motivo que aparece una vez es un caso aislado, no un patrón.
                "caso_aislado": n == 1,
            }
            for reason, n in sorted(reasons.items(), key=lambda item: (-item[1], item[0]))
        ],
        "estancadas": {
            "umbral_dias": stalled_days,
            "criterio": "Días desde el último cambio de etapa (o desde la creación).",
            "operaciones": [
                {
                    "id": int(row[0]),
                    "nombre": row[1],
                    "etapa": row[2],
                    "comercial": row[3],
                    "importe": _text(Decimal(row[4] or 0)),
                    "dias_sin_avance": int(row[5]),
                    "proxima_actividad": row[6].isoformat() if row[6] else None,
                    "actividades_vencidas": int(row[7] or 0),
                    "ultima_actividad_realizada": row[8].isoformat() if row[8] else None,
                    "tiene_correo": bool(row[9]),
                    "tiene_telefono": bool(row[10]),
                    "url_odoo": _lead_url(base, int(row[0])),
                }
                for row in stalled
            ],
        },
    }


def contracting(
    db: Session, tenant: uuid.UUID, start: date, end: date, comercial: int | None = None
) -> dict[str, Any]:
    """Contratado por comercial: importe, pedidos, ticket medio, margen y parte sin oportunidad."""
    limit_statement_time(db)
    rows = db.execute(
        text(
            "SELECT COALESCE(v.comercial_id, 0), max(COALESCE(v.comercial, 'Sin comercial')), "
            "       COALESCE(sum(v.base_empresa), 0), count(DISTINCT v.pedido_id), "
            "       sum(v.margen), count(*) FILTER (WHERE v.margen IS NULL), count(*), "
            "       COALESCE(sum(v.base_empresa) FILTER (WHERE v.oportunidad_id IS NULL), 0), "
            "       count(DISTINCT v.pedido_id) FILTER (WHERE v.oportunidad_id IS NULL) "
            f"  FROM mart.fact_ventas v WHERE v.tenant_id = :t AND v.estado IN {CONFIRMED} "
            "   AND v.fecha BETWEEN :a AND :b"
            + _person("v.comercial_id", comercial)
            + " GROUP BY 1 ORDER BY 3 DESC"
        ),
        {"t": tenant, "a": start, "b": end, "c": comercial},
    ).all()

    names = people_names(db, tenant)

    def line(row: Any) -> dict[str, Any]:
        amount, orders = Decimal(row[2]), int(row[3])
        margin = None if row[4] is None or int(row[5]) else Decimal(row[4])
        return {
            "comercial_id": int(row[0]) or None,
            "comercial": names.get(int(row[0]), row[1]),
            "contratado": _text(amount),
            "pedidos": orders,
            "ticket_medio": _text(amount / orders) if orders else None,
            # Con líneas sin margen (sin coste en Odoo) el margen no es fiable: no se da.
            "margen": _text(margin),
            "margen_pct": _ratio(margin, amount) if margin is not None and amount else None,
            "lineas_sin_coste": int(row[5]),
            "sin_oportunidad": _text(Decimal(row[7])),
            "pedidos_sin_oportunidad": int(row[8]),
        }

    people = [line(row) for row in rows]
    total_amount = sum((Decimal(row[2]) for row in rows), Decimal(0))
    total_orders = sum(int(row[3]) for row in rows)
    return {
        "periodo": {"desde": start.isoformat(), "hasta": end.isoformat()},
        "comerciales": people,
        "total": {
            "contratado": _text(total_amount),
            "pedidos": total_orders,
            "ticket_medio": _text(total_amount / total_orders) if total_orders else None,
            "sin_oportunidad": _text(sum((Decimal(row[7]) for row in rows), Decimal(0))),
        },
        "preventa": None,
        "preventa_motivo": "No hay partes de horas en Odoo: el coste de preventa no se calcula.",
    }
