"""Buscador de clientes (CLI-1): quién ha facturado, con lo justo para elegir uno.

Lee de la copia de PostgreSQL (`mart.fact_facturas`, las facturas de venta publicadas), nunca de
Odoo en vivo. El cliente es el contacto comercial de la factura, el mismo identificador que usan
las métricas con el filtro de cliente: lo que se elige aquí es lo que filtra después la ficha.

La búsqueda no distingue mayúsculas ni tildes, y cada palabra tiene que aparecer en el nombre. El
NIF se busca sin espacios, puntos ni guiones. Solo aparecen contactos con facturas de venta: un
contacto sin facturar no tiene informe que enseñar. No hay referencia interna del contacto porque
la sincronización no la copia.
"""

import re
import unicodedata
import uuid
from datetime import date, timedelta
from decimal import ROUND_HALF_EVEN, Decimal
from typing import Any

from sqlalchemy import text
from sqlalchemy.orm import Session

MAX_LIMIT = 50
MAX_WORDS = 5
MIN_VAT = 3
# Letras con tilde que la búsqueda trata como su letra base (en SQL y en Python por igual).
ACCENTED = "áàäâãéèëêíìïîóòöôõúùüûñç"
PLAIN = "aaaaaeeeeiiiiooooouuuunc"


def plain(value: str) -> str:
    """Minúsculas y sin tildes: lo que se compara."""
    folded = unicodedata.normalize("NFC", value).casefold()
    return folded.translate(str.maketrans(ACCENTED, PLAIN))


def like_escaped(value: str) -> str:
    """Texto literal para `LIKE ... ESCAPE '\\'`: `%`, `_` y la barra no son comodines."""
    return value.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")


def money(value: Decimal) -> str:
    """Importe a céntimos como texto: los importes nunca viajan como número."""
    return format(value.quantize(Decimal("0.01"), rounding=ROUND_HALF_EVEN), "f")


def tax_id(value: str) -> str:
    """NIF sin separadores y en mayúsculas: «b-70.555 461» -> «B70555461»."""
    return re.sub(r"[^A-Z0-9]", "", value.upper())


def search_clients(
    db: Session,
    tenant: uuid.UUID,
    query: str,
    limit: int,
    today: date,
    salesperson: int | None = None,
    only: int | None = None,
    company: int | None = None,
) -> dict[str, Any]:
    """Clientes con facturas de venta que encajan con la búsqueda; sin búsqueda, los de más
    facturación. `salesperson` limita a las facturas de un comercial (ámbito de su cartera) y
    `company`, a las de una empresa: con varias empresas, cada una tiene sus clientes y cifras."""
    limit = max(1, min(limit, MAX_LIMIT))
    words = [w for w in plain(query).split() if w][:MAX_WORDS]
    vat = tax_id(query)
    params: dict[str, Any] = {
        "t": tenant,
        "since": today - timedelta(days=365),
        "sales": salesperson,
        "company": company,
        "only": only,
        "limit": limit,
        "vat": f"%{vat}%",
        "first": f"{like_escaped(words[0])}%" if words else "",
    }
    name_sql = f"translate(lower(coalesce(p.name, '')), '{ACCENTED}', '{PLAIN}')"
    vat_sql = "regexp_replace(upper(coalesce(p.vat, '')), '[^A-Z0-9]', '', 'g')"
    clauses = []
    for index, word in enumerate(words):
        params[f"w{index}"] = f"%{like_escaped(word)}%"
        clauses.append(f"{name_sql} LIKE :w{index} ESCAPE '\\'")
    conditions = []
    if words:
        by_name = " AND ".join(clauses)
        by_vat = f" OR {vat_sql} LIKE :vat" if len(vat) >= MIN_VAT else ""
        conditions.append(f"(({by_name}){by_vat})")
    if only is not None:
        conditions.append("p.odoo_id = :only")
    match = f"WHERE {' AND '.join(conditions)}" if conditions else ""
    rows = db.execute(
        text(
            "WITH v AS ("  # noqa: S608
            "  SELECT f.contacto_id, count(*) AS facturas, max(f.fecha) AS ultima,"
            "         sum(CASE WHEN f.fecha > :since THEN f.base ELSE 0 END) AS facturacion,"
            "         sum(f.pendiente) AS pendiente"
            "    FROM mart.fact_facturas f"
            "   WHERE f.tenant_id = :t AND f.tipo = 'venta' AND f.contacto_id IS NOT NULL"
            "     AND (CAST(:sales AS bigint) IS NULL OR f.comercial_id = :sales)"
            "     AND (CAST(:company AS bigint) IS NULL OR f.empresa_id = :company)"
            "   GROUP BY f.contacto_id) "
            "SELECT p.odoo_id, p.name, p.vat, v.facturas, v.ultima, v.facturacion, v.pendiente,"
            "       count(*) OVER () AS total "
            "  FROM v JOIN raw.res_partner p ON p.tenant_id = :t AND p.odoo_id = v.contacto_id "
            f"{match} "
            f"ORDER BY ({name_sql} LIKE :first ESCAPE '\\') DESC, v.facturacion DESC, "
            "p.name, p.odoo_id "
            "LIMIT :limit"
        ),
        params,
    ).all()
    # Suscripciones de los clientes encontrados: contratos vivos hoy y lo facturado en 12 meses.
    from engine.reports.clientes_ranking import (
        active_subscriptions,
        subscription_billing,
        subscriptions_available,
    )

    ids = [int(r[0]) for r in rows]
    active = active_subscriptions(db, tenant, salesperson, company) if ids else {}
    billed = subscription_billing(db, tenant, params["since"], today, ids, salesperson, company)
    return {
        "consulta": query.strip(),
        "suscripciones_disponibles": subscriptions_available(db, tenant),
        "limite": limit,
        "total": int(rows[0][7]) if rows else 0,
        "clientes": [
            {
                "id": int(r[0]),
                "nombre": r[1] or f"Contacto {int(r[0])}",
                "nif": r[2] or None,
                "facturas": int(r[3]),
                "ultima_factura": r[4].isoformat() if r[4] else None,
                "facturacion_12m": money(r[5]),
                "pendiente": money(r[6]),
                "suscripciones": {
                    "activas": active.get(int(r[0]), (0, Decimal(0)))[0],
                    "mrr": money(active.get(int(r[0]), (0, Decimal(0)))[1]),
                    "facturacion_12m": money(billed.get(int(r[0]), Decimal(0))),
                },
            }
            for r in rows
        ],
        "nota": "Solo contactos con facturas de venta publicadas. Facturación de los últimos 12"
        " meses sin impuestos; pendiente de cobro a hoy.",
    }


def client_summary(
    db: Session,
    tenant: uuid.UUID,
    client: int,
    today: date,
    salesperson: int | None = None,
    company: int | None = None,
) -> dict[str, Any] | None:
    """Cabecera de un cliente (el mismo resumen que da la búsqueda), o None si no ha facturado o
    no está en el ámbito del usuario."""
    found = search_clients(db, tenant, "", 1, today, salesperson, only=client, company=company)
    rows: list[dict[str, Any]] = found["clientes"]
    return rows[0] if rows else None


MAX_PRODUCTS = 15
ZERO = Decimal(0)


def _pct(part: Decimal, whole: Decimal) -> str | None:
    """Porcentaje a dos decimales, o None si no hay con qué compararlo (nunca un 0 inventado)."""
    if whole <= 0:
        return None
    return money(part / whole * 100)


def client_detail(
    db: Session,
    tenant: uuid.UUID,
    client: int,
    start: date,
    end: date,
    company: int | None = None,
    salesperson: int | None = None,
) -> dict[str, Any]:
    """Productos, abonos, peso y posición, y margen de un cliente en un periodo.

    Todo sale de la copia de PostgreSQL. `salesperson` limita las facturas a las de un comercial
    (el ámbito de su cartera): el ranking se hace entre los clientes que ve, no entre todos.

    El margen **solo** cuenta los productos con coste de ventas vinculado a este cliente en el
    periodo. Sin ninguno es «no evaluable»: nunca se muestra un margen del 100 % por un coste que
    no está contabilizado con el producto. La cobertura dice qué parte de las ventas lo tiene.
    """
    params: dict[str, Any] = {
        "t": tenant,
        "client": client,
        "start": start,
        "end": end,
        "company": company,
        "sales": salesperson,
    }
    ranking_row = db.execute(
        text(
            "WITH base AS ("
            "  SELECT f.contacto_id, sum(f.base) AS base FROM mart.fact_facturas f"
            "   WHERE f.tenant_id = :t AND f.tipo = 'venta' AND f.contacto_id IS NOT NULL"
            "     AND f.fecha BETWEEN :start AND :end"
            "     AND (CAST(:company AS bigint) IS NULL OR f.empresa_id = :company)"
            "     AND (CAST(:sales AS bigint) IS NULL OR f.comercial_id = :sales)"
            "   GROUP BY f.contacto_id) "
            "SELECT (SELECT base FROM base WHERE contacto_id = :client),"
            "       (SELECT count(*) FROM base WHERE base > 0),"
            "       (SELECT count(*) + 1 FROM base WHERE base >"
            "          (SELECT base FROM base WHERE contacto_id = :client)),"
            "       (SELECT coalesce(sum(base), 0) FROM base)"
        ),
        params,
    ).one()
    mine = Decimal(ranking_row[0]) if ranking_row[0] is not None else None
    ranked = int(ranking_row[1])
    total = Decimal(ranking_row[3])
    in_ranking = mine is not None and mine > 0
    ranking = {
        "facturacion": money(mine or ZERO),
        "total_clientes": money(total),
        "peso_pct": _pct(mine, total) if mine is not None and mine > 0 else None,
        "posicion": int(ranking_row[2]) if in_ranking else None,
        "de": ranked,
    }

    refunds = db.execute(
        text(
            "SELECT count(*) FILTER (WHERE f.rectificativa),"
            "       coalesce(sum(f.base) FILTER (WHERE f.rectificativa), 0),"
            "       coalesce(sum(f.base) FILTER (WHERE NOT f.rectificativa), 0)"
            "  FROM mart.fact_facturas f"
            " WHERE f.tenant_id = :t AND f.tipo = 'venta' AND f.contacto_id = :client"
            "   AND f.fecha BETWEEN :start AND :end"
            "   AND (CAST(:company AS bigint) IS NULL OR f.empresa_id = :company)"
            "   AND (CAST(:sales AS bigint) IS NULL OR f.comercial_id = :sales)"
        ),
        params,
    ).one()
    gross = Decimal(refunds[2])
    credit = Decimal(refunds[1])
    credits = {
        "facturas": int(refunds[0]),
        "importe": money(credit),
        "facturado_bruto": money(gross),
        "pct_sobre_facturado": _pct(-credit, gross) if refunds[0] else None,
    }

    lines = db.execute(
        text(
            "SELECT l.product_id, al.linea, sum(l.balance),"
            "       sum(COALESCE(l.quantity, 0) * CASE WHEN m.move_type = 'out_refund'"
            "                                         THEN -1 ELSE 1 END), count(*)"
            "  FROM raw.account_move_line l"
            "  JOIN account_lines al ON al.tenant_id = l.tenant_id"
            "   AND al.cuenta_id = l.account_id AND al.linea IN ('ingresos', 'coste_ventas')"
            "  JOIN raw.account_move m ON m.tenant_id = l.tenant_id AND m.odoo_id = l.move_id"
            " WHERE l.tenant_id = :t AND l.parent_state = 'posted'"
            "   AND l.date BETWEEN :start AND :end"
            "   AND COALESCE(m.commercial_partner_id, m.partner_id) = :client"
            "   AND (CAST(:company AS bigint) IS NULL OR l.company_id = :company)"
            "   AND (CAST(:sales AS bigint) IS NULL OR m.invoice_user_id = :sales)"
            " GROUP BY l.product_id, al.linea"
        ),
        params,
    ).all()
    names: dict[int | None, str] = dict(
        db.execute(
            text("SELECT odoo_id, name FROM raw.product_product WHERE tenant_id = :t"),
            {"t": tenant},
        ).all()
    )
    sales: dict[int | None, Decimal] = {}
    quantity: dict[int | None, Decimal] = {}
    cost: dict[int | None, Decimal] = {}
    cost_lines: dict[int | None, int] = {}
    for product, line, balance, qty, count in lines:
        if line == "ingresos":
            sales[product] = sales.get(product, ZERO) - Decimal(balance)
            quantity[product] = quantity.get(product, ZERO) + Decimal(qty)
        else:
            cost[product] = cost.get(product, ZERO) + Decimal(balance)
            cost_lines[product] = cost_lines.get(product, 0) + int(count)
    all_sales = sum(sales.values(), ZERO)
    covered = [p for p in sales if cost_lines.get(p, 0) > 0]
    covered_sales = sum((sales[p] for p in covered), ZERO)
    covered_cost = sum((cost[p] for p in covered), ZERO)

    def row(product: int | None) -> dict[str, Any]:
        has_cost = cost_lines.get(product, 0) > 0
        margin = sales.get(product, ZERO) - cost.get(product, ZERO) if has_cost else None
        return {
            "producto_id": product,
            "producto": names.get(product)
            or (f"Producto {product}" if product else "Sin producto"),
            "ventas": money(sales.get(product, ZERO)),
            "cantidad": format(quantity.get(product, ZERO).normalize(), "f"),
            "peso_pct": _pct(sales.get(product, ZERO), all_sales),
            "coste": money(cost[product]) if has_cost else None,
            "margen": None if margin is None else money(margin),
            "margen_pct": None if margin is None else _pct(margin, sales[product]),
            "con_coste": has_cost,
        }

    ordered = sorted(sales, key=lambda p: (-abs(sales[p]), names.get(p) or "", p or 0))
    shown, rest = ordered[:MAX_PRODUCTS], ordered[MAX_PRODUCTS:]
    products = {
        "filas": [row(p) for p in shown],
        "otros": None
        if not rest
        else {
            "productos": len(rest),
            "ventas": money(sum((sales[p] for p in rest), ZERO)),
            "peso_pct": _pct(sum((sales[p] for p in rest), ZERO), all_sales),
        },
        "total_ventas": money(all_sales),
    }
    evaluable = bool(covered) and covered_sales > 0
    margin = {
        "evaluable": evaluable,
        "ventas": money(all_sales),
        "ventas_con_coste": money(covered_sales),
        "cobertura_pct": _pct(covered_sales, all_sales),
        "coste": money(covered_cost) if evaluable else None,
        "margen": money(covered_sales - covered_cost) if evaluable else None,
        "margen_pct": _pct(covered_sales - covered_cost, covered_sales) if evaluable else None,
        "motivo": None
        if evaluable
        else "Ningún producto vendido a este cliente tiene coste de ventas vinculado en el"
        " periodo: no se puede calcular el margen.",
    }
    return {
        "periodo": {"desde": start.isoformat(), "hasta": end.isoformat()},
        "ranking": ranking,
        "abonos": credits,
        "productos": products,
        "margen": margin,
        "notas": [
            "El peso y la posición comparan la facturación neta (con abonos) entre los clientes"
            " con facturas de venta en el periodo.",
            "Las ventas por producto salen de las líneas de ingresos publicadas.",
            "El margen solo cuenta los productos con coste de ventas vinculado a este cliente; si"
            " el coste vinculado es solo una parte del real, el margen sale sobrestimado.",
        ],
    }
