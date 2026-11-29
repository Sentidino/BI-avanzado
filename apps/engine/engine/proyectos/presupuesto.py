"""Presupuesto teórico de los proyectos (PRO-3): lo que debería ingresar y costar.

Odoo Community no tiene presupuesto de proyecto, así que hay dos fuentes y cada cifra dice cuál se
ha usado:

1. **Propio** (la app): ingresos y costes por tipo tecleados, con versiones. Si existe, manda.
2. **Derivado de Odoo**: ingresos = pedidos de venta confirmados del proyecto; personal = horas
   asignadas en las tareas por el coste hora medio que ya han tenido los partes de horas del
   proyecto; compras = pedidos de compra confirmados repartidos a su cuenta analítica.

Sin dato no se inventa: lo que no se puede derivar queda a `None`, y si falta algo el margen
teórico se marca como **parcial** (sobrestimado), nunca como completo.
"""

import uuid
from decimal import Decimal
from typing import Any

from sqlalchemy import text
from sqlalchemy.orm import Session

from engine.proyectos.economia import CENT, SHARE_OF, ZERO, hours, money, pct

COST_KEYS = ("personal", "compras", "otros")


def _money_or_none(value: Decimal | None) -> str | None:
    return None if value is None else money(value)


def _total(values: dict[str, Decimal | None]) -> tuple[Decimal | None, Decimal | None]:
    """Coste teórico (suma de lo que hay) y margen, o None si no hay ingresos que comparar."""
    known = [v for k, v in values.items() if k in COST_KEYS and v is not None]
    cost = sum(known, ZERO) if known else None
    income = values.get("ingresos")
    margin = income - (cost or ZERO) if income is not None and cost is not None else None
    return cost, margin


def _view(
    source: str, values: dict[str, Decimal | None], hours_value: Decimal | None, notes: list[str]
) -> dict[str, Any]:
    cost, margin = _total(values)
    income = values.get("ingresos")
    missing = [k for k in ("ingresos", *COST_KEYS) if values.get(k) is None]
    return {
        "fuente": source,
        "ingresos": money(income) if income is not None else None,
        "personal": _money_or_none(values.get("personal")),
        "compras": _money_or_none(values.get("compras")),
        "otros": _money_or_none(values.get("otros")),
        "horas": hours(hours_value) if hours_value is not None else None,
        "costes": money(cost) if cost is not None else None,
        "margen": money(margin) if margin is not None else None,
        "margen_pct": pct(margin, income) if margin is not None and income else None,
        # Faltan partidas: el margen teórico sale sobrestimado y se avisa.
        "completo": not missing,
        "faltan": missing,
        "notas": notes,
    }


def derived_budget(
    db: Session, tenant: uuid.UUID, project: dict[str, Any], company: int | None = None
) -> dict[str, Any]:
    """Presupuesto teórico derivado de los datos de Odoo (con `company`, solo sus pedidos)."""
    notes: list[str] = []
    values: dict[str, Decimal | None] = {"ingresos": None, "personal": None, "compras": None}
    task_hours: Decimal | None = None
    account = project["cuenta_analitica_id"]
    if project["origen"] == "proyecto":
        row = db.execute(
            text(
                "SELECT sum(sl.price_subtotal), count(DISTINCT so.odoo_id)"
                "  FROM raw.sale_order_line sl"
                "  JOIN raw.sale_order so ON so.tenant_id = sl.tenant_id"
                "   AND so.odoo_id = sl.order_id"
                " WHERE sl.tenant_id = :t AND so.state = 'sale'"
                "   AND COALESCE(sl.display_type, '') NOT IN ('line_section', 'line_note')"
                "   AND COALESCE(sl.project_id, so.project_id) = :project"
                "   AND (CAST(:company AS bigint) IS NULL OR so.company_id = :company)"
            ),
            {"t": tenant, "project": project["odoo_id"], "company": company},
        ).one()
        if row[1]:
            values["ingresos"] = Decimal(row[0] or 0)
            notes.append(f"Ingresos: {int(row[1])} pedido(s) de venta confirmados del proyecto.")
        else:
            notes.append("Sin pedidos de venta confirmados vinculados al proyecto.")
        total = db.execute(
            text(
                "SELECT sum(allocated_hours) FROM raw.project_task"
                " WHERE tenant_id = :t AND project_id = :project AND COALESCE(active, true)"
            ),
            {"t": tenant, "project": project["odoo_id"]},
        ).scalar()
        assigned = (
            Decimal(total)
            if total
            else (Decimal(project["horas_asignadas"]) if project["horas_asignadas"] else None)
        )
        if assigned:
            task_hours = assigned
        # Coste hora medio observado en los partes de horas de este proyecto.
        timesheets = db.execute(
            text(
                "SELECT -sum(amount), sum(unit_amount) FROM raw.account_analytic_line"
                " WHERE tenant_id = :t AND project_id = :project AND unit_amount > 0"
                "   AND amount < 0"
            ),
            {"t": tenant, "project": project["odoo_id"]},
        ).one()
        if task_hours and timesheets[1]:
            rate = Decimal(timesheets[0]) / Decimal(timesheets[1])
            values["personal"] = (task_hours * rate).quantize(CENT)
            notes.append(
                f"Personal: {hours(task_hours)} h asignadas por {money(rate)} €/h, el coste hora"
                " medio de los partes de horas del proyecto."
            )
        elif task_hours:
            notes.append(
                "Personal: hay horas asignadas pero ningún parte de horas del que sacar el coste"
                " hora."
            )
        else:
            notes.append("Personal: el proyecto no tiene horas asignadas.")
    else:
        notes.append("Cuenta analítica sin proyecto de Odoo: no hay pedidos ni horas asignadas.")
    if account is not None:
        share = SHARE_OF.format(column="pl.analytic_distribution")
        bought = db.execute(
            text(
                f"SELECT sum(pl.price_subtotal * {share} / 100), count(DISTINCT po.odoo_id)"  # noqa: S608
                "  FROM raw.purchase_order_line pl"
                "  JOIN raw.purchase_order po ON po.tenant_id = pl.tenant_id"
                "   AND po.odoo_id = pl.order_id"
                " WHERE pl.tenant_id = :t AND po.state = 'purchase'"
                "   AND jsonb_typeof(pl.analytic_distribution) = 'object'"
                f"  AND {share} > 0"
                "   AND (CAST(:company AS bigint) IS NULL OR po.company_id = :company)"
            ),
            {"t": tenant, "account": account, "company": company},
        ).one()
        if bought[1]:
            values["compras"] = Decimal(bought[0] or 0).quantize(CENT)
            notes.append(
                f"Compras: {int(bought[1])} pedido(s) de compra confirmados repartidos a la cuenta."
            )
        else:
            notes.append("Compras: sin pedidos de compra confirmados repartidos a la cuenta.")
    notes.append(
        "Otros gastos: Odoo no tiene de dónde derivarlos; solo salen de un presupuesto propio."
    )
    return _view("derivado", values, task_hours, notes)


def own_versions(db: Session, tenant: uuid.UUID, key: str) -> list[dict[str, Any]]:
    """Versiones del presupuesto propio, de la más reciente a la más antigua."""
    rows = db.execute(
        text(
            "SELECT version, created_at, ingresos, personal, compras, otros, horas, motivo,"
            "       created_by FROM project_budgets"
            " WHERE tenant_id = :t AND project_key = :key ORDER BY version DESC"
        ),
        {"t": tenant, "key": key},
    ).all()
    return [
        {
            "version": int(r[0]),
            "creado": r[1].isoformat(),
            "ingresos": money(Decimal(r[2])),
            "personal": money(Decimal(r[3])),
            "compras": money(Decimal(r[4])),
            "otros": money(Decimal(r[5])),
            "horas": hours(Decimal(r[6])) if r[6] is not None else None,
            "motivo": r[7],
            "creado_por": str(r[8]) if r[8] else None,
        }
        for r in rows
    ]


def budget(
    db: Session, tenant: uuid.UUID, project: dict[str, Any], company: int | None = None
) -> dict[str, Any]:
    """El presupuesto teórico que vale (el propio si existe, si no el derivado) y sus fuentes."""
    versions = own_versions(db, tenant, project["id"])
    derived = derived_budget(db, tenant, project, company)
    if versions:
        latest = versions[0]
        values: dict[str, Decimal | None] = {
            "ingresos": Decimal(latest["ingresos"]),
            "personal": Decimal(latest["personal"]),
            "compras": Decimal(latest["compras"]),
            "otros": Decimal(latest["otros"]),
        }
        notes = [
            f"Presupuesto propio, versión {latest['version']}"
            + (f": {latest['motivo']}" if latest["motivo"] else "")
            + "."
        ]
        if company is not None:
            # El presupuesto propio no se reparte por empresa: se avisa de la comparación.
            notes.append(
                "El presupuesto propio es del proyecto entero; lo real que se compara con él es"
                " solo la parte de la empresa seleccionada."
            )
        effective = _view(
            "propio", values, Decimal(latest["horas"]) if latest["horas"] else None, notes
        )
    elif derived["ingresos"] is not None or derived["costes"] is not None:
        effective = derived
    else:
        effective = {**derived, "fuente": "ninguno"}
    return {"vigente": effective, "derivado": derived, "versiones": versions}


def save_budget(
    db: Session,
    tenant: uuid.UUID,
    key: str,
    values: dict[str, Decimal],
    hours_value: Decimal | None,
    reason: str | None,
    user: uuid.UUID | None,
) -> int:
    """Guarda una versión nueva del presupuesto propio y devuelve su número."""
    next_version = db.execute(
        text(
            "SELECT COALESCE(max(version), 0) + 1 FROM project_budgets"
            " WHERE tenant_id = :t AND project_key = :key"
        ),
        {"t": tenant, "key": key},
    ).scalar_one()
    db.execute(
        text(
            "INSERT INTO project_budgets (tenant_id, project_key, version, created_by, ingresos,"
            " personal, compras, otros, horas, motivo) VALUES (:t, :key, :version, :user,"
            " :ingresos, :personal, :compras, :otros, :horas, :reason)"
        ),
        {
            "t": tenant,
            "key": key,
            "version": next_version,
            "user": user,
            "ingresos": values["ingresos"],
            "personal": values["personal"],
            "compras": values["compras"],
            "otros": values["otros"],
            "horas": hours_value,
            "reason": reason,
        },
    )
    return int(next_version)
