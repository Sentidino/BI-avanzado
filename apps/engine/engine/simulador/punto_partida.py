"""Punto de partida del simulador (SIM-3): un plan rellenado con los datos reales de la empresa.

Lee del libro **publicado** de PostgreSQL (nunca de Odoo en vivo) los últimos 12 meses hasta una
fecha de corte y los convierte en un plan listo para simular:

- **Ventas** por familia de producto, como «lo del año pasado» (una serie de 12 meses), con el
  coste de ventas de cada familia como porcentaje y su proveedor principal.
- **Personal**: Odoo no guarda las nóminas por persona: se parte del coste total del año como
  un único puesto («Plantilla actual») y se avisa de que hay que repartirlo.
- **Gastos fijos**: los 15 mayores por cuenta, mes a mes, y el resto agrupado.
- **Caja inicial, clientes y proveedores** al corte, con los días de cobro y de pago que los
  explican en el modelo (saldo = ventas del mes por días / 30).
- **Tipo de impuesto** observado, si el año dio beneficio.

Cada cifra lleva su origen (`odoo` o `sugerido`). No se inventa nada: lo que Odoo no tiene se dice
en `avisos`. Las líneas de informe que el modelo del simulador no recoge (otros ingresos,
financieros y otros resultados) se enseñan en `fuera_del_plan` para que el usuario sepa que no
entran. Nada de esto escribe en la base de datos ni en Odoo.

El resultado incluye el **cuadre** frente al informe de Pérdidas y Ganancias: lo que el plan
reproduce de cada bloque y lo que difiere. Solo el porcentaje de coste (4 decimales) puede dejar una
diferencia de redondeo, y se enseña.
"""

import re
import uuid
from datetime import date, timedelta
from decimal import ROUND_HALF_EVEN, Decimal
from typing import Any

from sqlalchemy import text
from sqlalchemy.orm import Session

from engine.bi_plus.errors import AuditError, NotFound
from engine.bi_plus.escenarios_modelo import add_months, money
from engine.simulador.modelo import ZERO, Plan, simular

MAX_FAMILIES = 12
MAX_EXPENSES = 15
TOLERANCE = Decimal("0.005")
OTHER_FAMILIES = "Otras familias"
NO_FAMILY = "Sin familia"
SIGN = {"ingresos": -1, "coste_ventas": 1, "personal": 1, "otros_gastos_explotacion": 1}
OUT_OF_PLAN = {
    "otros_ingresos": -1,
    "amortizaciones": 1,
    "financieros": -1,
    "otros_resultados": -1,
    "impuestos": 1,
}
LINES = [*SIGN, *OUT_OF_PLAN]
FOUR = Decimal("0.0001")


def _month_end(day: date) -> bool:
    return (day + timedelta(days=1)).day == 1


def _ident(prefix: str, name: str, used: set[str]) -> str:
    base = re.sub(r"[^a-z0-9]+", "_", name.lower().encode("ascii", "ignore").decode()).strip("_")
    base = f"{prefix}_{base}"[:36] or prefix
    candidate, n = base, 2
    while candidate in used:
        candidate, n = f"{base}_{n}", n + 1
    used.add(candidate)
    return candidate


def _series(
    values: dict[str, Decimal], months: list[str], first: str, horizon: int
) -> list[Decimal]:
    """Los 12 meses reales, alineados por mes del calendario («como el año pasado»).

    El mes `i` del plan toma lo que pasó en ese mismo mes del calendario. Si el plan dura más de 12
    meses, se repite.
    """
    by_calendar_month = {m[5:7]: m for m in months}
    return [values.get(by_calendar_month[add_months(first, i)[5:7]], ZERO) for i in range(horizon)]


def _pct(part: Decimal, whole: Decimal) -> Decimal:
    if whole <= 0:
        return ZERO
    return (part * 100 / whole).quantize(FOUR, ROUND_HALF_EVEN)


def punto_de_partida(
    db: Session,
    tenant: uuid.UUID,
    company: int,
    cut: date | None,
    horizon: int,
    today: date,
    start_month: tuple[int, int] | None = None,
) -> dict[str, Any]:
    """Construye el plan de partida de una empresa a una fecha de corte (fin de mes).

    `start_month` es (año, mes) del primer mes del plan; por defecto, el mes siguiente al corte. Las
    series se alinean por mes del calendario, así que un plan que empieza en enero toma lo que se
    vendió el enero anterior."""
    if cut is None:
        cut = today.replace(day=1) - timedelta(days=1)
    if not _month_end(cut):
        raise AuditError("La fecha de corte tiene que ser el último día de un mes.")
    if cut > today:
        raise AuditError("La fecha de corte no puede ser futura.")
    company_row = db.execute(
        text(
            "SELECT name, currency_id_name FROM raw.res_company "
            "WHERE tenant_id = :t AND odoo_id = :c"
        ),
        {"t": tenant, "c": company},
    ).first()
    if company_row is None:
        raise NotFound("Esa empresa no existe.")
    cut_month = f"{cut.year:04d}-{cut.month:02d}"
    months = [add_months(cut_month, -i) for i in range(11, -1, -1)]
    start = date(int(months[0][:4]), int(months[0][5:]), 1)
    first = (
        f"{start_month[0]:04d}-{start_month[1]:02d}" if start_month else add_months(cut_month, 1)
    )
    params = {"t": tenant, "c": company, "cut": cut, "start": start}

    monthly = _monthly_by_line(db, params)
    balances = _balances(db, params)
    if not balances:
        raise AuditError("No hay apuntes publicados hasta esa fecha: no hay punto de partida.")
    warnings: list[str] = []
    unassigned = balances.get(None, ZERO)
    reliable = True
    ledger_total = sum(balances.values(), ZERO)
    if abs(ledger_total) >= TOLERANCE:
        reliable = False
        warnings.append(
            f"El libro publicado no está balanceado a {cut.isoformat()}: el debe y el haber "
            f"difieren {money(ledger_total)}. Corrígelo en Odoo antes de fiarte de estas cifras."
        )
    if abs(unassigned) >= TOLERANCE:
        reliable = False
        warnings.append(
            f"Hay cuentas con saldo sin línea de informe por {money(unassigned)}: asígnalas en el "
            "Plan de cuentas para que el punto de partida sea completo."
        )

    real = {line: sum(monthly.get(line, {}).values(), ZERO) for line in LINES}
    sales_total = real["ingresos"]
    if sales_total <= 0:
        raise AuditError(
            "En los últimos 12 meses no hay ventas registradas: no se puede partir de los datos "
            "reales. Crea el plan desde cero."
        )

    lines, origins = _sales_lines(db, params, months, first, horizon, monthly, real, warnings)
    positions, personal_origin = _personal(real["personal"], horizon, warnings)
    expenses = _expenses(db, params, months, first, horizon, monthly, real, warnings)
    cash = balances.get("tesoreria", ZERO)
    customers = balances.get("clientes", ZERO)
    suppliers = -balances.get("proveedores", ZERO)
    cost_total = real["coste_ventas"]
    days_collect = _days(customers, sales_total, "clientes", warnings)
    days_pay = _days(suppliers, cost_total, "proveedores", warnings)
    tax_pct, tax_note = _tax_rate(real)
    if tax_note:
        warnings.append(tax_note)

    plan = {
        "anio": int(first[:4]),
        "mes_inicio": int(first[5:]),
        "horizonte": horizon,
        "ventas": lines,
        "puestos": positions,
        "gastos_fijos": expenses,
        "dias_cobro": str(days_collect),
        "dias_pago": str(days_pay),
        "caja_inicial": money(cash),
        "clientes_inicial": money(max(customers, ZERO)),
        "proveedores_inicial": money(max(suppliers, ZERO)),
        "tipo_impuesto_pct": str(tax_pct),
        "capex": [],
        "prestamos": [],
    }
    validated = Plan.model_validate(plan)
    origin = {
        "ventas": "odoo",
        "coste_ventas": "odoo",
        "personal": personal_origin,
        "gastos_fijos": "odoo",
        "caja_inicial": "odoo",
        "clientes_inicial": "odoo",
        "proveedores_inicial": "odoo",
        "dias_cobro": "sugerido",
        "dias_pago": "sugerido",
        "tipo_impuesto_pct": "sugerido",
        **origins,
    }
    return {
        "empresa": {"id": company, "nombre": company_row[0]},
        "moneda": company_row[1],
        "corte": cut.isoformat(),
        "meses": months,
        "plan": validated.model_dump(mode="json", exclude_none=True),
        "origen": origin,
        "historico": {
            line: [money(monthly.get(line, {}).get(m, ZERO)) for m in months] for line in LINES
        },
        "proveedores_principales": _top_suppliers(db, params),
        "fuera_del_plan": {k: money(real[k]) for k in OUT_OF_PLAN if abs(real[k]) >= TOLERANCE},
        "cuadre": _reconcile(validated, real, months, horizon),
        "fiable": reliable,
        "avisos": warnings,
    }


# ---------------------------------------------------------------------------------- consultas


def _monthly_by_line(db: Session, params: dict[str, Any]) -> dict[str, dict[str, Decimal]]:
    rows = db.execute(
        text(
            "SELECT al.linea, to_char(l.date, 'YYYY-MM'), sum(l.balance) "
            "  FROM raw.account_move_line l "
            "  JOIN account_lines al ON al.tenant_id = l.tenant_id AND al.cuenta_id = l.account_id "
            " WHERE l.tenant_id = :t AND l.company_id = :c AND l.parent_state = 'posted' "
            "   AND l.date >= :start AND l.date <= :cut AND al.linea = ANY(:lines) "
            " GROUP BY 1, 2"
        ),
        {**params, "lines": LINES},
    ).all()
    sign = {**SIGN, **OUT_OF_PLAN}
    result: dict[str, dict[str, Decimal]] = {}
    for line, month, total in rows:
        result.setdefault(line, {})[month] = Decimal(total) * sign[line]
    return result


def real_by_month(
    db: Session, tenant: uuid.UUID, company: int, start: date, cut: date
) -> dict[str, dict[str, Decimal]]:
    """Lo real de cada línea del informe, mes a mes, entre `start` y `cut` (ambos incluidos), con
    el signo de la línea. Es la misma lectura del libro publicado con la que se construye el punto
    de partida, así que las desviaciones de un presupuesto cuadran con él y con el informe."""
    return _monthly_by_line(db, {"t": tenant, "c": company, "start": start, "cut": cut})


def _balances(db: Session, params: dict[str, Any]) -> dict[str | None, Decimal]:
    rows = db.execute(
        text(
            "SELECT al.linea, sum(l.balance) "
            "  FROM raw.account_move_line l "
            "  LEFT JOIN account_lines al "
            "    ON al.tenant_id = l.tenant_id AND al.cuenta_id = l.account_id "
            " WHERE l.tenant_id = :t AND l.company_id = :c AND l.parent_state = 'posted' "
            "   AND l.date <= :cut GROUP BY al.linea"
        ),
        {k: params[k] for k in ("t", "c", "cut")},
    ).all()
    return {line: Decimal(total) for line, total in rows}


def _by_family(db: Session, params: dict[str, Any], line: str) -> dict[str, dict[str, Decimal]]:
    """Saldo de una línea de informe por familia y mes, con el signo de la línea."""
    rows = db.execute(
        text(
            "SELECT COALESCE(cat.name, :nofam), to_char(l.date, 'YYYY-MM'), sum(l.balance) "
            "  FROM raw.account_move_line l "
            "  JOIN account_lines al ON al.tenant_id = l.tenant_id AND al.cuenta_id = l.account_id "
            "  LEFT JOIN raw.product_product p "
            "    ON p.tenant_id = l.tenant_id AND p.odoo_id = l.product_id "
            "  LEFT JOIN raw.product_category cat "
            "    ON cat.tenant_id = p.tenant_id AND cat.odoo_id = p.categ_id "
            " WHERE l.tenant_id = :t AND l.company_id = :c AND l.parent_state = 'posted' "
            "   AND l.date >= :start AND l.date <= :cut AND al.linea = :line "
            " GROUP BY 1, 2"
        ),
        {**params, "line": line, "nofam": NO_FAMILY},
    ).all()
    result: dict[str, dict[str, Decimal]] = {}
    for family, month, total in rows:
        result.setdefault(family, {})[month] = Decimal(total) * SIGN[line]
    return result


def _top_suppliers(db: Session, params: dict[str, Any]) -> list[dict[str, str]]:
    rows = db.execute(
        text(
            "SELECT COALESCE(pa.name, 'Sin nombre'), sum(COALESCE(l.price_subtotal, 0)) "
            "  FROM raw.purchase_order_line l "
            "  JOIN raw.purchase_order o ON o.tenant_id = l.tenant_id AND o.odoo_id = l.order_id "
            "  LEFT JOIN raw.res_partner pa "
            "    ON pa.tenant_id = o.tenant_id AND pa.odoo_id = o.partner_id "
            " WHERE l.tenant_id = :t AND COALESCE(l.company_id, o.company_id) = :c "
            "   AND o.state IN ('purchase', 'done') "
            "   AND (o.date_order AT TIME ZONE 'UTC')::date >= :start "
            "   AND (o.date_order AT TIME ZONE 'UTC')::date <= :cut "
            "   AND COALESCE(l.display_type, '') = '' "
            " GROUP BY 1 ORDER BY 2 DESC, 1 LIMIT 5"
        ),
        params,
    ).all()
    return [{"nombre": name, "compras": money(Decimal(total))} for name, total in rows]


def _family_suppliers(db: Session, params: dict[str, Any]) -> dict[str, str]:
    """Proveedor con más compras de los productos de cada familia (solo si hay compras)."""
    rows = db.execute(
        text(
            "SELECT COALESCE(cat.name, :nofam), COALESCE(pa.name, 'Sin nombre'), "
            "       sum(COALESCE(l.price_subtotal, 0)) "
            "  FROM raw.purchase_order_line l "
            "  JOIN raw.purchase_order o ON o.tenant_id = l.tenant_id AND o.odoo_id = l.order_id "
            "  LEFT JOIN raw.res_partner pa "
            "    ON pa.tenant_id = o.tenant_id AND pa.odoo_id = o.partner_id "
            "  LEFT JOIN raw.product_product p "
            "    ON p.tenant_id = l.tenant_id AND p.odoo_id = l.product_id "
            "  LEFT JOIN raw.product_category cat "
            "    ON cat.tenant_id = p.tenant_id AND cat.odoo_id = p.categ_id "
            " WHERE l.tenant_id = :t AND COALESCE(l.company_id, o.company_id) = :c "
            "   AND o.state IN ('purchase', 'done') "
            "   AND (o.date_order AT TIME ZONE 'UTC')::date >= :start "
            "   AND (o.date_order AT TIME ZONE 'UTC')::date <= :cut "
            "   AND COALESCE(l.display_type, '') = '' "
            " GROUP BY 1, 2 ORDER BY 1, 3 DESC, 2"
        ),
        {**params, "nofam": NO_FAMILY},
    ).all()
    best: dict[str, str] = {}
    for family, name, _ in rows:
        best.setdefault(family, name[:60])
    return best


# ---------------------------------------------------------------------------------- bloques


def _sales_lines(
    db: Session,
    params: dict[str, Any],
    months: list[str],
    first: str,
    horizon: int,
    monthly: dict[str, dict[str, Decimal]],
    real: dict[str, Decimal],
    warnings: list[str],
) -> tuple[list[dict[str, Any]], dict[str, str]]:
    sales = _by_family(db, params, "ingresos")
    costs = _by_family(db, params, "coste_ventas")
    suppliers = _family_suppliers(db, params)
    total = {f: sum(v.values(), ZERO) for f, v in sales.items()}
    ranked = sorted((f for f in total if total[f] > 0), key=lambda f: (-total[f], f))
    keep, merged = ranked[:MAX_FAMILIES], ranked[MAX_FAMILIES:]
    # Familias sin ventas netas positivas y las que sobran se agrupan: nada se pierde ni se inventa.
    fold = [f for f in sales if f not in keep]
    groups: dict[str, list[str]] = {f: [f] for f in keep}
    if fold:
        groups[OTHER_FAMILIES] = fold
        if merged:
            warnings.append(
                f"Hay más de {MAX_FAMILIES} familias de producto: las {len(merged)} menores se "
                f"agrupan en «{OTHER_FAMILIES}»."
            )
    # Las agrupaciones con ventas netas no positivas no son líneas del plan; su coste (y el de las
    # familias que solo tienen coste) se reparte entre las líneas según su peso en ventas.
    attributed = {f: sum(v.values(), ZERO) for f, v in costs.items()}
    group_sales = {g: sum((total.get(f, ZERO) for f in fs), ZERO) for g, fs in groups.items()}
    live = {g: fs for g, fs in groups.items() if group_sales[g] > 0}
    covered = {f for fs in live.values() for f in fs}
    stray = sum((v for f, v in attributed.items() if f not in covered), ZERO)
    positive = sum((group_sales[g] for g in live), ZERO)
    for group in groups.keys() - live.keys():
        warnings.append(
            f"Las ventas netas de «{group}» son {money(group_sales[group])} en 12 meses; se dejan "
            "fuera de las líneas del plan."
        )
    lines: list[dict[str, Any]] = []
    origins: dict[str, str] = {}
    used: set[str] = set()
    for group, families in live.items():
        combined: dict[str, Decimal] = {}
        for family in families:
            for month, value in sales.get(family, {}).items():
                combined[month] = combined.get(month, ZERO) + value
        g_total = group_sales[group]
        g_cost = sum((attributed.get(f, ZERO) for f in families), ZERO)
        g_cost += stray * g_total / positive
        ident = _ident("v", group, used)
        line: dict[str, Any] = {
            "id": ident,
            "nombre": group[:80],
            "metodo": "serie",
            "serie": [money(v) for v in _series(combined, months, first, horizon)],
            "crecimiento_mensual_pct": "0",
            "coste_pct": str(_pct(g_cost, g_total)),
        }
        supplier = next((suppliers[f] for f in families if f in suppliers), None)
        if supplier:
            line["proveedor"] = supplier
        lines.append(line)
        origins[f"ventas.{ident}"] = "odoo"
        if supplier:
            origins[f"ventas.{ident}.proveedor"] = "odoo"
    if not costs and real["coste_ventas"] != 0:
        warnings.append(
            "El coste de ventas no está asociado a productos en Odoo: se reparte entre las "
            "familias según sus ventas."
        )
    elif stray != 0:
        warnings.append(
            f"{money(stray)} de coste de ventas no tiene familia de producto: se reparte entre las "
            "líneas según su peso en ventas."
        )
    if len(lines) > 30:  # pragma: no cover - MAX_FAMILIES lo impide
        raise AuditError("Demasiadas líneas de venta.")
    return lines, origins


def _personal(
    total: Decimal, horizon: int, warnings: list[str]
) -> tuple[list[dict[str, Any]], str]:
    if total <= 0:
        warnings.append(
            "No hay gasto de personal registrado en los últimos 12 meses: añade los puestos a mano."
        )
        return [], "sugerido"
    warnings.append(
        "Odoo no guarda las nóminas por persona: el personal parte del coste total del último año "
        "como un solo puesto («Plantilla actual», 12 pagas, coste de empresa ya incluido). "
        "Repártelo por puestos para poder simular contrataciones y bajas."
    )
    return (
        [
            {
                "id": "plantilla_actual",
                "nombre": "Plantilla actual",
                "personas": 1,
                "sueldo_bruto_anual": money(total),
                "pagas": 12,
                "coste_empresa_pct": "0",
                "desde_mes": 1,
            }
        ],
        "odoo",
    )


def _expenses(
    db: Session,
    params: dict[str, Any],
    months: list[str],
    first: str,
    horizon: int,
    monthly: dict[str, dict[str, Decimal]],
    real: dict[str, Decimal],
    warnings: list[str],
) -> list[dict[str, Any]]:
    rows = db.execute(
        text(
            "SELECT COALESCE(NULLIF(a.name, ''), a.code, 'Cuenta ' || l.account_id::text), "
            "       to_char(l.date, 'YYYY-MM'), sum(l.balance) "
            "  FROM raw.account_move_line l "
            "  JOIN account_lines al ON al.tenant_id = l.tenant_id AND al.cuenta_id = l.account_id "
            "  LEFT JOIN raw.account_account a "
            "    ON a.tenant_id = l.tenant_id AND a.odoo_id = l.account_id "
            " WHERE l.tenant_id = :t AND l.company_id = :c AND l.parent_state = 'posted' "
            "   AND l.date >= :start AND l.date <= :cut AND al.linea = 'otros_gastos_explotacion' "
            " GROUP BY 1, 2"
        ),
        params,
    ).all()
    by_account: dict[str, dict[str, Decimal]] = {}
    for name, month, total in rows:
        by_account.setdefault(name, {})[month] = Decimal(total)
    totals = {n: sum(v.values(), ZERO) for n, v in by_account.items()}
    ranked = sorted(totals, key=lambda n: (-abs(totals[n]), n))
    keep, rest = ranked[:MAX_EXPENSES], ranked[MAX_EXPENSES:]
    groups: list[tuple[str, dict[str, Decimal]]] = [(n, by_account[n]) for n in keep]
    if rest:
        other: dict[str, Decimal] = {}
        for name in rest:
            for month, value in by_account[name].items():
                other[month] = other.get(month, ZERO) + value
        groups.append(("Otros gastos", other))
        warnings.append(
            f"Hay más de {MAX_EXPENSES} cuentas de gasto: las {len(rest)} menores se agrupan en "
            "«Otros gastos»."
        )
    used: set[str] = set()
    result = []
    for name, values in groups:
        result.append(
            {
                "id": _ident("g", name, used),
                "nombre": name[:80],
                "serie": [money(v) for v in _series(values, months, first, horizon)],
                "subida_anual_pct": "0",
                "desde_mes": 1,
            }
        )
    if len(result) > 60:  # pragma: no cover
        raise AuditError("Demasiados gastos fijos.")
    return result


def _days(balance: Decimal, flow: Decimal, what: str, warnings: list[str]) -> Decimal:
    """Días que explican el saldo con la regla del modelo: saldo = flujo del mes por días / 30."""
    if flow <= 0 or balance <= 0:
        if balance < 0:
            warnings.append(
                f"El saldo de {what} es negativo en Odoo ({money(balance)}): se parte de 0 días."
            )
        return Decimal("0.0")
    days = (balance * 360 / flow).quantize(Decimal("0.1"), ROUND_HALF_EVEN)
    if days > 365:
        warnings.append(
            f"El saldo de {what} equivale a más de un año de actividad: se limita a 365 días."
        )
        return Decimal(365)
    return days


def _tax_rate(real: dict[str, Decimal]) -> tuple[Decimal, str | None]:
    ebt = (
        real["ingresos"]
        + real["otros_ingresos"]
        - real["coste_ventas"]
        - real["personal"]
        - real["otros_gastos_explotacion"]
        - real["amortizaciones"]
        + real["financieros"]
        + real["otros_resultados"]
    )
    if ebt <= 0 or real["impuestos"] <= 0:
        return ZERO, (
            "El último año no dio beneficio o no hay impuesto registrado: el tipo de impuesto "
            "parte de 0 %. Indícalo tú."
        )
    rate = min(_pct(real["impuestos"], ebt), Decimal(100))
    return rate, None


def _reconcile(
    plan: Plan, real: dict[str, Decimal], months: list[str], horizon: int
) -> dict[str, Any]:
    """Lo que el plan reproduce, mes a mes, de lo real de cada bloque (si dura 12 meses)."""
    if horizon != 12:
        return {"comprobado": False, "motivo": "El cuadre se comprueba con un plan de 12 meses."}
    result = simular(plan)
    totals = result["pyg_totales"]
    pairs = {
        "ventas": (real["ingresos"], totals["ventas"]),
        "coste_ventas": (real["coste_ventas"], totals["coste_ventas"]),
        "personal": (real["personal"], totals["personal"]),
        "gastos_fijos": (real["otros_gastos_explotacion"], totals["gastos_fijos"]),
    }
    blocks = {}
    worst = ZERO
    for name, (expected, got) in pairs.items():
        diff = Decimal(got) - expected
        worst = max(worst, abs(diff))
        blocks[name] = {
            "real": money(expected),
            "plan": money(Decimal(got)),
            "diferencia": money(diff),
        }
    return {"comprobado": True, "bloques": blocks, "mayor_diferencia": money(worst)}
