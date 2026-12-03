"""Suscripciones e instalaciones: altas y bajas de suscripciones y clientes con instalación.

Lee de la copia de PostgreSQL, nunca de Odoo en vivo. Importes en la moneda de la empresa (el
importe del pedido dividido por su tipo de cambio, como en el resto de informes de ventas).

**Alta**: suscripción nueva. Pedido de venta marcado como suscripción (`is_subscription`),
confirmado, con fecha de inicio (`start_date`) en el periodo y que no sale de otro contrato. En
Odoo 19 una renovación es un pedido nuevo que apunta al contrato anterior (`subscription_id`) y al
primero de la cadena (`origin_order_id`); un contrato nuevo los tiene vacíos. Si el Odoo del
cliente no tiene esos campos, las renovaciones no se pueden separar y el informe lo avisa.

**Baja**: suscripción cerrada (`subscription_state` = `6_churn`) con fecha de fin (`end_date`) en
el periodo, con su motivo de cierre (`close_reason_id`) si lo hay. Una renovación no es una baja:
Odoo deja el contrato renovado en `5_renewed`.

**Instalación**: pedido de venta confirmado (`sale` o `done`) con alguna línea de un producto cuyo
nombre empieza por «Instalación», por fecha del pedido. Cuentan también las líneas a 0 €.
"""

import uuid
from collections import defaultdict
from datetime import date, timedelta
from decimal import Decimal
from typing import Any

from sqlalchemy import text
from sqlalchemy.orm import Session

from engine.crm.activity import _odoo_base, _text
from engine.db import limit_statement_time

ZERO = Decimal(0)
CHURN = "6_churn"
CONFIRMED = ("sale", "done")
# Prefijo del nombre de los productos de instalación (no tienen referencia ni categoría propia).
INSTALL_PREFIX = "instalación"
# Hasta este número de días, la gráfica va por semanas; con más, por meses.
WEEKLY_UP_TO_DAYS = 92
MONTHS = ("ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic")

# Cliente: el contacto comercial (la empresa, no la persona de contacto).
CLIENT = "COALESCE(p.commercial_partner_id, so.partner_id)"
# Ingreso mensual recurrente en la moneda de la empresa. Sin dato en Odoo, sin cifra.
MONTHLY = "so.recurring_monthly / COALESCE(NULLIF(so.currency_rate, 0), 1)"


def _order_url(base: str | None, odoo_id: int) -> str | None:
    return f"{base}/web#id={odoo_id}&model=sale.order&view_type=form" if base else None


def _scope(comercial: int | None, company: int | None) -> str:
    """Filtros de comercial y empresa sobre el pedido (alias so). Constantes de este módulo."""
    sql = ""
    if comercial is not None:
        sql += " AND so.user_id = :c"
    if company is not None:
        sql += " AND so.company_id = :company"
    return sql


def _buckets(start: date, end: date) -> tuple[str, list[tuple[date, date, str]]]:
    """Tramos de la gráfica: semanas (de lunes a domingo) o meses, recortados al periodo."""
    buckets: list[tuple[date, date, str]] = []
    if (end - start).days < WEEKLY_UP_TO_DAYS:
        monday = start - timedelta(days=start.weekday())
        while monday <= end:
            sunday = monday + timedelta(days=6)
            first = max(monday, start)
            buckets.append((first, min(sunday, end), f"{first.day} {MONTHS[first.month - 1]}"))
            monday += timedelta(days=7)
        return "semana", buckets
    month = start.replace(day=1)
    while month <= end:
        following = (month.replace(day=28) + timedelta(days=4)).replace(day=1)
        label = f"{MONTHS[month.month - 1]} {month.year}"
        buckets.append((max(month, start), min(following - timedelta(days=1), end), label))
        month = following
    return "mes", buckets


def _subscriptions(
    db: Session,
    tenant: uuid.UUID,
    where: str,
    date_column: str,
    params: dict[str, Any],
    base: str | None,
) -> list[dict[str, Any]]:
    rows = db.execute(
        text(
            f"SELECT so.odoo_id, so.name, {CLIENT}, cp.name, so.plan_id_name, {date_column},"
            f"       {MONTHLY}, so.user_id_name, so.close_reason_id_name"
            "  FROM raw.sale_order so"
            "  LEFT JOIN raw.res_partner p ON p.tenant_id = so.tenant_id"
            "   AND p.odoo_id = so.partner_id"
            "  LEFT JOIN raw.res_partner cp ON cp.tenant_id = so.tenant_id"
            f"   AND cp.odoo_id = {CLIENT}"
            f" WHERE so.tenant_id = :t AND so.is_subscription AND {where}"
            f"   AND {date_column} BETWEEN :a AND :b"
            + _scope(params.get("c"), params.get("company"))
            + f" ORDER BY {date_column}, so.name"
        ),
        {**params, "t": tenant},
    ).all()
    return [
        {
            "pedido_id": int(r[0]),
            "pedido": r[1],
            "pedido_url": _order_url(base, int(r[0])),
            "cliente_id": None if r[2] is None else int(r[2]),
            "cliente": r[3] or "Sin cliente",
            "plan": r[4],
            "fecha": r[5].isoformat(),
            "mensual": None if r[6] is None else Decimal(r[6]),
            "comercial": r[7] or "Sin comercial",
            "motivo": r[8],
        }
        for r in rows
    ]


def _total(rows: list[dict[str, Any]]) -> dict[str, Any]:
    known = [row["mensual"] for row in rows if row["mensual"] is not None]
    return {
        "numero": len(rows),
        "mensual": _text(sum(known, ZERO)),
        # Contratos sin importe mensual en Odoo: no suman, y se dice cuántos son.
        "sin_importe": len(rows) - len(known),
    }


def _serialize(rows: list[dict[str, Any]]) -> list[dict[str, Any]]:
    return [{**row, "mensual": _text(row["mensual"])} for row in rows]


def _renewal_link(db: Session, tenant: uuid.UUID) -> bool | None:
    """¿Sabe la copia de qué contrato sale cada renovación?

    True si algún pedido trae el enlace; False si hay contratos renovados pero ninguno lo trae
    (el campo no existe en ese Odoo o falta sincronizar); None si no hay renovaciones."""
    row = db.execute(
        text(
            "SELECT bool_or(subscription_id IS NOT NULL OR origin_order_id IS NOT NULL),"
            "       bool_or(subscription_state = '5_renewed')"
            "  FROM raw.sale_order WHERE tenant_id = :t AND is_subscription"
        ),
        {"t": tenant},
    ).one()
    if row[0]:
        return True
    return False if row[1] else None


def _installations(
    db: Session,
    tenant: uuid.UUID,
    start: date,
    end: date,
    comercial: int | None,
    company: int | None,
    base: str | None,
) -> dict[str, Any]:
    rows = db.execute(
        text(
            f"SELECT v.pedido_id, so.name, v.fecha, {CLIENT}, cp.name, pp.name, v.base_empresa"
            "  FROM mart.fact_ventas v"
            "  JOIN raw.product_product pp ON pp.tenant_id = v.tenant_id"
            "   AND pp.odoo_id = v.producto_id"
            "  JOIN raw.sale_order so ON so.tenant_id = v.tenant_id AND so.odoo_id = v.pedido_id"
            "  LEFT JOIN raw.res_partner p ON p.tenant_id = so.tenant_id"
            "   AND p.odoo_id = so.partner_id"
            "  LEFT JOIN raw.res_partner cp ON cp.tenant_id = so.tenant_id"
            f"   AND cp.odoo_id = {CLIENT}"
            " WHERE v.tenant_id = :t AND v.estado = ANY(:confirmed)"
            "   AND v.fecha BETWEEN :a AND :b"
            "   AND lower(pp.name) LIKE :prefix"
            + _scope(comercial, company).replace("so.company_id", "v.empresa_id")
            + " ORDER BY v.fecha, so.name"
        ),
        {
            "t": tenant,
            "a": start,
            "b": end,
            "c": comercial,
            "company": company,
            "confirmed": list(CONFIRMED),
            "prefix": f"{INSTALL_PREFIX}%",
        },
    ).all()
    clients: dict[int | None, dict[str, Any]] = {}
    products: dict[str, dict[str, Any]] = defaultdict(
        lambda: {"pedidos": set(), "clientes": set(), "importe": ZERO}
    )
    orders: set[int] = set()
    total = ZERO
    for order_id, order, day, client_id, client, product, amount in rows:
        key = None if client_id is None else int(client_id)
        entry = clients.setdefault(
            key,
            {
                "cliente_id": key,
                "cliente": client or "Sin cliente",
                "productos": [],
                "pedidos": set(),
                "importe": ZERO,
                "ultimo": None,
                "ultimo_id": None,
                "ultimo_pedido": None,
            },
        )
        if product not in entry["productos"]:
            entry["productos"].append(product)
        entry["pedidos"].add(int(order_id))
        entry["importe"] += Decimal(amount)
        if entry["ultimo"] is None or (day, order) >= (entry["ultimo"], entry["ultimo_pedido"]):
            entry["ultimo"], entry["ultimo_id"], entry["ultimo_pedido"] = day, int(order_id), order
        stats = products[product]
        stats["pedidos"].add(int(order_id))
        stats["clientes"].add(key)
        stats["importe"] += Decimal(amount)
        orders.add(int(order_id))
        total += Decimal(amount)
    table = sorted(clients.values(), key=lambda row: (-row["importe"], row["cliente"]))
    return {
        "totales": {"clientes": len(clients), "pedidos": len(orders), "importe": _text(total)},
        "clientes": [
            {
                "cliente_id": row["cliente_id"],
                "cliente": row["cliente"],
                "productos": sorted(row["productos"]),
                "pedidos": len(row["pedidos"]),
                "importe": _text(row["importe"]),
                "ultimo_pedido": row["ultimo"].isoformat(),
                "ultimo_pedido_nombre": row["ultimo_pedido"],
                "ultimo_pedido_url": _order_url(base, row["ultimo_id"]),
            }
            for row in table
        ],
        "productos": [
            {
                "producto": name,
                "pedidos": len(stats["pedidos"]),
                "clientes": len(stats["clientes"]),
                "importe": _text(stats["importe"]),
            }
            for name, stats in sorted(
                products.items(), key=lambda item: (-len(item[1]["pedidos"]), item[0])
            )
        ],
    }


def suscripciones(
    db: Session,
    tenant: uuid.UUID,
    start: date,
    end: date,
    comercial: int | None = None,
    company: int | None = None,
) -> dict[str, Any]:
    """Altas y bajas de suscripciones del periodo y clientes que han comprado una instalación."""
    limit_statement_time(db)
    base = _odoo_base(db, tenant)
    available = bool(
        db.execute(
            text(
                "SELECT EXISTS (SELECT 1 FROM raw.sale_order"
                " WHERE tenant_id = :t AND is_subscription IS NOT NULL)"
            ),
            {"t": tenant},
        ).scalar()
    )
    params = {"a": start, "b": end, "c": comercial, "company": company}
    new = _subscriptions(
        db,
        tenant,
        "so.state = ANY(:confirmed) AND so.subscription_id IS NULL AND so.origin_order_id IS NULL",
        "so.start_date",
        {**params, "confirmed": list(CONFIRMED)},
        base,
    )
    churn = _subscriptions(
        db,
        tenant,
        "so.subscription_state = :churn",
        "so.end_date",
        {**params, "churn": CHURN},
        base,
    )
    grain, buckets = _buckets(start, end)
    series = []
    for first, last, label in buckets:
        added = [row for row in new if first.isoformat() <= row["fecha"] <= last.isoformat()]
        lost = [row for row in churn if first.isoformat() <= row["fecha"] <= last.isoformat()]
        series.append(
            {
                "desde": first.isoformat(),
                "hasta": last.isoformat(),
                "etiqueta": label,
                "altas": len(added),
                "bajas": len(lost),
                "altas_mensual": _text(sum((r["mensual"] or ZERO for r in added), ZERO)),
                "bajas_mensual": _text(sum((r["mensual"] or ZERO for r in lost), ZERO)),
            }
        )
    totals_new, totals_churn = _total(new), _total(churn)
    link = _renewal_link(db, tenant) if available else None
    notes = []
    if not available:
        notes.append(
            "Este Odoo no ha enviado datos de suscripciones (módulo no instalado o pendiente de"
            " sincronizar): no hay altas ni bajas que contar."
        )
    elif link is False:
        notes.append(
            "Odoo no envía de qué contrato sale cada renovación: las renovaciones pueden contarse"
            " como altas. Revisa la sincronización o la versión de Odoo."
        )
    return {
        "periodo": {"desde": start.isoformat(), "hasta": end.isoformat()},
        "suscripciones_disponibles": available,
        "renovaciones_separadas": link is not False,
        "detalle": grain,
        "altas": {"totales": totals_new, "filas": _serialize(new)},
        "bajas": {"totales": totals_churn, "filas": _serialize(churn)},
        "neto": {
            "numero": totals_new["numero"] - totals_churn["numero"],
            "mensual": _text(Decimal(totals_new["mensual"]) - Decimal(totals_churn["mensual"])),
        },
        "serie": series,
        "instalaciones": _installations(db, tenant, start, end, comercial, company, base),
        "notas": notes,
    }
