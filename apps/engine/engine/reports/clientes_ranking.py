"""Ranking de clientes por rentabilidad y por facturación, con las suscripciones aparte.

Lee de la copia de PostgreSQL, nunca de Odoo en vivo. La facturación son las líneas de ingresos
publicadas (sin impuestos, con abonos); el cliente es el contacto comercial de la factura.

**Qué cuenta como suscripción** (Odoo 19 y 20, módulo `sale_subscription`): una línea de factura
es de suscripción si Odoo la vincula a un contrato (`subscription_id`) o, si no, si sale de un
pedido marcado como suscripción y su producto es recurrente. Lo demás es venta puntual. Sin el
módulo, esos campos llegan vacíos: todo cuenta como venta puntual y el informe lo avisa.

**Rentabilidad**: igual que en la ficha del cliente, el margen solo cuenta los productos con coste
de ventas vinculado a ese cliente en el periodo. Sin ninguno es «no evaluable» y el cliente no
entra en el orden por rentabilidad: nunca un margen del 100 % por un coste que no consta. El coste
de un producto se reparte entre suscripción y venta puntual en proporción a sus ventas.
"""

import uuid
from datetime import date
from decimal import Decimal
from typing import Any

from sqlalchemy import text
from sqlalchemy.orm import Session

from engine.reports.clientes import _pct, money

ZERO = Decimal(0)
MAX_ROWS = 2000
# Estados de `sale.order.subscription_state` que son un contrato vivo.
ACTIVE_STATES = ("3_progress", "4_paused")

# Una línea de factura (alias l) es de suscripción. Los ids de `sale_line_ids` llegan como lista.
IS_SUBSCRIPTION = (
    "(l.subscription_id IS NOT NULL OR ("
    " COALESCE(pp.recurring_invoice, false)"
    " AND jsonb_typeof(l.sale_line_ids) = 'array'"
    " AND EXISTS (SELECT 1 FROM jsonb_array_elements_text(l.sale_line_ids) e"
    "   JOIN raw.sale_order_line sol ON sol.tenant_id = l.tenant_id"
    "    AND sol.odoo_id = CAST(e.value AS bigint)"
    "   JOIN raw.sale_order so ON so.tenant_id = l.tenant_id AND so.odoo_id = sol.order_id"
    "  WHERE so.is_subscription)))"
)
PRODUCT_JOIN = (
    " LEFT JOIN raw.product_product pp ON pp.tenant_id = l.tenant_id AND pp.odoo_id = l.product_id"
)


def subscriptions_available(db: Session, tenant: uuid.UUID) -> bool:
    """¿Ha copiado la sincronización algún dato de suscripciones de este Odoo?"""
    return bool(
        db.execute(
            text(
                "SELECT EXISTS (SELECT 1 FROM raw.sale_order"
                " WHERE tenant_id = :t AND is_subscription IS NOT NULL)"
            ),
            {"t": tenant},
        ).scalar()
    )


def active_subscriptions(
    db: Session, tenant: uuid.UUID, salesperson: int | None = None, company: int | None = None
) -> dict[int, tuple[int, Decimal]]:
    """Por cliente (contacto comercial): contratos vivos y su ingreso mensual recurrente.

    Con `company`, solo los contratos de esa empresa: el de la matriz no es de la filial."""
    rows = db.execute(
        text(
            "SELECT COALESCE(p.commercial_partner_id, so.partner_id), count(*),"
            "       COALESCE(sum(so.recurring_monthly)"
            "                FILTER (WHERE so.subscription_state = '3_progress'), 0)"
            "  FROM raw.sale_order so"
            "  LEFT JOIN raw.res_partner p ON p.tenant_id = so.tenant_id"
            "   AND p.odoo_id = so.partner_id"
            " WHERE so.tenant_id = :t AND so.is_subscription"
            "   AND so.subscription_state = ANY(:states) AND so.partner_id IS NOT NULL"
            "   AND (CAST(:sales AS bigint) IS NULL OR so.user_id = :sales)"
            "   AND (CAST(:company AS bigint) IS NULL OR so.company_id = :company)"
            " GROUP BY 1"
        ),
        {"t": tenant, "states": list(ACTIVE_STATES), "sales": salesperson, "company": company},
    ).all()
    return {int(r[0]): (int(r[1]), Decimal(r[2])) for r in rows}


def subscription_billing(
    db: Session,
    tenant: uuid.UUID,
    start: date,
    end: date,
    clients: list[int],
    salesperson: int | None = None,
    company: int | None = None,
) -> dict[int, Decimal]:
    """Facturación por suscripción de unos clientes en un periodo (para el buscador)."""
    if not clients:
        return {}
    rows = db.execute(
        text(
            "SELECT COALESCE(m.commercial_partner_id, m.partner_id), -sum(l.balance)"  # noqa: S608
            "  FROM raw.account_move_line l"
            "  JOIN account_lines al ON al.tenant_id = l.tenant_id"
            "   AND al.cuenta_id = l.account_id AND al.linea = 'ingresos'"
            "  JOIN raw.account_move m ON m.tenant_id = l.tenant_id AND m.odoo_id = l.move_id"
            f" {PRODUCT_JOIN}"
            " WHERE l.tenant_id = :t AND l.parent_state = 'posted'"
            "   AND l.date BETWEEN :start AND :end"
            "   AND m.move_type IN ('out_invoice', 'out_refund')"
            "   AND COALESCE(m.commercial_partner_id, m.partner_id) = ANY(:clients)"
            "   AND (CAST(:sales AS bigint) IS NULL OR m.invoice_user_id = :sales)"
            "   AND (CAST(:company AS bigint) IS NULL OR l.company_id = :company)"
            f"   AND {IS_SUBSCRIPTION}"
            " GROUP BY 1"
        ),
        {
            "t": tenant,
            "start": start,
            "end": end,
            "clients": clients,
            "sales": salesperson,
            "company": company,
        },
    ).all()
    return {int(r[0]): Decimal(r[1]) for r in rows}


# Líneas de resultados que son compras y gastos de un proyecto (no financieros ni impuestos).
PROJECT_COST_LINES = ("coste_ventas", "personal", "otros_gastos_explotacion")


def project_costs(
    db: Session, tenant: uuid.UUID, start: date, end: date, company: int | None
) -> dict[int, list[dict[str, Any]]]:
    """Costes de los proyectos de cada cliente: apuntes analíticos de sus cuentas analíticas.

    La cuenta analítica es el proyecto y lleva el cliente (`partner_id`); un cliente puede tener
    varias. Cuenta lo contabilizado en compras y gastos (el importe analítico va con signo: los
    costes son negativos, así que se invierte). No cuenta los apuntes que vienen de una factura de
    venta del propio cliente: ese coste ya entra como coste de ventas vinculado a sus productos.
    """
    rows = db.execute(
        text(
            "SELECT COALESCE(p.commercial_partner_id, a.partner_id), a.odoo_id, a.name,"
            "       -sum(l.amount), count(*)"
            "  FROM raw.account_analytic_line l"
            "  JOIN raw.account_analytic_account a ON a.tenant_id = l.tenant_id"
            "   AND a.odoo_id = l.account_id AND a.partner_id IS NOT NULL"
            "  LEFT JOIN raw.res_partner p ON p.tenant_id = a.tenant_id"
            "   AND p.odoo_id = a.partner_id"
            "  JOIN account_lines al ON al.tenant_id = l.tenant_id"
            "   AND al.cuenta_id = l.general_account_id AND al.linea = ANY(:lines)"
            "  LEFT JOIN raw.account_move_line ml ON ml.tenant_id = l.tenant_id"
            "   AND ml.odoo_id = l.move_line_id"
            "  LEFT JOIN raw.account_move m ON m.tenant_id = l.tenant_id AND m.odoo_id = ml.move_id"
            " WHERE l.tenant_id = :t AND l.date BETWEEN :start AND :end"
            "   AND (m.move_type IS NULL OR m.move_type NOT IN ('out_invoice', 'out_refund'))"
            "   AND (CAST(:company AS bigint) IS NULL OR l.company_id = :company)"
            " GROUP BY 1, 2, 3"
        ),
        {
            "t": tenant,
            "start": start,
            "end": end,
            "company": company,
            "lines": list(PROJECT_COST_LINES),
        },
    ).all()
    found: dict[int, list[dict[str, Any]]] = {}
    for client, account, name, cost, count in rows:
        found.setdefault(int(client), []).append(
            {
                "id": int(account),
                "nombre": name or f"Proyecto {int(account)}",
                "coste": Decimal(cost),
                "apuntes": int(count),
            }
        )
    for projects in found.values():
        projects.sort(key=lambda r: (-r["coste"], r["nombre"], r["id"]))
    return found


def _split(cost: Decimal, sub_sales: Decimal, other_sales: Decimal) -> tuple[Decimal, Decimal]:
    """Coste de un producto repartido entre suscripción y resto según sus ventas (suma exacta)."""
    whole = sub_sales + other_sales
    if sub_sales == 0 or whole == 0:
        return ZERO, cost
    if other_sales == 0:
        return cost, ZERO
    part = (cost * sub_sales / whole).quantize(Decimal("0.01"))
    return part, cost - part


def client_ranking(
    db: Session,
    tenant: uuid.UUID,
    start: date,
    end: date,
    company: int | None = None,
    salesperson: int | None = None,
    limit: int = MAX_ROWS,
) -> dict[str, Any]:
    """Todos los clientes con ventas en el periodo, con su posición por facturación y por margen."""
    params: dict[str, Any] = {
        "t": tenant,
        "start": start,
        "end": end,
        "company": company,
        "sales": salesperson,
    }
    lines = db.execute(
        text(
            "SELECT COALESCE(m.commercial_partner_id, m.partner_id) AS client,"  # noqa: S608
            "       l.product_id, al.linea,"
            f"      (al.linea = 'ingresos' AND {IS_SUBSCRIPTION}) AS sub,"
            "       sum(l.balance), count(*)"
            "  FROM raw.account_move_line l"
            "  JOIN account_lines al ON al.tenant_id = l.tenant_id"
            "   AND al.cuenta_id = l.account_id AND al.linea IN ('ingresos', 'coste_ventas')"
            "  JOIN raw.account_move m ON m.tenant_id = l.tenant_id AND m.odoo_id = l.move_id"
            f" {PRODUCT_JOIN}"
            " WHERE l.tenant_id = :t AND l.parent_state = 'posted'"
            "   AND l.date BETWEEN :start AND :end"
            "   AND m.move_type IN ('out_invoice', 'out_refund')"
            "   AND COALESCE(m.commercial_partner_id, m.partner_id) IS NOT NULL"
            "   AND (CAST(:company AS bigint) IS NULL OR l.company_id = :company)"
            "   AND (CAST(:sales AS bigint) IS NULL OR m.invoice_user_id = :sales)"
            " GROUP BY 1, 2, 3, 4"
        ),
        params,
    ).all()
    # Por cliente y producto: ventas de suscripción, del resto, coste y nº de líneas de coste.
    book: dict[int, dict[int | None, list[Decimal]]] = {}
    for client, product, line, sub, balance, count in lines:
        cell = book.setdefault(int(client), {}).setdefault(product, [ZERO, ZERO, ZERO, ZERO])
        if line == "ingresos":
            cell[0 if sub else 1] -= Decimal(balance)
        else:
            cell[2] += Decimal(balance)
            cell[3] += Decimal(count)

    active = active_subscriptions(db, tenant, salesperson, company)
    names = {
        int(r[0]): (r[1], r[2])
        for r in db.execute(
            text("SELECT odoo_id, name, vat FROM raw.res_partner WHERE tenant_id = :t"),
            {"t": tenant},
        ).all()
    }
    projects = project_costs(db, tenant, start, end, company)
    rows: list[dict[str, Any]] = []
    raw: list[tuple[Decimal, Decimal | None]] = []
    totals = {
        k: ZERO for k in ("sub", "other", "covered", "margin", "m_sub", "m_other", "prod", "proj")
    }
    for client, products in book.items():
        sub = sum((c[0] for c in products.values()), ZERO)
        other = sum((c[1] for c in products.values()), ZERO)
        sales = sub + other
        if sales == 0 and all(c[3] == 0 for c in products.values()):
            continue
        # Coste de ventas vinculado a productos: solo donde hay coste (si no, no se inventa).
        covered = ZERO
        prod_sub = prod_other = ZERO
        gross_sub = gross_other = ZERO  # ventas de los productos con coste, por tipo
        for cell in products.values():
            if cell[3] == 0 or cell[0] + cell[1] == 0:
                continue
            covered += cell[0] + cell[1]
            cost_sub, cost_other = _split(cell[2], cell[0], cell[1])
            prod_sub += cost_sub
            prod_other += cost_other
            gross_sub += cell[0]
            gross_other += cell[1]
        # Costes de sus proyectos (cuentas analíticas del cliente), repartidos según sus ventas.
        client_projects = projects.get(client, [])
        proj_cost = sum((p["coste"] for p in client_projects), ZERO)
        has_projects = bool(client_projects)
        proj_sub, proj_other = _split(proj_cost, sub, other) if has_projects else (ZERO, ZERO)
        if has_projects:
            # Con costes de proyecto, el margen cubre todas las ventas del cliente.
            covered = sales
            gross_sub, gross_other = sub, other
        evaluable = covered > 0
        m_sub = gross_sub - prod_sub - proj_sub
        m_other = gross_other - prod_other - proj_other
        sub_covered = evaluable and gross_sub != 0
        other_covered = evaluable and gross_other != 0
        margin = m_sub + m_other if evaluable else None
        cost_total = prod_sub + prod_other + proj_cost if evaluable else None
        count, mrr = active.get(client, (0, ZERO))
        name, vat = names.get(client, (None, None))
        rows.append(
            {
                "id": client,
                "nombre": name or f"Contacto {client}",
                "nif": vat or None,
                "facturacion": money(sales),
                "suscripciones": {
                    "facturacion": money(sub),
                    "peso_pct": _pct(sub, sales),
                    "margen": money(m_sub) if sub_covered else None,
                    "activas": count,
                    "mrr": money(mrr),
                },
                "resto": {
                    "facturacion": money(other),
                    "margen": money(m_other) if other_covered else None,
                },
                # Compras y gastos: coste de ventas vinculado a sus productos y costes de proyecto.
                "coste": None if cost_total is None else money(cost_total),
                "coste_producto": None if not evaluable else money(prod_sub + prod_other),
                "coste_proyectos": money(proj_cost) if has_projects else None,
                "proyectos": [
                    {"id": p["id"], "nombre": p["nombre"], "coste": money(p["coste"])}
                    for p in client_projects
                ],
                "margen": None if margin is None else money(margin),
                "margen_pct": None if margin is None else _pct(margin, covered),
                "cobertura_pct": _pct(covered, sales),
                "evaluable": evaluable,
            }
        )
        raw.append((sales, margin))
        totals["sub"] += sub
        totals["other"] += other
        if margin is not None:
            totals["covered"] += covered
            totals["margin"] += margin
            totals["m_sub"] += m_sub
            totals["m_other"] += m_other
            totals["prod"] += prod_sub + prod_other
            totals["proj"] += proj_cost

    # Posiciones: de más a menos. Los empates se deshacen por nombre, para que el orden sea estable.
    order = sorted(range(len(rows)), key=lambda i: (-raw[i][0], rows[i]["nombre"], rows[i]["id"]))
    for position, index in enumerate(order, start=1):
        rows[index]["posicion_facturacion"] = position
    profitable = sorted(
        (i for i in range(len(rows)) if raw[i][1] is not None),
        key=lambda i: (-(raw[i][1] or ZERO), rows[i]["nombre"], rows[i]["id"]),
    )
    for index in range(len(rows)):
        rows[index]["posicion_rentabilidad"] = None
    for position, index in enumerate(profitable, start=1):
        rows[index]["posicion_rentabilidad"] = position
    ordered = [rows[i] for i in order]
    all_sales = totals["sub"] + totals["other"]
    available = subscriptions_available(db, tenant)
    notes = [
        "Facturación sin impuestos y con abonos, de las líneas de ingresos publicadas en el"
        " periodo.",
        "Compras y gastos = coste de ventas vinculado a los productos del cliente más los costes de"
        " sus proyectos: lo contabilizado en compras, personal y gastos en las cuentas analíticas"
        " que llevan al cliente (sin contar lo que ya viene de sus propias facturas de venta).",
        "Sin coste vinculado ni costes de proyecto, la rentabilidad es «no evaluable» y el cliente"
        " no entra en ese orden. Con costes de proyecto, el margen cubre todas sus ventas.",
        "Suscripción: líneas de factura vinculadas por Odoo a un contrato de suscripción. Los"
        " contratos activos y su ingreso mensual recurrente son los de hoy, no los del periodo.",
    ]
    if not available:
        notes.append(
            "Este Odoo no ha enviado datos de suscripciones (módulo no instalado o sin"
            " sincronizar todavía): todo cuenta como venta puntual."
        )
    return {
        "periodo": {"desde": start.isoformat(), "hasta": end.isoformat()},
        "suscripciones_disponibles": available,
        "totales": {
            "clientes": len(rows),
            "clientes_con_suscripcion": sum(
                1
                for r in rows
                if r["suscripciones"]["activas"] > 0
                or Decimal(r["suscripciones"]["facturacion"]) != 0
            ),
            "clientes_evaluables": len(profitable),
            "facturacion": money(all_sales),
            "suscripciones": money(totals["sub"]),
            "resto": money(totals["other"]),
            "suscripciones_pct": _pct(totals["sub"], all_sales),
            "coste": money(totals["prod"] + totals["proj"]) if profitable else None,
            "coste_producto": money(totals["prod"]) if profitable else None,
            "coste_proyectos": money(totals["proj"]) if profitable else None,
            "clientes_con_proyectos": sum(1 for r in rows if r["proyectos"]),
            "margen": money(totals["margin"]) if profitable else None,
            "margen_suscripciones": money(totals["m_sub"]) if profitable else None,
            "margen_resto": money(totals["m_other"]) if profitable else None,
            "margen_pct": _pct(totals["margin"], totals["covered"]) if profitable else None,
            "cobertura_pct": _pct(totals["covered"], all_sales),
            "mrr": money(sum((v[1] for v in active.values()), ZERO)),
            "suscripciones_activas": sum(v[0] for v in active.values()),
        },
        "mostrados": min(len(ordered), limit),
        "clientes": ordered[:limit],
        "notas": notes,
    }
