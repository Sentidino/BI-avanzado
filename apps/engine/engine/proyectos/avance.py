"""Avance, plazo y alertas de los proyectos (PRO-4).

Todo sale de la copia de Odoo. El avance se mide de **cuatro** maneras y se avisa cuando no
coinciden, porque cada una engaña de una forma distinta:

- **Por tareas**: tareas hechas, ponderadas por sus horas asignadas (o por número si ninguna tiene
  horas). Es la medida de referencia. Las canceladas no cuentan.
- **Por horas**: horas realizadas (suma de los partes) entre las asignadas. Pasa del 100 % si hay
  sobreconsumo, y eso se enseña tal cual.
- **Por hitos**: hitos cumplidos entre hitos totales.
- **Declarado**: lo que escribió una persona en la última actualización de estado. Es opinión, no
  medida: se enseña, pero no sustituye a las medidas.

La referencia es la de tareas; si no hay tareas, la de hitos; si no hay hitos, la de horas; y si no
hay nada medible, el avance es «no medible» y no un cero.
"""

import uuid
from datetime import date
from decimal import ROUND_HALF_EVEN, Decimal
from typing import Any

from sqlalchemy import text
from sqlalchemy.orm import Session

from engine.proyectos.economia import (
    ZERO,
    _odoo_base,
    find_project,
    hours,
    money,
    odoo_url,
    portfolio,
    project_detail,
)
from engine.proyectos.presupuesto import budget

DEFAULT_MARGIN = Decimal("15")
DEFAULT_DELAY = 7
DEFAULT_OVERRUN = Decimal("10")
# Si dos medidas de avance se separan más de esto (puntos), se avisa de que no coinciden.
DISCREPANCY_POINTS = Decimal(15)
CLOSED = ("1_done", "1_canceled")  # estados de tarea de Odoo 19 que ya no están abiertos
DONE = "1_done"
CANCELLED = "1_canceled"
MAX_LATE_TASKS = 10
HUNDRED = Decimal(100)
SEVERITY_ORDER = {"critica": 0, "aviso": 1, "info": 2}


def percent(value: Decimal) -> str:
    return format(value.quantize(Decimal("0.01"), rounding=ROUND_HALF_EVEN), "f")


def load_settings(db: Session, tenant: uuid.UUID) -> dict[str, Any]:
    """Umbrales del cliente, o los iniciales si no los ha cambiado."""
    row = db.execute(
        text(
            "SELECT margen_minimo_pct, retraso_dias, sobrecoste_pct, updated_at"
            "  FROM project_settings WHERE tenant_id = :t"
        ),
        {"t": tenant},
    ).one_or_none()
    if row is None:
        return {
            "margen_minimo_pct": percent(DEFAULT_MARGIN),
            "retraso_dias": DEFAULT_DELAY,
            "sobrecoste_pct": percent(DEFAULT_OVERRUN),
            "personalizados": False,
            "actualizado": None,
        }
    return {
        "margen_minimo_pct": percent(Decimal(row[0])),
        "retraso_dias": int(row[1]),
        "sobrecoste_pct": percent(Decimal(row[2])),
        "personalizados": True,
        "actualizado": row[3].isoformat(),
    }


def save_settings(
    db: Session,
    tenant: uuid.UUID,
    margin: Decimal,
    delay: int,
    overrun: Decimal,
    user: uuid.UUID | None,
) -> None:
    db.execute(
        text(
            "INSERT INTO project_settings (tenant_id, margen_minimo_pct, retraso_dias,"
            " sobrecoste_pct, updated_by) VALUES (:t, :margin, :delay, :overrun, :user)"
            " ON CONFLICT (tenant_id) DO UPDATE SET margen_minimo_pct = EXCLUDED.margen_minimo_pct,"
            " retraso_dias = EXCLUDED.retraso_dias, sobrecoste_pct = EXCLUDED.sobrecoste_pct,"
            " updated_by = EXCLUDED.updated_by, updated_at = now()"
        ),
        {"t": tenant, "margin": margin, "delay": delay, "overrun": overrun, "user": user},
    )


def progress(
    db: Session, tenant: uuid.UUID, project: dict[str, Any], today: date
) -> dict[str, Any]:
    """Avance, plazo, hitos y tareas vencidas de un proyecto de Odoo."""
    base = _odoo_base(db, tenant)
    pid = project["odoo_id"]
    params = {"t": tenant, "p": pid}
    tasks = db.execute(
        text(
            "SELECT odoo_id, name, state, allocated_hours, CAST(date_deadline AS date)"
            "  FROM raw.project_task WHERE tenant_id = :t AND project_id = :p"
            "   AND COALESCE(active, true) ORDER BY date_deadline NULLS LAST, odoo_id"
        ),
        params,
    ).all()
    milestones = db.execute(
        text(
            "SELECT odoo_id, name, deadline, COALESCE(is_reached, false), reached_date"
            "  FROM raw.project_milestone WHERE tenant_id = :t AND project_id = :p"
            " ORDER BY deadline NULLS LAST, odoo_id"
        ),
        params,
    ).all()
    update = db.execute(
        text(
            "SELECT name, status, progress, date, user_id_name FROM raw.project_update"
            " WHERE tenant_id = :t AND project_id = :p ORDER BY date DESC NULLS LAST, odoo_id DESC"
            " LIMIT 1"
        ),
        params,
    ).one_or_none()
    worked = Decimal(
        db.execute(
            text(
                "SELECT COALESCE(sum(unit_amount), 0) FROM raw.account_analytic_line"
                " WHERE tenant_id = :t AND project_id = :p"
            ),
            params,
        ).scalar_one()
    )

    # Por tareas: las hechas pesan lo que sus horas asignadas; las canceladas no cuentan.
    counted = [t for t in tasks if t[2] != CANCELLED]
    assigned = sum((Decimal(t[3]) for t in counted if t[3]), ZERO)
    if counted and assigned > 0:
        done_weight = sum((Decimal(t[3]) for t in counted if t[2] == DONE and t[3]), ZERO)
        by_tasks: Decimal | None = done_weight / assigned * HUNDRED
        weighting = "horas asignadas"
    elif counted:
        by_tasks = Decimal(sum(1 for t in counted if t[2] == DONE)) / len(counted) * HUNDRED
        weighting = "número de tareas"
    else:
        by_tasks, weighting = None, None
    hours_assigned = (
        assigned
        if assigned > 0
        else (Decimal(project["horas_asignadas"]) if project["horas_asignadas"] else None)
    )
    by_hours = worked / hours_assigned * HUNDRED if hours_assigned and hours_assigned > 0 else None
    reached = sum(1 for m in milestones if m[3])
    by_milestones = Decimal(reached) / len(milestones) * HUNDRED if milestones else None
    reference, basis = (
        (by_tasks, "tareas")
        if by_tasks is not None
        else (by_milestones, "hitos")
        if by_milestones is not None
        else (by_hours, "horas")
        if by_hours is not None
        else (None, None)
    )
    capped = min(reference, HUNDRED) if reference is not None else None
    others = [v for v in (by_tasks, by_hours, by_milestones) if v is not None]
    disagree = len(others) >= 2 and max(others) - min(others) > DISCREPANCY_POINTS

    # Plazo: avance esperado por calendario entre inicio y fin (lineal) y desfase frente a él.
    start = date.fromisoformat(project["inicio"]) if project["inicio"] else None
    end = date.fromisoformat(project["fin"]) if project["fin"] else None
    expected: Decimal | None = None
    if start and end and end > start:
        span = (end - start).days
        elapsed = min(max((today - start).days, 0), span)
        expected = Decimal(elapsed) / span * HUNDRED
    finished = capped is not None and capped >= HUNDRED
    days_left = (end - today).days if end else None
    days_late = (today - end).days if end and today > end and not finished else 0

    late_tasks = [
        {
            "id": int(t[0]),
            "nombre": t[1],
            "dias_de_retraso": (today - t[4]).days,
            "horas_asignadas": hours(Decimal(t[3])) if t[3] else None,
            "url_odoo": odoo_url(base, "project.task", int(t[0])),
        }
        for t in tasks
        if t[4] and t[4] < today and t[2] not in CLOSED
    ]
    late_tasks.sort(key=lambda t: (-t["dias_de_retraso"], t["id"]))
    overdue = [m for m in milestones if not m[3] and m[2] and m[2] < today]
    upcoming = next((m for m in milestones if not m[3] and m[2] and m[2] >= today), None)

    def _pct(value: Decimal | None) -> str | None:
        return None if value is None else percent(value)

    return {
        "avance": {
            "referencia_pct": _pct(capped),
            "referencia_base": basis,
            "por_tareas_pct": _pct(by_tasks),
            "ponderacion_tareas": weighting,
            "por_horas_pct": _pct(by_hours),
            "por_hitos_pct": _pct(by_milestones),
            "declarado": None
            if update is None
            else {
                "titulo": update[0],
                "estado": update[1],
                "avance_pct": int(update[2]) if update[2] is not None else None,
                "fecha": update[3].isoformat() if update[3] else None,
                "autor": update[4],
            },
            "medidas_discrepan": disagree,
            "tareas": {
                "hechas": sum(1 for t in counted if t[2] == DONE),
                "abiertas": sum(1 for t in counted if t[2] not in CLOSED),
                "canceladas": len(tasks) - len(counted),
                "total": len(counted),
            },
            "horas": {
                "asignadas": hours(hours_assigned) if hours_assigned else None,
                "realizadas": hours(worked),
                "restantes": hours(max(hours_assigned - worked, ZERO)) if hours_assigned else None,
                "sobreconsumo": hours(worked - hours_assigned)
                if hours_assigned and worked > hours_assigned
                else None,
            },
        },
        "plazo": {
            "inicio": project["inicio"],
            "fin": project["fin"],
            "avance_esperado_pct": _pct(expected),
            "desfase_puntos": _pct(capped - expected)
            if capped is not None and expected is not None
            else None,
            "dias_hasta_fin": days_left,
            "dias_de_retraso": days_late,
        },
        "hitos": {
            "cumplidos": reached,
            "total": len(milestones),
            "vencidos": len(overdue),
            "proximo": None
            if upcoming is None
            else {"nombre": upcoming[1], "fecha": upcoming[2].isoformat()},
            "lista": [
                {
                    "id": int(m[0]),
                    "nombre": m[1],
                    "fecha_limite": m[2].isoformat() if m[2] else None,
                    "cumplido": bool(m[3]),
                    "cumplido_el": m[4].isoformat() if m[4] else None,
                    "vencido": (not m[3]) and bool(m[2]) and m[2] < today,
                    "url_odoo": odoo_url(base, "project.milestone", int(m[0])),
                }
                for m in milestones
            ],
        },
        "tareas_vencidas": {"total": len(late_tasks), "lista": late_tasks[:MAX_LATE_TASKS]},
        "_numeros": {"referencia": capped, "retraso": days_late, "horas_asignadas": hours_assigned},
    }


def alerts(
    project: dict[str, Any],
    advance: dict[str, Any],
    economy: dict[str, Any],
    theoretical: dict[str, Any],
    settings: dict[str, Any],
) -> list[dict[str, Any]]:
    """Alertas del proyecto frente a los umbrales del cliente, de más a menos grave."""
    found: list[dict[str, Any]] = []
    margin_floor = Decimal(settings["margen_minimo_pct"])
    delay_limit = int(settings["retraso_dias"])
    overrun_limit = Decimal(settings["sobrecoste_pct"])

    def add(code: str, severity: str, title: str, detail: str, value: Any, threshold: Any) -> None:
        found.append(
            {
                "codigo": code,
                "gravedad": severity,
                "titulo": title,
                "detalle": detail,
                "valor": value,
                "umbral": threshold,
            }
        )

    late = advance["_numeros"]["retraso"]
    if late > delay_limit:
        add(
            "retraso",
            "critica" if late > 2 * delay_limit else "aviso",
            "Proyecto fuera de plazo",
            f"Lleva {late} días de retraso sobre su fecha de fin y no está terminado.",
            late,
            delay_limit,
        )
    assigned = advance["_numeros"]["horas_asignadas"]
    worked = Decimal(advance["avance"]["horas"]["realizadas"])
    if assigned and assigned > 0:
        over = (worked - assigned) / assigned * HUNDRED
        if over > overrun_limit:
            add(
                "horas",
                "critica" if over > 2 * overrun_limit else "aviso",
                "Más horas de las asignadas",
                f"Lleva {hours(worked)} h imputadas sobre {hours(assigned)} h asignadas.",
                percent(over),
                percent(overrun_limit),
            )
    cost_real = Decimal(economy["costes"])
    cost_plan = theoretical["vigente"]["costes"]
    if cost_plan is not None and Decimal(cost_plan) > 0:
        over = (cost_real - Decimal(cost_plan)) / Decimal(cost_plan) * HUNDRED
        if over > overrun_limit:
            partial = (
                "" if theoretical["vigente"]["completo"] else " (sobre las partidas presupuestadas)"
            )
            add(
                "sobrecoste",
                "critica" if over > 2 * overrun_limit else "aviso",
                "Sobrecoste frente al presupuesto",
                f"Ha gastado {money(cost_real)} € sobre {cost_plan} € presupuestados{partial}.",
                percent(over),
                percent(overrun_limit),
            )
    income = Decimal(economy["ingresos"])
    if economy["evaluable"] and income > 0:
        real_pct = Decimal(economy["margen"]) / income * HUNDRED
        if real_pct < margin_floor:
            add(
                "margen",
                "critica" if real_pct < 0 else "aviso",
                "Margen por debajo del mínimo",
                f"El margen real es del {percent(real_pct)} % de lo facturado.",
                percent(real_pct),
                percent(margin_floor),
            )
    plan_pct = theoretical["vigente"]["margen_pct"]
    if plan_pct is not None and Decimal(plan_pct) < margin_floor:
        add(
            "margen_teorico",
            "aviso",
            "El presupuesto ya prevé un margen bajo",
            f"El margen teórico es del {plan_pct} %, por debajo del mínimo.",
            plan_pct,
            percent(margin_floor),
        )
    if advance["hitos"]["vencidos"]:
        add(
            "hitos_vencidos",
            "aviso",
            "Hitos vencidos sin cumplir",
            f"{advance['hitos']['vencidos']} hito(s) han pasado su fecha límite.",
            advance["hitos"]["vencidos"],
            0,
        )
    if advance["tareas_vencidas"]["total"]:
        add(
            "tareas_vencidas",
            "aviso",
            "Tareas vencidas",
            f"{advance['tareas_vencidas']['total']} tarea(s) abiertas han pasado su fecha límite.",
            advance["tareas_vencidas"]["total"],
            0,
        )
    if advance["avance"]["medidas_discrepan"]:
        add(
            "medidas_discrepan",
            "info",
            "Las medidas de avance no coinciden",
            "Tareas, horas e hitos se separan más de 15 puntos: conviene revisar cuál refleja"
            " mejor el estado real.",
            None,
            None,
        )
    if project["cuenta_analitica_id"] is None:
        add("sin_cuenta", "info", "Sin cuenta analítica", "No hay economía que medir.", None, None)
    if theoretical["vigente"]["fuente"] == "ninguno":
        add(
            "sin_presupuesto",
            "info",
            "Sin presupuesto",
            "Ni hay pedidos de venta vinculados ni presupuesto propio: no se puede medir el"
            " sobrecoste ni el margen previsto.",
            None,
            None,
        )
    if project["origen"] == "proyecto" and assigned is None:
        add(
            "sin_horas",
            "info",
            "Sin horas asignadas",
            "No se puede medir el consumo de horas.",
            None,
            None,
        )
    found.sort(key=lambda a: (SEVERITY_ORDER[a["gravedad"]], a["codigo"]))
    return found


def project_progress(
    db: Session,
    tenant: uuid.UUID,
    key: str,
    today: date,
    manager: int | None = None,
    company: int | None = None,
) -> dict[str, Any] | None:
    """Avance, plazo, hitos, tareas vencidas y alertas de un proyecto. None si no existe."""
    project = find_project(db, tenant, key, manager, company)
    if project is None:
        return None
    settings = load_settings(db, tenant)
    detail = project_detail(db, tenant, key, None, manager, company)
    if detail is None:
        return None
    theoretical = budget(db, tenant, project, company)
    if project["origen"] == "proyecto":
        advance = progress(db, tenant, project, today)
    else:
        advance = _no_project(project)
    found = alerts(project, advance, detail["economia"], theoretical, settings)
    advance.pop("_numeros")
    return {
        "proyecto": detail["proyecto"],
        "umbrales": settings,
        **advance,
        "alertas": found,
        "gravedad": found[0]["gravedad"] if found else None,
    }


def _no_project(project: dict[str, Any]) -> dict[str, Any]:
    """Una cuenta analítica sin proyecto de Odoo no tiene tareas, hitos ni plazo que medir."""
    return {
        "avance": {
            "referencia_pct": None,
            "referencia_base": None,
            "por_tareas_pct": None,
            "ponderacion_tareas": None,
            "por_horas_pct": None,
            "por_hitos_pct": None,
            "declarado": None,
            "medidas_discrepan": False,
            "tareas": {"hechas": 0, "abiertas": 0, "canceladas": 0, "total": 0},
            "horas": {
                "asignadas": None,
                "realizadas": "0.00",
                "restantes": None,
                "sobreconsumo": None,
            },
        },
        "plazo": {
            "inicio": None,
            "fin": None,
            "avance_esperado_pct": None,
            "desfase_puntos": None,
            "dias_hasta_fin": None,
            "dias_de_retraso": 0,
        },
        "hitos": {"cumplidos": 0, "total": 0, "vencidos": 0, "proximo": None, "lista": []},
        "tareas_vencidas": {"total": 0, "lista": []},
        "_numeros": {"referencia": None, "retraso": 0, "horas_asignadas": None},
    }


def portfolio_alerts(
    db: Session,
    tenant: uuid.UUID,
    today: date,
    manager: int | None = None,
    company: int | None = None,
) -> dict[str, Any]:
    """Alertas de todos los proyectos visibles, con un resumen por gravedad."""
    rows = []
    summary = {"critica": 0, "aviso": 0, "info": 0}
    for project in portfolio(db, tenant, None, manager, company)["proyectos"]:
        result = project_progress(db, tenant, project["id"], today, manager, company)
        if result is None or not result["alertas"]:
            continue
        for alert in result["alertas"]:
            summary[alert["gravedad"]] += 1
        rows.append(
            {
                "proyecto_id": project["id"],
                "proyecto": project["nombre"],
                "cliente": project["cliente"],
                "responsable": project["responsable"],
                "gravedad": result["gravedad"],
                "alertas": result["alertas"],
                "url_odoo": project["url_odoo"],
            }
        )
    rows.sort(key=lambda r: (SEVERITY_ORDER[r["gravedad"]], r["proyecto"]))
    return {
        "hoy": today.isoformat(),
        "resumen": summary,
        "proyectos_con_alertas": len(rows),
        "proyectos": rows,
        "umbrales": load_settings(db, tenant),
    }
