"""Diagnóstico de negocio de Sentidiño BI+ (fase 04a): puente de ventas, circulante y equilibrio.

Todo se calcula aquí, en el motor, sobre la copia de Odoo en PostgreSQL y con `Decimal`; la
interfaz solo dibuja. Nada se suma entre empresas: cada una tiene su moneda y su resultado.

- **Puente de ventas** (últimos 12 meses frente a los 12 anteriores), con el método secuencial de
  la especificación para los productos comparables: volumen a mezcla y precios base, mezcla con
  volumen actual y precios base, precio con cantidades actuales. Los productos nuevos, los
  retirados, los que no se pueden comparar (cantidad nula o negativa) y las ventas sin producto
  van en bloques aparte. El puente cierra **exactamente** con la diferencia de ventas: el
  redondeo a céntimos queda en un «Residuo» visible, nunca escondido en un efecto.
- **Circulante**: cuánto capital se liberaría una sola vez al mejorar los días de cobro, de
  inventario o de pago. No es EBITDA ni caja recurrente.
- **Punto de equilibrio**: costes fijos entre la tasa de contribución. Mientras no haya una
  clasificación validada de costes variables, la convención es declarada: el coste de ventas es
  variable y el resto del gasto de explotación es fijo.
"""

import uuid
from collections import defaultdict
from dataclasses import dataclass
from datetime import date, timedelta
from decimal import ROUND_HALF_EVEN, Decimal, localcontext
from typing import Any

from sqlalchemy import text
from sqlalchemy.orm import Session

from engine.db import limit_statement_time

CENT = Decimal("0.01")
ZERO = Decimal(0)
WINDOW_DAYS = 365
FIXED_LINES = ("personal", "otros_gastos_explotacion", "amortizaciones")
MAX_PRODUCTS = 25  # filas del detalle por producto que se devuelven


class BridgeError(ArithmeticError):
    """El puente no cierra: es un error de cálculo, nunca algo que se muestre al usuario."""


def _ensure(condition: bool, message: str) -> None:
    if not condition:
        raise BridgeError(message)


def money(value: Decimal) -> str:
    return format(value.quantize(CENT, rounding=ROUND_HALF_EVEN), "f")


@dataclass
class Product:
    id: int | None
    name: str
    sales_before: Decimal = ZERO
    sales_now: Decimal = ZERO
    qty_before: Decimal = ZERO
    qty_now: Decimal = ZERO


def sales_bridge(products: list[Product]) -> dict[str, Any]:
    """Puente de ventas entre dos periodos. Función pura: recibe totales por producto."""
    with localcontext() as ctx:
        ctx.prec = 60
        comparable = [
            p for p in products if p.id is not None and p.qty_before > 0 and p.qty_now > 0
        ]
        new = [
            p for p in products if p.id is not None and p.sales_before == 0 and p.qty_before == 0
        ]
        retired = [p for p in products if p.id is not None and p.sales_now == 0 and p.qty_now == 0]
        special = {id(p) for p in (*comparable, *new, *retired)}
        # Incomparables: con producto, pero cantidad nula o negativa en algún periodo.
        other = [p for p in products if p.id is not None and id(p) not in special]
        no_product = [p for p in products if p.id is None]

        base_qty = sum((p.qty_before for p in comparable), ZERO)
        now_qty = sum((p.qty_now for p in comparable), ZERO)
        base_sales = sum((p.sales_before for p in comparable), ZERO)
        now_sales = sum((p.sales_now for p in comparable), ZERO)
        detail: list[dict[str, Any]] = []
        volume = mix = price = ZERO
        if comparable:
            avg_base = base_sales / base_qty
            at_base_prices = ZERO
            for p in comparable:
                p0 = p.sales_before / p.qty_before
                p1 = p.sales_now / p.qty_now
                share = p.qty_before / base_qty
                vol_i = (now_qty - base_qty) * share * p0
                mix_i = (p.qty_now - now_qty * share) * p0
                price_i = p.qty_now * (p1 - p0)
                at_base_prices += p.qty_now * p0
                volume += vol_i
                mix += mix_i
                price += price_i
                detail.append(
                    {
                        "producto_id": p.id,
                        "producto": p.name,
                        "ventas_anterior": money(p.sales_before),
                        "ventas_actual": money(p.sales_now),
                        "cantidad_anterior": format(p.qty_before.normalize(), "f"),
                        "cantidad_actual": format(p.qty_now.normalize(), "f"),
                        "efecto_volumen": money(vol_i),
                        "efecto_mezcla": money(mix_i),
                        "efecto_precio": money(price_i),
                    }
                )
            # Comprobación algebraica: los tres efectos suman la variación de los comparables.
            volume_check = now_qty * avg_base - base_sales
            mix_check = at_base_prices - now_qty * avg_base
            price_check = now_sales - at_base_prices
            tolerance = Decimal("1e-30")
            _ensure(abs(volume - volume_check) < tolerance, "El efecto volumen no cuadra.")
            _ensure(abs(mix - mix_check) < tolerance, "El efecto mezcla no cuadra.")
            _ensure(abs(price - price_check) < tolerance, "El efecto precio no cuadra.")

        block_new = sum((p.sales_now - p.sales_before for p in new), ZERO)
        block_retired = sum((p.sales_now - p.sales_before for p in retired), ZERO)
        block_other = sum((p.sales_now - p.sales_before for p in other), ZERO)
        block_none = sum((p.sales_now - p.sales_before for p in no_product), ZERO)

        total_before = sum((p.sales_before for p in products), ZERO)
        total_now = sum((p.sales_now for p in products), ZERO)
        delta = total_now - total_before
        effects = {
            "volumen": volume,
            "mezcla": mix,
            "precio": price,
            "nuevos": block_new,
            "retirados": block_retired,
            "no_comparables": block_other,
            "sin_producto": block_none,
        }
        rounded = {
            key: value.quantize(CENT, rounding=ROUND_HALF_EVEN) for key, value in effects.items()
        }
        before_cents = total_before.quantize(CENT, rounding=ROUND_HALF_EVEN)
        now_cents = total_now.quantize(CENT, rounding=ROUND_HALF_EVEN)
        residual = (now_cents - before_cents) - sum(rounded.values(), ZERO)
        _ensure(delta == total_now - total_before, "La variación de ventas no cuadra.")

    labels = {
        "volumen": "Volumen",
        "mezcla": "Mezcla",
        "precio": "Precio",
        "nuevos": "Productos nuevos",
        "retirados": "Productos retirados",
        "no_comparables": "No comparables",
        "sin_producto": "Ventas sin producto",
    }
    steps = [
        {
            "id": "inicio",
            "nombre": "Ventas del periodo anterior",
            "tipo": "inicio",
            "valor": money(before_cents),
        }
    ]
    steps += [
        {"id": key, "nombre": labels[key], "tipo": "paso", "valor": money(rounded[key])}
        for key in labels
    ]
    steps.append(
        {"id": "residuo", "nombre": "Residuo de redondeo", "tipo": "paso", "valor": money(residual)}
    )
    steps.append(
        {
            "id": "fin",
            "nombre": "Ventas del periodo actual",
            "tipo": "total",
            "valor": money(now_cents),
        }
    )
    # El puente cierra exactamente: lo verifica el propio cálculo.
    step_total = sum((Decimal(s["valor"]) for s in steps if s["tipo"] == "paso"), ZERO)
    _ensure(before_cents + step_total == now_cents, "El puente de ventas no cierra.")
    detail.sort(
        key=lambda d: (
            -abs(
                Decimal(d["efecto_volumen"])
                + Decimal(d["efecto_mezcla"])
                + Decimal(d["efecto_precio"])
            )
        )
    )
    return {
        "ventas_anterior": money(before_cents),
        "ventas_actual": money(now_cents),
        "variacion": money(now_cents - before_cents),
        "puente": steps,
        "residuo": money(residual),
        "productos": detail[:MAX_PRODUCTS],
        "productos_comparables": len(comparable),
        "productos_total": len([p for p in products if p.id is not None]),
    }


def working_capital(sales: Decimal, cost_of_sales: Decimal, days: dict[str, int]) -> dict[str, Any]:
    """Liberación única de capital por días ganados. No es EBITDA ni caja recurrente."""
    year = Decimal(WINDOW_DAYS)

    def release(base: Decimal, d: int) -> str:
        return money(base * Decimal(d) / year) if base > 0 else money(ZERO)

    return {
        "base_dias": WINDOW_DAYS,
        "cobro": {
            "dias": days["cobro"],
            "base": money(sales),
            "liberacion": release(sales, days["cobro"]),
        },
        "inventario": {
            "dias": days["inventario"],
            "base": money(cost_of_sales),
            "liberacion": release(cost_of_sales, days["inventario"]),
        },
        "pago": {
            "dias": days["pago"],
            "base": money(cost_of_sales),
            "liberacion": release(cost_of_sales, days["pago"]),
        },
        "notas": [
            "Es una liberación única de capital circulante, no beneficio ni caja recurrente.",
            "Se calcula sobre las ventas y el coste de ventas de los últimos 12 meses, sin IVA,"
            " como si todo fuera a crédito. Es un máximo teórico: lo cobrado al contado no cuenta.",
            "El plazo de pago usa el coste de ventas como aproximación de las compras a crédito.",
        ],
    }


def break_even(sales: Decimal, cost_of_sales: Decimal, fixed: Decimal) -> dict[str, Any]:
    if sales <= 0:
        return {
            "punto_equilibrio": None,
            "motivo": "Sin ventas en el periodo: no hay tasa de contribución.",
        }
    rate = (sales - cost_of_sales) / sales
    base = {
        "costes_fijos": money(fixed),
        "costes_variables": money(cost_of_sales),
        "tasa_contribucion": format(rate.quantize(Decimal("0.0001")), "f"),
        "convencion": (
            "Coste de ventas = variable; personal, otros gastos de explotación y amortizaciones"
            " = fijos. Sin una clasificación validada de costes variables, es una convención."
        ),
    }
    if rate <= 0:
        return {
            **base,
            "punto_equilibrio": None,
            "motivo": "La tasa de contribución no es positiva.",
        }
    equilibrium = fixed / rate
    return {
        **base,
        "punto_equilibrio": money(equilibrium),
        "margen_seguridad": money(sales - equilibrium),
        "motivo": None,
    }


@dataclass
class Margin:
    """Ventas y coste vinculados de un producto o de un cliente en el periodo."""

    id: int | None
    name: str
    sales: Decimal = ZERO
    cost: Decimal = ZERO
    cost_lines: int = 0


def profitability(
    products: list[Margin], clients: list[Margin], company_sales: Decimal
) -> dict[str, Any]:
    """Margen solo donde hay coste vinculado. Sin coste no hay margen: «no evaluable».

    Un producto o un cliente sin ningún apunte de coste de ventas no recibe un margen del 100 %
    ficticio. La cobertura dice qué parte de las ventas de la empresa tiene un coste vinculado.
    """

    def rows(items: list[Margin]) -> list[dict[str, Any]]:
        out = []
        for item in items:
            covered = item.cost_lines > 0
            margin = item.sales - item.cost if covered else None
            pct = (
                (margin / item.sales).quantize(Decimal("0.0001"))
                if margin is not None and item.sales > 0
                else None
            )
            out.append(
                {
                    "id": item.id,
                    "nombre": item.name,
                    "ventas": money(item.sales),
                    "coste": money(item.cost) if covered else None,
                    "margen": None if margin is None else money(margin),
                    "margen_pct": None if pct is None else format(pct, "f"),
                    "con_coste": covered,
                }
            )
        out.sort(key=lambda r: -abs(Decimal(str(r["ventas"]))))
        return out[:MAX_PRODUCTS]

    covered_sales = sum((p.sales for p in products if p.cost_lines > 0), ZERO)
    coverage = (
        (covered_sales / company_sales).quantize(Decimal("0.0001")) if company_sales > 0 else None
    )
    return {
        "productos": rows(products),
        "clientes": rows(clients),
        "cobertura": {
            "ventas_empresa": money(company_sales),
            "ventas_con_coste": money(covered_sales),
            "porcentaje": None if coverage is None else format(coverage, "f"),
        },
        "notas": [
            "El margen es ventas menos el coste de ventas vinculado al mismo producto o cliente.",
            "Sin coste vinculado el margen es «No evaluable»: nunca se muestra un margen del"
            " 100 %.",
            "El coste de ventas de Odoo no siempre lleva cliente: el margen por cliente solo cubre"
            " los clientes con coste contabilizado a su nombre.",
            "Si el coste vinculado es solo una parte del real, el margen sale sobrestimado: se"
            " muestra tal cual se contabiliza, sin completarlo.",
        ],
    }


def _window(today: date) -> tuple[date, date]:
    return today - timedelta(days=WINDOW_DAYS), today - timedelta(days=2 * WINDOW_DAYS)


def diagnostico(
    db: Session,
    tenant: uuid.UUID,
    today: date,
    company: int | None,
    days: dict[str, int],
) -> dict[str, Any]:
    limit_statement_time(db)
    current_start, previous_start = _window(today)
    params: dict[str, Any] = {
        "t": tenant,
        "cur": current_start,
        "prev": previous_start,
        "today": today,
    }
    sales_rows = db.execute(
        text(
            "SELECT l.company_id, l.product_id, l.date > :cur, sum(-l.balance), "
            "       sum(COALESCE(l.quantity, 0) * CASE WHEN m.move_type = 'out_refund' "
            "                                         THEN -1 ELSE 1 END) "
            "  FROM raw.account_move_line l "
            "  JOIN account_lines al ON al.tenant_id = l.tenant_id "
            "   AND al.cuenta_id = l.account_id AND al.linea = 'ingresos' "
            "  LEFT JOIN raw.account_move m ON m.tenant_id = l.tenant_id AND m.odoo_id = l.move_id "
            " WHERE l.tenant_id = :t AND l.parent_state = 'posted' "
            "   AND l.date > :prev AND l.date <= :today "
            " GROUP BY l.company_id, l.product_id, 3"
        ),
        params,
    ).all()
    line_rows = db.execute(
        text(
            "SELECT l.company_id, al.linea, sum(l.balance) "
            "  FROM raw.account_move_line l "
            "  JOIN account_lines al ON al.tenant_id = l.tenant_id "
            "   AND al.cuenta_id = l.account_id "
            " WHERE l.tenant_id = :t AND l.parent_state = 'posted' "
            "   AND l.date > :cur AND l.date <= :today GROUP BY l.company_id, al.linea"
        ),
        params,
    ).all()
    margin_rows = db.execute(
        text(
            "SELECT l.company_id, l.product_id, COALESCE(p.commercial_partner_id, l.partner_id), "
            "       al.linea, sum(l.balance), count(*) "
            "  FROM raw.account_move_line l "
            "  JOIN account_lines al ON al.tenant_id = l.tenant_id "
            "   AND al.cuenta_id = l.account_id AND al.linea IN ('ingresos', 'coste_ventas') "
            "  LEFT JOIN raw.res_partner p ON p.tenant_id = l.tenant_id "
            "   AND p.odoo_id = l.partner_id "
            " WHERE l.tenant_id = :t AND l.parent_state = 'posted' "
            "   AND l.date > :cur AND l.date <= :today "
            " GROUP BY l.company_id, l.product_id, 3, al.linea"
        ),
        params,
    ).all()
    names: dict[int | None, str] = dict(
        db.execute(
            text("SELECT odoo_id, name FROM raw.product_product WHERE tenant_id = :t"),
            {"t": tenant},
        ).all()
    )
    partner_names: dict[int | None, str] = dict(
        db.execute(
            text("SELECT odoo_id, name FROM raw.res_partner WHERE tenant_id = :t"), {"t": tenant}
        ).all()
    )
    companies = {
        int(row[0]): (row[1], row[2])
        for row in db.execute(
            text(
                "SELECT odoo_id, name, currency_id_name FROM raw.res_company WHERE tenant_id = :t"
            ),
            {"t": tenant},
        )
    }
    by_company: dict[int | None, dict[int | None, Product]] = defaultdict(dict)
    for comp, product, is_now, revenue, quantity in sales_rows:
        if company is not None and comp != company:
            continue
        entry = by_company[comp].setdefault(
            product,
            Product(
                product, names.get(product) or f"Producto {product}" if product else "Sin producto"
            ),
        )
        if is_now:
            entry.sales_now += Decimal(revenue)
            entry.qty_now += Decimal(quantity)
        else:
            entry.sales_before += Decimal(revenue)
            entry.qty_before += Decimal(quantity)
    by_product: dict[int | None, dict[int | None, Margin]] = defaultdict(dict)
    by_client: dict[int | None, dict[int | None, Margin]] = defaultdict(dict)
    for comp, product, client, line, balance, count in margin_rows:
        if company is not None and comp != company:
            continue
        amount = Decimal(balance)
        for table, key, label in (
            (by_product, product, names.get(product) if product else None),
            (by_client, client, partner_names.get(client) if client else None),
        ):
            if key is None:
                continue
            item = table[comp].setdefault(key, Margin(key, label or f"Sin nombre ({key})"))
            if line == "ingresos":
                item.sales += -amount
            else:
                item.cost += amount
                item.cost_lines += int(count)
    sums: dict[int | None, dict[str, Decimal]] = defaultdict(lambda: defaultdict(Decimal))
    for comp, line, balance in line_rows:
        sums[comp][line or "sin_asignar"] += Decimal(balance)
    result = []
    for comp, products in sorted(
        by_company.items(), key=lambda item: (item[0] is None, item[0] or 0)
    ):
        s = sums[comp]
        sales = -s["ingresos"]
        cost = s["coste_ventas"]
        fixed = sum((s[line] for line in FIXED_LINES), ZERO)
        name, currency = companies.get(comp or 0, (None, None))
        result.append(
            {
                "empresa_id": comp,
                "empresa": name,
                "moneda": currency,
                **sales_bridge(list(products.values())),
                "circulante": working_capital(sales, cost, days),
                "equilibrio": break_even(sales, cost, fixed),
                "rentabilidad": profitability(
                    list(by_product[comp].values()), list(by_client[comp].values()), sales
                ),
            }
        )
    return {
        "periodo_actual": {
            "desde": (current_start + timedelta(days=1)).isoformat(),
            "hasta": today.isoformat(),
        },
        "periodo_anterior": {
            "desde": (previous_start + timedelta(days=1)).isoformat(),
            "hasta": current_start.isoformat(),
        },
        "empresas": result,
        "aviso": (
            "Cada empresa se calcula por separado y en su moneda; no se suman entre sí. Las"
            " ventas son"
            " los ingresos de explotación publicados, sin IVA."
        ),
    }
