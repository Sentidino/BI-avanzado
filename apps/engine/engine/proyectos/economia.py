"""Economía real de los proyectos (PRO-2): ingresos, costes por tipo, horas, vendido y comprometido.

Lee de la copia de PostgreSQL, nunca de Odoo en vivo. Un proyecto es una cuenta analítica; si hay
proyecto de Odoo, se enlaza por la suya. **La cuenta analítica es lo que une todo**: se suman los
apuntes analíticos de todas las empresas que la usan (el pedido puede estar en una empresa y las
facturas en otras) y se da el desglose por empresa.

De dónde sale cada cifra:

- **Ingresos y costes**: apuntes analíticos (`account.analytic.line`) de la cuenta. Odoo crea uno
  por cada línea de factura repartida a la cuenta, así que el reparto analítico ya viene aplicado y
  nada se cuenta dos veces. El importe analítico va con signo: ingresos en positivo, costes en
  negativo.
- **Tipo de coste**: por la línea de informe de su cuenta contable. Un parte de horas (apunte con
  proyecto y sin cuenta contable) es personal, valorado por Odoo al coste hora del empleado.
  Lo financiero, los impuestos y las amortizaciones no son coste del proyecto y se dan aparte.
- **Vendido**: pedidos de venta confirmados vinculados al proyecto (puede haber varios).
- **Comprometido**: pedidos de compra confirmados repartidos a la cuenta y aún sin facturar.

Sin dato no se inventa: un proyecto sin apuntes tiene margen «no evaluable», no un cero.
"""

import uuid
from datetime import date
from decimal import ROUND_HALF_EVEN, Decimal
from typing import Any

from sqlalchemy import text
from sqlalchemy.orm import Session

ZERO = Decimal(0)
CENT = Decimal("0.01")
COST_TYPES = ("personal", "compras", "otros_gastos", "sin_clasificar")
COST_LABELS = {
    "personal": "Personal y horas",
    "compras": "Compras y subcontratas",
    "otros_gastos": "Otros gastos",
    "sin_clasificar": "Costes sin cuenta contable",
}
# Tipo de cada apunte analítico (alias l, con al = su línea de informe). Constante de este módulo.
KIND = (
    "CASE"
    " WHEN al.linea IN ('ingresos', 'otros_ingresos') THEN 'ingresos'"
    " WHEN al.linea = 'coste_ventas' THEN 'compras'"
    " WHEN al.linea = 'personal' THEN 'personal'"
    " WHEN al.linea = 'otros_gastos_explotacion' THEN 'otros_gastos'"
    " WHEN l.general_account_id IS NULL AND l.project_id IS NOT NULL THEN 'personal'"
    " WHEN l.general_account_id IS NULL OR al.linea IS NULL THEN"
    "   CASE WHEN l.amount >= 0 THEN 'ingresos' ELSE 'sin_clasificar' END"
    " ELSE 'excluido' END"
)
# El reparto analítico de Odoo es {"7": 100.0} o {"7,12": 50.0} (varias cuentas a la vez).
SHARE_OF = (
    "(SELECT COALESCE(sum(CAST(d.value AS numeric)), 0)"
    "   FROM jsonb_each_text({column}) d"
    "  WHERE CAST(:account AS text) = ANY(string_to_array(d.key, ',')))"
)


def money(value: Decimal) -> str:
    """Importe a céntimos como texto: los importes nunca viajan como número."""
    return format(value.quantize(CENT, rounding=ROUND_HALF_EVEN), "f")


def pct(part: Decimal, whole: Decimal) -> str | None:
    """Porcentaje a dos decimales, o None si no hay con qué compararlo."""
    return None if whole <= 0 else money(part / whole * 100)


def hours(value: Decimal) -> str:
    return format(value.quantize(CENT, rounding=ROUND_HALF_EVEN), "f")


def _odoo_base(db: Session, tenant: uuid.UUID) -> str | None:
    base = db.execute(
        text("SELECT url FROM odoo_connections WHERE tenant_id = :t"), {"t": tenant}
    ).scalar_one_or_none()
    return base.rstrip("/") if base else None


def odoo_url(base: str | None, model: str, odoo_id: int | None) -> str | None:
    """Enlace al registro en Odoo: cada cifra del tablero lleva a su origen."""
    if not base or odoo_id is None:
        return None
    return f"{base}/web#id={odoo_id}&model={model}&view_type=form"


def _summary(cells: dict[str, Decimal], lines: int) -> dict[str, Any]:
    """Ingresos, costes por tipo y margen a partir de los importes por tipo (con su signo)."""
    income = cells.get("ingresos", ZERO)
    costs = {kind: -cells.get(kind, ZERO) for kind in COST_TYPES}
    cost = sum(costs.values(), ZERO)
    evaluable = lines > 0
    return {
        "ingresos": money(income),
        "costes": money(cost),
        "costes_por_tipo": [
            {"tipo": kind, "nombre": COST_LABELS[kind], "importe": money(costs[kind])}
            for kind in COST_TYPES
        ],
        "margen": money(income - cost) if evaluable else None,
        "margen_pct": pct(income - cost, income) if evaluable else None,
        # Financiero, impuestos y amortizaciones repartidos a la cuenta: no son coste del proyecto.
        "excluido": money(-cells.get("excluido", ZERO)),
        "evaluable": evaluable,
        "apuntes": lines,
    }


def _active_in(
    db: Session, tenant: uuid.UUID, company: int
) -> tuple[set[int], set[int], set[int], set[int]]:
    """Cuentas analíticas y proyectos con actividad: en cualquier empresa y en la pedida.

    Actividad son apuntes analíticos (por cuenta) y pedidos de venta confirmados (por proyecto).
    """
    accounts_any: set[int] = set()
    accounts_here: set[int] = set()
    for account, here in db.execute(
        text(
            "SELECT account_id, bool_or(company_id = :company)"
            "  FROM raw.account_analytic_line"
            " WHERE tenant_id = :t AND account_id IS NOT NULL GROUP BY 1"
        ),
        {"t": tenant, "company": company},
    ):
        accounts_any.add(int(account))
        if here:
            accounts_here.add(int(account))
    projects_any: set[int] = set()
    projects_here: set[int] = set()
    for project, here in db.execute(
        text(
            "SELECT COALESCE(sl.project_id, so.project_id), bool_or(so.company_id = :company)"
            "  FROM raw.sale_order_line sl"
            "  JOIN raw.sale_order so ON so.tenant_id = sl.tenant_id AND so.odoo_id = sl.order_id"
            " WHERE sl.tenant_id = :t AND so.state = 'sale'"
            "   AND COALESCE(sl.project_id, so.project_id) IS NOT NULL GROUP BY 1"
        ),
        {"t": tenant, "company": company},
    ):
        projects_any.add(int(project))
        if here:
            projects_here.add(int(project))
    return accounts_any, accounts_here, projects_any, projects_here


def _projects(
    db: Session,
    tenant: uuid.UUID,
    manager: int | None,
    only: tuple[str, int] | None = None,
    company: int | None = None,
) -> list[dict[str, Any]]:
    """Proyectos de Odoo (sin plantillas) y cuentas analíticas con cliente y sin proyecto.

    Con `company`, se quitan los que tienen toda su actividad en otras empresas. Uno sin
    actividad en ninguna (recién creado) se mantiene: no se puede decir de quién es.
    """
    rows = db.execute(
        text(
            "SELECT 'p' AS origen, p.odoo_id, p.name, p.account_id,"
            "       COALESCE(p.partner_id, a.partner_id), COALESCE(p.partner_id_name, c.name),"
            "       p.user_id, p.user_id_name, p.date_start, p.date, p.stage_id_name,"
            "       p.last_update_status, p.allocated_hours, COALESCE(p.active, true)"
            "  FROM raw.project_project p"
            "  LEFT JOIN raw.account_analytic_account a ON a.tenant_id = p.tenant_id"
            "   AND a.odoo_id = p.account_id"
            "  LEFT JOIN raw.res_partner c ON c.tenant_id = p.tenant_id"
            "   AND c.odoo_id = COALESCE(p.partner_id, a.partner_id)"
            " WHERE p.tenant_id = :t AND NOT COALESCE(p.is_template, false)"
            "   AND (CAST(:manager AS bigint) IS NULL OR p.user_id = :manager)"
            " UNION ALL "
            "SELECT 'c', a.odoo_id, a.name, a.odoo_id, a.partner_id, c.name,"
            "       NULL, NULL, NULL, NULL, NULL, NULL, NULL, COALESCE(a.active, true)"
            "  FROM raw.account_analytic_account a"
            "  LEFT JOIN raw.res_partner c ON c.tenant_id = a.tenant_id"
            "   AND c.odoo_id = a.partner_id"
            " WHERE a.tenant_id = :t AND a.partner_id IS NOT NULL"
            # Quien solo ve sus proyectos no ve las cuentas sin proyecto: no tienen responsable.
            "   AND CAST(:manager AS bigint) IS NULL"
            "   AND NOT EXISTS (SELECT 1 FROM raw.project_project p"
            "                    WHERE p.tenant_id = a.tenant_id AND p.account_id = a.odoo_id"
            "                      AND NOT COALESCE(p.is_template, false))"
            " ORDER BY 3, 2"
        ),
        {"t": tenant, "manager": manager},
    ).all()
    found = []
    activity = _active_in(db, tenant, company) if company is not None else None
    for r in rows:
        if only is not None and (r[0], int(r[1])) != only:
            continue
        if activity is not None:
            accounts_any, accounts_here, projects_any, projects_here = activity
            account = int(r[3]) if r[3] is not None else None
            project = int(r[1]) if r[0] == "p" else None
            here = account in accounts_here or project in projects_here
            elsewhere = account in accounts_any or project in projects_any
            if elsewhere and not here:
                continue
        found.append(
            {
                "id": f"{r[0]}-{int(r[1])}",
                "origen": "proyecto" if r[0] == "p" else "cuenta_analitica",
                "odoo_id": int(r[1]),
                "nombre": r[2] or f"Proyecto {int(r[1])}",
                "cuenta_analitica_id": int(r[3]) if r[3] is not None else None,
                "cliente_id": int(r[4]) if r[4] is not None else None,
                "cliente": r[5],
                "responsable_id": int(r[6]) if r[6] is not None else None,
                "responsable": r[7],
                "inicio": r[8].isoformat() if r[8] else None,
                "fin": r[9].isoformat() if r[9] else None,
                "fase": r[10],
                "estado_odoo": r[11],
                "horas_asignadas": hours(Decimal(r[12])) if r[12] is not None else None,
                "activo": bool(r[13]),
            }
        )
    return found


def find_project(
    db: Session,
    tenant: uuid.UUID,
    key: str,
    manager: int | None = None,
    company: int | None = None,
) -> dict[str, Any] | None:
    """El proyecto de la cartera con ese identificador («p-12» o «c-7»), o None si no existe o no
    está entre los del usuario."""
    origin, _, raw_id = key.partition("-")
    if origin not in ("p", "c") or not raw_id.isdigit():
        return None
    found = _projects(db, tenant, manager, only=(origin, int(raw_id)), company=company)
    return found[0] if found else None


def _sold(
    db: Session,
    tenant: uuid.UUID,
    project_ids: list[int],
    until: date | None,
    company: int | None = None,
) -> dict[int, tuple[Decimal, int]]:
    """Por proyecto de Odoo: importe vendido sin impuestos en pedidos confirmados, y nº de pedidos.

    Un pedido vinculado al proyecto cuenta entero; de los demás, solo las líneas que lo generan.
    """
    if not project_ids:
        return {}
    rows = db.execute(
        text(
            "SELECT COALESCE(sl.project_id, so.project_id), sum(sl.price_subtotal),"
            "       count(DISTINCT so.odoo_id)"
            "  FROM raw.sale_order_line sl"
            "  JOIN raw.sale_order so ON so.tenant_id = sl.tenant_id AND so.odoo_id = sl.order_id"
            " WHERE sl.tenant_id = :t AND so.state = 'sale'"
            "   AND COALESCE(sl.display_type, '') NOT IN ('line_section', 'line_note')"
            "   AND COALESCE(sl.project_id, so.project_id) = ANY(:projects)"
            "   AND (CAST(:until AS date) IS NULL OR CAST(so.date_order AS date) <= :until)"
            "   AND (CAST(:company AS bigint) IS NULL OR so.company_id = :company)"
            " GROUP BY 1"
        ),
        {"t": tenant, "projects": project_ids, "until": until, "company": company},
    ).all()
    return {int(r[0]): (Decimal(r[1] or 0), int(r[2])) for r in rows}


def portfolio(
    db: Session,
    tenant: uuid.UUID,
    until: date | None = None,
    manager: int | None = None,
    company: int | None = None,
) -> dict[str, Any]:
    """Cartera: cada proyecto con su economía real acumulada hasta `until` (o hasta hoy).

    Con `company`, solo la parte de esa empresa: sus apuntes, sus pedidos y sus proyectos.
    """
    projects = _projects(db, tenant, manager, company=company)
    accounts = sorted({p["cuenta_analitica_id"] for p in projects if p["cuenta_analitica_id"]})
    cells: dict[int, dict[str, Decimal]] = {}
    counts: dict[int, int] = {}
    worked: dict[int, Decimal] = {}
    if accounts:
        for account, kind, amount, lines, time in db.execute(
            text(
                f"SELECT l.account_id, {KIND} AS tipo, sum(l.amount), count(*),"  # noqa: S608
                "       sum(CASE WHEN l.project_id IS NOT NULL THEN COALESCE(l.unit_amount, 0)"
                "                ELSE 0 END)"
                "  FROM raw.account_analytic_line l"
                "  LEFT JOIN account_lines al ON al.tenant_id = l.tenant_id"
                "   AND al.cuenta_id = l.general_account_id"
                " WHERE l.tenant_id = :t AND l.account_id = ANY(:accounts)"
                "   AND (CAST(:until AS date) IS NULL OR l.date <= :until)"
                "   AND (CAST(:company AS bigint) IS NULL OR l.company_id = :company)"
                " GROUP BY 1, 2"
            ),
            {"t": tenant, "accounts": accounts, "until": until, "company": company},
        ):
            cells.setdefault(int(account), {})[kind] = Decimal(amount or 0)
            counts[int(account)] = counts.get(int(account), 0) + int(lines)
            worked[int(account)] = worked.get(int(account), ZERO) + Decimal(time or 0)
    sold = _sold(
        db, tenant, [p["odoo_id"] for p in projects if p["origen"] == "proyecto"], until, company
    )
    shared: dict[int, int] = {}
    for p in projects:
        if p["cuenta_analitica_id"]:
            shared[p["cuenta_analitica_id"]] = shared.get(p["cuenta_analitica_id"], 0) + 1
    base = _odoo_base(db, tenant)
    rows = []
    totals: dict[str, Decimal] = {}
    total_lines = 0
    counted: set[int] = set()
    for p in projects:
        account = p["cuenta_analitica_id"]
        summary = _summary(cells.get(account or 0, {}), counts.get(account or 0, 0))
        amount, orders = (
            sold.get(p["odoo_id"], (ZERO, 0)) if p["origen"] == "proyecto" else (ZERO, 0)
        )
        rows.append(
            {
                **p,
                **summary,
                "vendido": money(amount) if orders else None,
                "pedidos": orders,
                "pendiente_de_facturar": money(amount - Decimal(summary["ingresos"]))
                if orders
                else None,
                "horas_realizadas": hours(worked.get(account or 0, ZERO)),
                # Varias proyectos con la misma cuenta analítica comparten su economía: se avisa.
                "cuenta_compartida": bool(account) and shared.get(account or 0, 0) > 1,
                "sin_cuenta_analitica": account is None,
                "url_odoo": odoo_url(
                    base,
                    "project.project" if p["origen"] == "proyecto" else "account.analytic.account",
                    p["odoo_id"],
                ),
            }
        )
        if account and account not in counted:  # cada cuenta cuenta una vez en los totales
            counted.add(account)
            for kind, value in cells.get(account, {}).items():
                totals[kind] = totals.get(kind, ZERO) + value
            total_lines += counts.get(account, 0)
    return {
        "hasta": until.isoformat() if until else None,
        "totales": {**_summary(totals, total_lines), "proyectos": len(rows)},
        "proyectos": rows,
        "empresa_id": company,
        "notas": [
            "Ingresos y costes son los apuntes analíticos de la cuenta del proyecto, "
            + (
                "solo los de la empresa seleccionada"
                if company is not None
                else "de todas las empresas"
            )
            + ", acumulados desde el inicio. El reparto analítico ya viene aplicado.",
            "Personal incluye los partes de horas, valorados por Odoo al coste hora del empleado.",
            "Lo financiero, los impuestos y las amortizaciones no cuentan como coste del proyecto.",
            "Vendido son los pedidos de venta confirmados vinculados al proyecto, sin impuestos.",
        ],
    }


def project_detail(
    db: Session,
    tenant: uuid.UUID,
    key: str,
    until: date | None = None,
    manager: int | None = None,
    company: int | None = None,
) -> dict[str, Any] | None:
    """Ficha económica de un proyecto: por empresa, mes a mes, pedidos y compras comprometidas.

    Con `company`, solo la parte de esa empresa (y None si el proyecto es entero de otras).

    `key` es el identificador de la cartera («p-12» o «c-7»). None si no existe o no es suyo.
    """
    project = find_project(db, tenant, key, manager, company)
    if project is None:
        return None
    account = project["cuenta_analitica_id"]
    base = _odoo_base(db, tenant)
    params: dict[str, Any] = {"t": tenant, "account": account, "until": until, "company": company}
    by_company: dict[int | None, dict[str, Decimal]] = {}
    by_month: dict[str, dict[str, Decimal]] = {}
    lines_by_company: dict[int | None, int] = {}
    total: dict[str, Decimal] = {}
    total_lines = 0
    worked = ZERO
    if account is not None:
        for line_company, month, kind, amount, lines, time in db.execute(
            text(
                "SELECT l.company_id, to_char(date_trunc('month', l.date), 'YYYY-MM'),"  # noqa: S608
                f"      {KIND} AS tipo, sum(l.amount), count(*),"
                "       sum(CASE WHEN l.project_id IS NOT NULL THEN COALESCE(l.unit_amount, 0)"
                "                ELSE 0 END)"
                "  FROM raw.account_analytic_line l"
                "  LEFT JOIN account_lines al ON al.tenant_id = l.tenant_id"
                "   AND al.cuenta_id = l.general_account_id"
                " WHERE l.tenant_id = :t AND l.account_id = :account"
                "   AND (CAST(:until AS date) IS NULL OR l.date <= :until)"
                "   AND (CAST(:company AS bigint) IS NULL OR l.company_id = :company)"
                " GROUP BY 1, 2, 3"
            ),
            params,
        ):
            value = Decimal(amount or 0)
            company_id = int(line_company) if line_company is not None else None
            by_company.setdefault(company_id, {})
            by_company[company_id][kind] = by_company[company_id].get(kind, ZERO) + value
            lines_by_company[company_id] = lines_by_company.get(company_id, 0) + int(lines)
            by_month.setdefault(month, {})
            by_month[month][kind] = by_month[month].get(kind, ZERO) + value
            total[kind] = total.get(kind, ZERO) + value
            total_lines += int(lines)
            worked += Decimal(time or 0)
    companies: dict[int | None, str] = dict(
        db.execute(
            text("SELECT odoo_id, name FROM raw.res_company WHERE tenant_id = :t"), {"t": tenant}
        ).all()
    )
    # Mes a mes y acumulado: la base de la curva de gasto frente a avance.
    series = []
    running_income = running_cost = ZERO
    for month in sorted(by_month):
        cell = by_month[month]
        income = cell.get("ingresos", ZERO)
        cost = -sum((cell.get(kind, ZERO) for kind in COST_TYPES), ZERO)
        running_income += income
        running_cost += cost
        series.append(
            {
                "mes": month,
                "ingresos": money(income),
                "costes": money(cost),
                "ingresos_acumulados": money(running_income),
                "costes_acumulados": money(running_cost),
                "margen_acumulado": money(running_income - running_cost),
            }
        )
    orders: list[dict[str, Any]] = []
    sold_total = ZERO
    if project["origen"] == "proyecto":
        for r in db.execute(
            text(
                "SELECT so.odoo_id, so.name, CAST(so.date_order AS date), so.company_id,"
                "       so.partner_id, sum(sl.price_subtotal),"
                "       sum(sl.price_subtotal * CASE WHEN COALESCE(sl.product_uom_qty, 0) = 0"
                "           THEN 0 ELSE LEAST(COALESCE(sl.qty_invoiced, 0)"
                "                / sl.product_uom_qty, 1) END)"
                "  FROM raw.sale_order_line sl"
                "  JOIN raw.sale_order so ON so.tenant_id = sl.tenant_id"
                "   AND so.odoo_id = sl.order_id"
                " WHERE sl.tenant_id = :t AND so.state = 'sale'"
                "   AND COALESCE(sl.display_type, '') NOT IN ('line_section', 'line_note')"
                "   AND COALESCE(sl.project_id, so.project_id) = :project"
                "   AND (CAST(:until AS date) IS NULL OR CAST(so.date_order AS date) <= :until)"
                "   AND (CAST(:company AS bigint) IS NULL OR so.company_id = :company)"
                " GROUP BY 1, 2, 3, 4, 5 ORDER BY 3, 1"
            ),
            {"t": tenant, "project": project["odoo_id"], "until": until, "company": company},
        ):
            amount = Decimal(r[5] or 0)
            sold_total += amount
            orders.append(
                {
                    "id": int(r[0]),
                    "nombre": r[1],
                    "fecha": r[2].isoformat() if r[2] else None,
                    "empresa": companies.get(r[3]),
                    "importe": money(amount),
                    "facturado_segun_pedido": money(Decimal(r[6] or 0)),
                    "url_odoo": odoo_url(base, "sale.order", int(r[0])),
                }
            )
    committed: list[dict[str, Any]] = []
    committed_total = ZERO
    if account is not None:
        share = SHARE_OF.format(column="pl.analytic_distribution")
        for r in db.execute(
            text(
                "SELECT po.odoo_id, po.name, po.partner_id, c.name, po.company_id,"  # noqa: S608
                f"      sum(pl.price_subtotal * {share} / 100"
                "           * CASE WHEN COALESCE(pl.product_qty, 0) = 0 THEN 1"
                "             ELSE GREATEST(1 - COALESCE(pl.qty_invoiced, 0) / pl.product_qty, 0)"
                "             END)"
                "  FROM raw.purchase_order_line pl"
                "  JOIN raw.purchase_order po ON po.tenant_id = pl.tenant_id"
                "   AND po.odoo_id = pl.order_id"
                "  LEFT JOIN raw.res_partner c ON c.tenant_id = po.tenant_id"
                "   AND c.odoo_id = po.partner_id"
                " WHERE pl.tenant_id = :t AND po.state = 'purchase'"
                "   AND jsonb_typeof(pl.analytic_distribution) = 'object'"
                f"  AND {share} > 0"
                "   AND (CAST(:until AS date) IS NULL OR CAST(po.date_order AS date) <= :until)"
                "   AND (CAST(:company AS bigint) IS NULL OR po.company_id = :company)"
                " GROUP BY 1, 2, 3, 4, 5 ORDER BY 2"
            ),
            params,
        ):
            amount = Decimal(r[5] or 0).quantize(CENT, rounding=ROUND_HALF_EVEN)
            if amount == 0:
                continue  # ya facturado entero: es coste real, no comprometido
            committed_total += amount
            committed.append(
                {
                    "id": int(r[0]),
                    "nombre": r[1],
                    "proveedor": r[3],
                    "empresa": companies.get(r[4]),
                    "pendiente": money(amount),
                    "url_odoo": odoo_url(base, "purchase.order", int(r[0])),
                }
            )
    summary = _summary(total, total_lines)
    return {
        "hasta": until.isoformat() if until else None,
        "empresa_id": company,
        "proyecto": {
            **project,
            "url_odoo": odoo_url(
                base,
                "project.project"
                if project["origen"] == "proyecto"
                else "account.analytic.account",
                project["odoo_id"],
            ),
            "url_cuenta_analitica": odoo_url(base, "account.analytic.account", account),
        },
        "economia": {
            **summary,
            "vendido": money(sold_total) if orders else None,
            "pendiente_de_facturar": money(sold_total - Decimal(summary["ingresos"]))
            if orders
            else None,
            "comprometido": money(committed_total),
            "horas_realizadas": hours(worked),
        },
        "por_empresa": [
            {
                "empresa_id": company,
                "empresa": companies.get(company) if company is not None else None,
                **_summary(cells, lines_by_company.get(company, 0)),
            }
            for company, cells in sorted(
                by_company.items(), key=lambda item: (item[0] is None, item[0] or 0)
            )
        ],
        "por_mes": series,
        "pedidos": orders,
        "compras_comprometidas": committed,
        "avisos": [
            *(
                ["El proyecto no tiene cuenta analítica en Odoo: no hay economía que medir."]
                if account is None
                else []
            ),
            *(
                ["No hay apuntes analíticos en la cuenta del proyecto todavía."]
                if account is not None and total_lines == 0
                else []
            ),
            *(
                ["No hay pedidos de venta confirmados vinculados al proyecto."]
                if project["origen"] == "proyecto" and not orders
                else []
            ),
        ],
    }
