"""Puente de margen por coste unitario y árbol de causas de Sentidiño BI+ (fase 04d).

Explica la variación del margen bruto (ventas menos coste de ventas) de los últimos 12 meses frente
a los 12 anteriores. Todo se calcula aquí, con `Decimal`, sobre la copia de Odoo en PostgreSQL.

Para los productos **comparables** (con cantidad positiva y coste de ventas vinculado en los dos
periodos) el método es secuencial y exacto, con el margen unitario base m0 = p0 - c0:

- **volumen**: (Q1 - Q0) · cuota0 · m0, a mezcla y márgenes base;
- **mezcla**: (q1 - Q1 · cuota0) · m0;
- **precio**: q1 · (p1 - p0);
- **coste unitario**: -q1 · (c1 - c0).

Los cuatro suman exactamente la variación de margen de los comparables. El coste unitario es el
coste de ventas contabilizado entre las unidades vendidas. Lo que no se puede explicar así va en
bloques aparte, sin repartirlo: productos nuevos, retirados, **sin coste vinculado en algún
periodo** (donde un margen sería ficticio), no comparables y apuntes sin producto. El puente cierra
**exactamente** con la diferencia de margen; el redondeo queda en un «Residuo» visible.

El árbol de causas parte de la variación, la separa en esos efectos y, bajo cada uno, enseña los
productos que más pesan. Las explicaciones posibles son **hipótesis** con la evidencia que falta
para confirmarlas: la aplicación no afirma causas.
"""

import uuid
from collections import defaultdict
from dataclasses import dataclass
from datetime import date, timedelta
from decimal import ROUND_HALF_EVEN, Decimal, localcontext
from typing import Any

from sqlalchemy import text
from sqlalchemy.orm import Session

from engine.bi_plus.diagnostico import CENT, ZERO, BridgeError, _ensure, _window, money
from engine.db import limit_statement_time

TOP = 3  # productos que se enseñan bajo cada efecto del árbol
MAX_PRODUCTS = 25

HYPOTHESES: dict[str, tuple[list[str], list[str]]] = {
    "volumen": (
        ["Cambio de demanda, estacionalidad o rotura de existencias.", "Una acción comercial."],
        ["Pedidos y cartera del periodo.", "Existencias y servicio de cada producto."],
    ),
    "mezcla": (
        ["Se vende más de los productos de mayor o menor margen unitario."],
        ["Plan comercial y objetivos por producto."],
    ),
    "precio": (
        [
            "Cambios de tarifa o de descuentos.",
            "Abonos y devoluciones.",
            "Otra mezcla de clientes.",
        ],
        ["Tarifas y condiciones pactadas.", "Facturas de ejemplo de cada periodo."],
    ),
    "coste_unitario": (
        [
            "Cambio en el precio de compra o en los costes imputados.",
            "Cambio del método de valoración del inventario.",
            "Desfase en la contabilización del coste de ventas.",
        ],
        [
            "Facturas de proveedor y método de valoración.",
            "Asientos de coste de ventas del producto.",
        ],
    ),
    "sin_coste": (
        ["El coste de ventas no se contabiliza con el producto, o no hay valoración automática."],
        ["Configuración de la valoración en Odoo para esos productos."],
    ),
}


@dataclass
class Item:
    id: int | None
    name: str
    sales0: Decimal = ZERO
    sales1: Decimal = ZERO
    cost0: Decimal = ZERO
    cost1: Decimal = ZERO
    qty0: Decimal = ZERO
    qty1: Decimal = ZERO
    lines0: int = 0
    lines1: int = 0

    @property
    def delta(self) -> Decimal:
        return (self.sales1 - self.cost1) - (self.sales0 - self.cost0)

    @property
    def idle0(self) -> bool:
        return self.sales0 == 0 and self.cost0 == 0 and self.qty0 == 0 and self.lines0 == 0

    @property
    def idle1(self) -> bool:
        return self.sales1 == 0 and self.cost1 == 0 and self.qty1 == 0 and self.lines1 == 0


def margin_bridge(items: list[Item]) -> dict[str, Any]:
    """Puente de margen entre dos periodos. Función pura: recibe totales por producto."""
    with localcontext() as ctx:
        ctx.prec = 60
        known = [i for i in items if i.id is not None]
        new = [i for i in known if i.idle0 and not i.idle1]
        retired = [i for i in known if i.idle1 and not i.idle0]
        taken = {id(i) for i in (*new, *retired)}
        comparable = [
            i
            for i in known
            if id(i) not in taken and i.qty0 > 0 and i.qty1 > 0 and i.lines0 > 0 and i.lines1 > 0
        ]
        taken |= {id(i) for i in comparable}
        uncosted = [i for i in known if id(i) not in taken and i.qty0 > 0 and i.qty1 > 0]
        taken |= {id(i) for i in uncosted}
        other = [i for i in known if id(i) not in taken and not (i.idle0 and i.idle1)]
        no_product = [i for i in items if i.id is None]

        base_qty = sum((i.qty0 for i in comparable), ZERO)
        now_qty = sum((i.qty1 for i in comparable), ZERO)
        volume = mix = price = cost = ZERO
        detail: list[dict[str, Any]] = []
        per_effect: dict[str, list[tuple[Item, Decimal]]] = {
            "volumen": [], "mezcla": [], "precio": [], "coste_unitario": []
        }  # fmt: skip
        for i in comparable:
            p0, p1 = i.sales0 / i.qty0, i.sales1 / i.qty1
            c0, c1 = i.cost0 / i.qty0, i.cost1 / i.qty1
            share = i.qty0 / base_qty
            vol_i = (now_qty - base_qty) * share * (p0 - c0)
            mix_i = (i.qty1 - now_qty * share) * (p0 - c0)
            price_i = i.qty1 * (p1 - p0)
            cost_i = -i.qty1 * (c1 - c0)
            volume += vol_i
            mix += mix_i
            price += price_i
            cost += cost_i
            # Los cuatro efectos de cada producto suman su variación de margen.
            _ensure(
                abs(vol_i + mix_i + price_i + cost_i - i.delta) < Decimal("1e-25"),
                "Los efectos de un producto no suman su variación de margen.",
            )
            for key, value in (
                ("volumen", vol_i),
                ("mezcla", mix_i),
                ("precio", price_i),
                ("coste_unitario", cost_i),
            ):
                per_effect[key].append((i, value))
            detail.append(
                {
                    "producto_id": i.id,
                    "producto": i.name,
                    "margen_anterior": money(i.sales0 - i.cost0),
                    "margen_actual": money(i.sales1 - i.cost1),
                    "precio_unitario_anterior": money(p0),
                    "precio_unitario_actual": money(p1),
                    "coste_unitario_anterior": money(c0),
                    "coste_unitario_actual": money(c1),
                    "efecto_volumen": money(vol_i),
                    "efecto_mezcla": money(mix_i),
                    "efecto_precio": money(price_i),
                    "efecto_coste_unitario": money(cost_i),
                }
            )
        comparable_delta = sum((i.delta for i in comparable), ZERO)
        _ensure(
            abs(volume + mix + price + cost - comparable_delta) < Decimal("1e-25"),
            "Los efectos de los productos comparables no suman su variación de margen.",
        )

        def block(group: list[Item]) -> Decimal:
            return sum((i.delta for i in group), ZERO)

        effects = {
            "volumen": volume,
            "mezcla": mix,
            "precio": price,
            "coste_unitario": cost,
            "nuevos": block(new),
            "retirados": block(retired),
            "sin_coste": block(uncosted),
            "no_comparables": block(other),
            "sin_producto": block(no_product),
        }
        rounded = {k: v.quantize(CENT, rounding=ROUND_HALF_EVEN) for k, v in effects.items()}
        total0 = sum((i.sales0 - i.cost0 for i in items), ZERO)
        total1 = sum((i.sales1 - i.cost1 for i in items), ZERO)
        before = total0.quantize(CENT, rounding=ROUND_HALF_EVEN)
        now = total1.quantize(CENT, rounding=ROUND_HALF_EVEN)
        residual = (now - before) - sum(rounded.values(), ZERO)
        sales_now = sum((i.sales1 for i in items), ZERO)
        covered_sales = sum((i.sales1 for i in items if i.lines1 > 0), ZERO)

    labels = {
        "volumen": "Volumen",
        "mezcla": "Mezcla",
        "precio": "Precio",
        "coste_unitario": "Coste unitario",
        "nuevos": "Productos nuevos",
        "retirados": "Productos retirados",
        "sin_coste": "Sin coste vinculado",
        "no_comparables": "No comparables",
        "sin_producto": "Apuntes sin producto",
    }
    steps: list[dict[str, str]] = [
        {"id": "inicio", "nombre": "Margen del periodo anterior", "tipo": "inicio",
         "valor": money(before)}
    ]  # fmt: skip
    steps += [
        {"id": k, "nombre": labels[k], "tipo": "paso", "valor": money(rounded[k])} for k in labels
    ]
    steps.append(
        {"id": "residuo", "nombre": "Residuo de redondeo", "tipo": "paso", "valor": money(residual)}
    )
    steps.append(
        {"id": "fin", "nombre": "Margen del periodo actual", "tipo": "total", "valor": money(now)}
    )
    step_total = sum((Decimal(s["valor"]) for s in steps if s["tipo"] == "paso"), ZERO)
    _ensure(before + step_total == now, "El puente de margen no cierra.")

    def node(key: str) -> dict[str, Any]:
        hypotheses, missing = HYPOTHESES.get(key, ([], []))
        top = sorted(per_effect.get(key, []), key=lambda pair: -abs(pair[1]))[:TOP]
        return {
            "id": key,
            "nombre": labels[key],
            "valor": money(rounded[key]),
            "productos": [
                {"producto_id": i.id, "producto": i.name, "valor": money(v)} for i, v in top
            ],
            "hipotesis": hypotheses,
            "falta_evidencia": missing,
        }

    tree = {
        "id": "variacion",
        "nombre": "Variación del margen",
        "valor": money(now - before),
        "hijos": [node(k) for k in labels if rounded[k] != 0 or k in per_effect],
    }
    detail.sort(
        key=lambda d: (
            -abs(
                Decimal(d["efecto_volumen"])
                + Decimal(d["efecto_mezcla"])
                + Decimal(d["efecto_precio"])
                + Decimal(d["efecto_coste_unitario"])
            )
        )
    )
    coverage = (covered_sales / sales_now).quantize(Decimal("0.0001")) if sales_now > 0 else None
    return {
        "margen_anterior": money(before),
        "margen_actual": money(now),
        "variacion": money(now - before),
        "puente": steps,
        "residuo": money(residual),
        "arbol": tree,
        "productos": detail[:MAX_PRODUCTS],
        "productos_comparables": len(comparable),
        "productos_total": len(known),
        "cobertura": {
            "ventas_actual": money(sales_now),
            "ventas_con_coste": money(covered_sales),
            "porcentaje": None if coverage is None else format(coverage, "f"),
        },
        "notas": [
            "El margen es ventas menos el coste de ventas contabilizado. El coste unitario es ese"
            " coste entre las unidades vendidas.",
            "Los efectos de volumen, mezcla, precio y coste unitario solo se calculan con"
            " productos que tienen coste vinculado en los dos periodos; el resto va en su propio"
            " bloque, sin repartirlo.",
            "Si el coste vinculado es solo una parte del real, el margen sale sobrestimado: se"
            " muestra tal cual se contabiliza.",
            "Las explicaciones del árbol son hipótesis con la evidencia que falta; no son causas"
            " confirmadas.",
        ],
    }


def puente_margen(
    db: Session, tenant: uuid.UUID, today: date, company: int | None
) -> dict[str, Any]:
    """Puente de margen y árbol de causas por empresa (nunca se suma entre empresas)."""
    limit_statement_time(db)
    current_start, previous_start = _window(today)
    params: dict[str, Any] = {"t": tenant, "cur": current_start, "prev": previous_start,
                              "today": today}  # fmt: skip
    rows = db.execute(
        text(
            "SELECT l.company_id, l.product_id, l.date > :cur, al.linea, sum(l.balance), "
            "       sum(COALESCE(l.quantity, 0) * CASE WHEN m.move_type = 'out_refund' "
            "                                         THEN -1 ELSE 1 END), count(*) "
            "  FROM raw.account_move_line l "
            "  JOIN account_lines al ON al.tenant_id = l.tenant_id "
            "   AND al.cuenta_id = l.account_id AND al.linea IN ('ingresos', 'coste_ventas') "
            "  LEFT JOIN raw.account_move m ON m.tenant_id = l.tenant_id AND m.odoo_id = l.move_id "
            " WHERE l.tenant_id = :t AND l.parent_state = 'posted' "
            "   AND l.date > :prev AND l.date <= :today "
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
    companies = {
        int(r[0]): (r[1], r[2])
        for r in db.execute(
            text(
                "SELECT odoo_id, name, currency_id_name FROM raw.res_company WHERE tenant_id = :t"
            ),
            {"t": tenant},
        )
    }
    by_company: dict[int | None, dict[int | None, Item]] = defaultdict(dict)
    for comp, product, is_now, line, balance, quantity, count in rows:
        if company is not None and comp != company:
            continue
        item = by_company[comp].setdefault(
            product,
            Item(
                product, names.get(product) or f"Producto {product}" if product else "Sin producto"
            ),
        )
        amount = Decimal(balance)
        if line == "ingresos":
            if is_now:
                item.sales1 += -amount
                item.qty1 += Decimal(quantity)
            else:
                item.sales0 += -amount
                item.qty0 += Decimal(quantity)
        elif is_now:
            item.cost1 += amount
            item.lines1 += int(count)
        else:
            item.cost0 += amount
            item.lines0 += int(count)
    result = []
    for comp, items in sorted(by_company.items(), key=lambda kv: (kv[0] is None, kv[0] or 0)):
        name, currency = companies.get(comp or 0, (None, None))
        result.append(
            {
                "empresa_id": comp,
                "empresa": name,
                "moneda": currency,
                **margin_bridge(list(items.values())),
            }
        )
    return {
        "periodo_actual": {
            "desde": (current_start + timedelta(days=1)).isoformat(),
            "hasta": today.isoformat(),
        },
        "empresas": result,
    }


__all__ = ["BridgeError", "margin_bridge", "puente_margen"]
