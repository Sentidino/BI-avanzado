"""Instantáneas semanales de la cartera de oportunidades.

Cada sincronización guarda la foto de la semana en curso y sustituye la anterior de esa misma
semana: al cerrar la semana queda la última. Comparando dos semanas se explica qué ha cambiado
en la previsión (altas, aplazamientos, ganadas, perdidas, cambios de importe o de etapa).

La historia empieza el día que se activa: Odoo no guarda el estado de cada semana pasada.
"""

import uuid
from datetime import date, datetime, timedelta
from zoneinfo import ZoneInfo

from sqlalchemy import text
from sqlalchemy.orm import Session

MADRID = ZoneInfo("Europe/Madrid")

# Estado de una oportunidad. Odoo 17+ lo da en won_status; en versiones sin ese campo se
# deduce: archivada es perdida y con probabilidad 100 es ganada.
_STATE = """
    CASE
        WHEN l.won_status = 'won' THEN 'ganada'
        WHEN l.won_status = 'lost' THEN 'perdida'
        WHEN l.won_status IS NULL AND NOT COALESCE(l.active, true) THEN 'perdida'
        WHEN l.won_status IS NULL AND COALESCE(l.probability, 0) >= 100 THEN 'ganada'
        ELSE 'abierta'
    END
"""


def week_of(moment: datetime) -> date:
    """Lunes de la semana (hora de Madrid) a la que pertenece un momento."""
    local = moment.astimezone(MADRID).date()
    return local - timedelta(days=local.weekday())


def take_snapshot(db: Session, tenant: uuid.UUID, now: datetime) -> int:
    """Guarda la foto de la semana. Devuelve cuántas oportunidades contiene.

    Entran las abiertas y las que se han cerrado (ganadas o perdidas) desde el lunes de la
    semana anterior: así, entre dos cortes seguidos se ve qué se ganó y qué se perdió.
    """
    week = week_of(now)
    db.execute(
        text("DELETE FROM pipeline_snapshots WHERE tenant_id = :t AND semana = :w"),
        {"t": tenant, "w": week},
    )
    result = db.execute(
        text(
            f"""
            INSERT INTO pipeline_snapshots (
                tenant_id, semana, oportunidad_id, captured_at, nombre, empresa_id,
                comercial_id, comercial, equipo, etapa_id, etapa, importe, probabilidad,
                fecha_prevista, estado)
            SELECT l.tenant_id, :w, l.odoo_id, :now, l.name, l.company_id,
                   l.user_id, l.user_id_name, l.team_id_name, l.stage_id, l.stage_id_name,
                   round(COALESCE(l.expected_revenue, 0), 2),
                   least(greatest(COALESCE(l.probability, 0), 0), 100) / 100,
                   l.date_deadline, s.estado
              FROM raw.crm_lead l
              CROSS JOIN LATERAL (SELECT {_STATE} AS estado) s
             WHERE l.tenant_id = :t
               AND l.type = 'opportunity'
               AND (
                    (s.estado = 'abierta' AND COALESCE(l.active, true))
                 OR (s.estado <> 'abierta' AND l.date_closed >= :since)
               )
            """  # noqa: S608 - _STATE es una constante del módulo
        ),
        {"t": tenant, "w": week, "now": now, "since": week - timedelta(days=7)},
    )
    return int(getattr(result, "rowcount", 0) or 0)
