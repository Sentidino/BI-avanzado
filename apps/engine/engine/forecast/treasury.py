"""Previsión de tesorería a 13 semanas. No usa modelos estadísticos.

Parte del saldo de caja y bancos de hoy y coloca en el calendario:
  - los cobros y pagos pendientes, en su vencimiento corregido por el retraso medio real de
    cada cliente o proveedor (medido con las facturas ya conciliadas);
  - los pagos y cobros recurrentes detectados: nóminas, proveedores y clientes que facturan
    todos los meses un importe parecido, y la liquidación trimestral del IVA.

No incluye ventas ni compras nuevas que aún no se han facturado, salvo las recurrentes.

Tres escenarios:
  prudente   se cobra más tarde de lo habitual, lo muy vencido no se cobra, se paga en fecha
             y no se cuenta con la facturación recurrente;
  esperado   cada cliente y proveedor se comporta como lo ha hecho hasta ahora;
  optimista  se cobra en el vencimiento y se paga con el retraso habitual.
"""

import statistics
import uuid
from collections import defaultdict
from dataclasses import dataclass
from datetime import date, timedelta
from decimal import Decimal
from typing import Any

from sqlalchemy import text
from sqlalchemy.orm import Session

from engine.metrics.catalog import Catalog
from engine.metrics.evaluator import Evaluator, Scope
from engine.metrics.periods import Period, add_months, month_end

ZERO = Decimal(0)
CENT = Decimal("0.01")
WEEKS = 13
HORIZON_DAYS = WEEKS * 7
DELAY_LOOKBACK_DAYS = 365
BACKTEST_DAYS = 180
MIN_BACKTEST_INVOICES = 10
VERY_OVERDUE_DAYS = 90
MAX_DELAY, MIN_DELAY = 120, -15
RECURRING_MONTHS = 6
RECURRING_MIN_MONTHS = 5
RECURRING_MAX_VARIATION = 0.25
PAYROLL_MONTHS = 3
MAX_ITEMS = 60

SCENARIOS = (
    ("prudente", "Prudente", "Se cobra más tarde, lo muy vencido no se cobra y se paga en fecha."),
    ("esperado", "Esperado", "Clientes y proveedores se comportan como hasta ahora."),
    ("optimista", "Optimista", "Se cobra en el vencimiento y se paga con el retraso habitual."),
)
KINDS = ("cobros", "cobros_recurrentes", "pagos", "nominas", "pagos_recurrentes", "impuestos")


@dataclass(frozen=True)
class OpenItem:
    """Algo que se cobrará o se pagará. `amount` siempre en positivo."""

    kind: str  # uno de KINDS
    concept: str
    contact_id: int | None
    contact: str | None
    due: date
    amount: Decimal
    invoice_id: int | None = None
    recurring: bool = False


@dataclass(frozen=True)
class Delays:
    by_contact: dict[int, float]
    default: float
    contacts: int
    invoices: int

    def of(self, contact_id: int | None) -> float:
        if contact_id is None:
            return self.default
        return self.by_contact.get(contact_id, self.default)


def _clamp(days: float) -> float:
    return max(MIN_DELAY, min(MAX_DELAY, days))


def _cents(value: Decimal) -> str:
    return str(value.quantize(CENT))


def average_delays(rows: list[tuple[int | None, date, date, Decimal]]) -> Delays:
    """Retraso medio (días entre vencimiento y pago) por contacto, ponderado por importe."""
    weighted: dict[int, list[float]] = defaultdict(lambda: [0.0, 0.0])
    total_days = total_amount = 0.0
    for contact_id, due, paid, amount in rows:
        days, weight = float((paid - due).days), float(amount)
        if weight <= 0:
            continue
        total_days += days * weight
        total_amount += weight
        if contact_id is not None:
            weighted[contact_id][0] += days * weight
            weighted[contact_id][1] += weight
    return Delays(
        by_contact={c: _clamp(d / w) for c, (d, w) in weighted.items() if w > 0},
        default=_clamp(total_days / total_amount) if total_amount > 0 else 0.0,
        contacts=len(weighted),
        invoices=len(rows),
    )


def backtest(
    rows: list[tuple[int | None, date, date, Decimal]], today: date
) -> dict[str, Any] | None:
    """Error histórico del método: cuánto se desvía la fecha prevista de la real.

    Para cada factura cobrada en los últimos seis meses se predice su fecha con lo que se sabía
    antes (el retraso medio de las facturas anteriores de ese cliente) y se compara con el día
    en que se cobró de verdad.
    """
    ordered = sorted(rows, key=lambda row: row[2])
    seen: dict[int | None, list[float]] = defaultdict(list)
    everything: list[float] = []
    errors: list[float] = []
    since = today - timedelta(days=BACKTEST_DAYS)
    for contact_id, due, paid, _amount in ordered:
        actual = float((paid - due).days)
        if paid >= since:
            known = seen[contact_id] or everything
            predicted = _clamp(statistics.fmean(known)) if known else 0.0
            errors.append(abs(actual - predicted))
        seen[contact_id].append(actual)
        everything.append(actual)
    if len(errors) < MIN_BACKTEST_INVOICES:
        return None
    return {
        "facturas": len(errors),
        "desviacion_media_dias": str(Decimal(str(statistics.fmean(errors))).quantize(Decimal("0.1"))),
        "en_su_semana_pct": str(
            Decimal(str(100 * sum(1 for e in errors if e <= 7) / len(errors))).quantize(
                Decimal("0.1")
            )
        ),
    }  # fmt: skip


def expected_date(item: OpenItem, scenario: str, delays: Delays, today: date) -> date | None:
    """Día en que se espera el movimiento en un escenario, o None si no se cuenta con él."""
    delay = delays.of(item.contact_id)
    incoming = item.kind in ("cobros", "cobros_recurrentes")
    overdue = (today - item.due).days
    if incoming:
        if scenario == "prudente":
            if item.recurring or overdue > VERY_OVERDUE_DAYS:
                return None
            when = item.due + timedelta(days=round(max(delay, 0) * 1.5) + 7)
            return max(when, today + timedelta(days=14))
        if scenario == "optimista":
            return max(item.due + timedelta(days=round(min(delay, 0))), today + timedelta(days=3))
        when = item.due + timedelta(days=round(delay))
        floor = 45 if overdue > VERY_OVERDUE_DAYS else 7
        return max(when, today + timedelta(days=floor))
    if item.kind in ("nominas", "impuestos"):
        return max(item.due, today)
    if scenario == "prudente":
        return max(item.due, today)
    return max(item.due + timedelta(days=round(max(delay, 0))), today + timedelta(days=7))


def build_weeks(
    items: list[OpenItem],
    opening: Decimal,
    today: date,
    customer_delays: Delays,
    supplier_delays: Delays,
) -> tuple[list[dict[str, Any]], dict[str, dict[str, Decimal]], list[dict[str, Any]]]:
    """Reparte las partidas por semana en cada escenario."""
    scenarios: list[dict[str, Any]] = []
    beyond: dict[str, dict[str, Decimal]] = {}
    detail: list[dict[str, Any]] = []
    for scenario_id, name, description in SCENARIOS:
        weeks = [dict.fromkeys(KINDS, ZERO) for _ in range(WEEKS)]
        outside = {"cobros": ZERO, "pagos": ZERO, "no_contado": ZERO}
        for item in items:
            incoming = item.kind in ("cobros", "cobros_recurrentes")
            delays = customer_delays if incoming else supplier_delays
            when = expected_date(item, scenario_id, delays, today)
            if when is None:
                outside["no_contado"] += item.amount
                continue
            index = (when - today).days // 7
            if index >= WEEKS:
                outside["cobros" if incoming else "pagos"] += item.amount
                continue
            weeks[index][item.kind] += item.amount
            if scenario_id == "esperado":
                detail.append(
                    {
                        "fecha": when.isoformat(),
                        "semana": index + 1,
                        "tipo": item.kind,
                        "concepto": item.concept,
                        "contacto": item.contact,
                        "vencimiento": item.due.isoformat(),
                        "importe": _cents(item.amount if incoming else -item.amount),
                        "factura_id": item.invoice_id,
                        "estimado": item.recurring or item.kind in ("nominas", "impuestos"),
                    }
                )
        balance = opening
        rows: list[dict[str, Any]] = []
        lowest: tuple[Decimal, int] | None = None
        shortfall: int | None = None
        for number, week in enumerate(weeks, start=1):
            inflow = week["cobros"] + week["cobros_recurrentes"]
            outflow = (
                week["pagos"] + week["nominas"] + week["pagos_recurrentes"] + week["impuestos"]
            )
            balance += inflow - outflow
            if lowest is None or balance < lowest[0]:
                lowest = (balance, number)
            if shortfall is None and balance < 0:
                shortfall = number
            rows.append(
                {
                    "semana": number,
                    **{kind: _cents(week[kind]) for kind in KINDS},
                    "entradas": _cents(inflow),
                    "salidas": _cents(outflow),
                    "neto": _cents(inflow - outflow),
                    "saldo": _cents(balance),
                }
            )
        scenarios.append(
            {
                "id": scenario_id,
                "nombre": name,
                "descripcion": description,
                "semanas": rows,
                "saldo_final": _cents(balance),
                "saldo_minimo": _cents(lowest[0]) if lowest else _cents(opening),
                "semana_minima": lowest[1] if lowest else None,
                "semana_descubierto": shortfall,
            }
        )
        beyond[scenario_id] = outside
    detail.sort(key=lambda row: abs(Decimal(row["importe"])), reverse=True)
    return scenarios, beyond, detail[:MAX_ITEMS]


@dataclass(frozen=True)
class Calendar:
    """Lo que la previsión sabe antes de elegir escenario: saldo, partidas y retrasos medios."""

    opening: Decimal
    items: list[OpenItem]
    customers: Delays
    suppliers: Delays
    recurring: list[dict[str, Any]]
    paid_sales: list[tuple[int | None, date, date, Decimal]]


class TreasuryForecast:
    def __init__(
        self,
        db: Session,
        tenant_id: uuid.UUID,
        catalog: Catalog,
        today: date | None = None,
        company: int | None = None,
    ) -> None:
        self.db = db
        self.tenant_id = tenant_id
        self.evaluator = Evaluator(db, tenant_id, catalog)
        self.today = today or date.today()
        # Con varias empresas en Odoo: solo la tesorería de esta. Sin ella, la suma de todas.
        self.company = company
        self.warnings: list[str] = []

    def _scope(self, period: Period) -> Scope:
        if self.company is None:
            return Scope(period)
        return Scope(period, filters=(("empresa", (self.company,)),))

    # --- Lecturas -------------------------------------------------------------------------

    def opening_balance(self) -> Decimal:
        scope = self._scope(Period(self.today.replace(day=1), self.today))
        return self.evaluator.evaluate("tesoreria", scope).get((None, ()), ZERO) or ZERO

    def open_invoices(self) -> list[OpenItem]:
        rows = self.db.execute(
            text(
                "SELECT f.factura_id, f.numero, f.tipo, f.contacto_id, p.name, f.vencimiento, "
                "       f.pendiente "
                "FROM mart.fact_facturas f "
                "LEFT JOIN raw.res_partner p "
                "       ON p.tenant_id = f.tenant_id AND p.odoo_id = f.contacto_id "
                "WHERE f.tenant_id = :t AND f.pendiente > 0 AND NOT f.rectificativa"
                " AND (CAST(:e AS bigint) IS NULL OR f.empresa_id = :e)"
            ),
            {"t": self.tenant_id, "e": self.company},
        ).all()
        return [
            OpenItem(
                kind="cobros" if kind == "venta" else "pagos",
                concept=number or "Factura",
                contact_id=contact_id,
                contact=contact,
                due=due,
                amount=Decimal(pending),
                invoice_id=invoice_id,
            )
            for invoice_id, number, kind, contact_id, contact, due, pending in rows
        ]

    def paid_invoices(self) -> dict[str, list[tuple[int | None, date, date, Decimal]]]:
        """Facturas ya conciliadas del todo, con su vencimiento y el día en que se saldaron."""
        since = self.today - timedelta(days=DELAY_LOOKBACK_DAYS + BACKTEST_DAYS)
        rows = self.db.execute(
            text(
                "SELECT CASE WHEN m.move_type = 'out_invoice' THEN 'venta' ELSE 'compra' END, "
                "       COALESCE(m.commercial_partner_id, m.partner_id), l.date_maturity, "
                "       r.pagado, abs(l.balance) "
                "FROM raw.account_move_line l "
                "JOIN raw.account_move m ON m.tenant_id = l.tenant_id AND m.odoo_id = l.move_id "
                "JOIN raw.account_account a "
                "  ON a.tenant_id = l.tenant_id AND a.odoo_id = l.account_id "
                "JOIN (SELECT full_reconcile_id, max(date) AS pagado "
                "        FROM raw.account_move_line "
                "       WHERE tenant_id = :t AND full_reconcile_id IS NOT NULL "
                "       GROUP BY 1) r ON r.full_reconcile_id = l.full_reconcile_id "
                "WHERE l.tenant_id = :t AND m.state = 'posted' "
                "  AND m.move_type IN ('out_invoice', 'in_invoice') "
                "  AND a.account_type IN ('asset_receivable', 'liability_payable') "
                "  AND l.date_maturity IS NOT NULL AND l.balance <> 0 "
                "  AND r.pagado >= :since AND r.pagado <= :today"
                "  AND (CAST(:e AS bigint) IS NULL OR l.company_id = :e)"
            ),
            {"t": self.tenant_id, "since": since, "today": self.today, "e": self.company},
        ).all()
        result: dict[str, list[tuple[int | None, date, date, Decimal]]] = {
            "venta": [],
            "compra": [],
        }
        for kind, contact_id, due, paid, amount in rows:
            result[kind].append((contact_id, due, paid, Decimal(amount)))
        return result

    # --- Recurrentes ----------------------------------------------------------------------

    def payroll(self) -> tuple[list[OpenItem], dict[str, Any] | None]:
        current = self.today.replace(day=1)
        period = Period(add_months(current, -PAYROLL_MONTHS), current - timedelta(days=1))
        total = self.evaluator.evaluate("gastos_personal", self._scope(period)).get(
            (None, ()), ZERO
        )
        monthly = ((total or ZERO) / PAYROLL_MONTHS).quantize(CENT)
        if monthly <= 0:
            return [], None
        items = []
        month = current
        while month_end(month) <= self.today + timedelta(days=HORIZON_DAYS):
            items.append(
                OpenItem("nominas", "Nóminas y seguros sociales", None, None, month_end(month),
                         monthly, recurring=True)
            )  # fmt: skip
            month = add_months(month, 1)
        summary = {
            "tipo": "nominas",
            "concepto": "Nóminas y seguros sociales",
            "importe_mensual": _cents(monthly),
            "detalle": f"Media del gasto de personal de los últimos {PAYROLL_MONTHS} meses, "
            "pagada a fin de mes.",
        }
        return items, summary

    def recurring_invoices(self) -> tuple[list[OpenItem], list[dict[str, Any]]]:
        """Clientes y proveedores que facturan casi todos los meses un importe parecido."""
        current = self.today.replace(day=1)
        since = add_months(current, -RECURRING_MONTHS)
        rows = self.db.execute(
            text(
                "SELECT f.tipo, f.contacto_id, p.name, f.fecha, f.vencimiento, f.total "
                "FROM mart.fact_facturas f "
                "LEFT JOIN raw.res_partner p "
                "       ON p.tenant_id = f.tenant_id AND p.odoo_id = f.contacto_id "
                "WHERE f.tenant_id = :t AND NOT f.rectificativa AND f.contacto_id IS NOT NULL "
                "  AND f.fecha >= :since AND f.fecha <= :today"
                "  AND (CAST(:e AS bigint) IS NULL OR f.empresa_id = :e)"
            ),
            {"t": self.tenant_id, "since": since, "today": self.today, "e": self.company},
        ).all()
        groups: dict[tuple[str, int], dict[str, Any]] = {}
        for kind, contact_id, name, issued, due, total in rows:
            group = groups.setdefault(
                (kind, contact_id),
                {"name": name, "months": defaultdict(Decimal), "days": [], "terms": [],
                 "this_month": False},
            )  # fmt: skip
            if issued >= current:
                group["this_month"] = True
                continue
            group["months"][issued.replace(day=1)] += Decimal(total)
            group["days"].append(issued.day)
            group["terms"].append((due - issued).days)

        items: list[OpenItem] = []
        summaries: list[dict[str, Any]] = []
        for (kind, contact_id), group in sorted(groups.items()):
            monthly = [float(v) for v in group["months"].values()]
            if len(monthly) < RECURRING_MIN_MONTHS:
                continue
            mean = statistics.fmean(monthly)
            if mean <= 0 or statistics.pstdev(monthly) / mean > RECURRING_MAX_VARIATION:
                continue
            amount = Decimal(str(mean)).quantize(CENT)
            day = min(int(statistics.median(group["days"])), 28)
            term = int(statistics.median(group["terms"]))
            item_kind = "cobros_recurrentes" if kind == "venta" else "pagos_recurrentes"
            name = group["name"] or "Sin nombre"
            month = current if not group["this_month"] else add_months(current, 1)
            while month <= self.today + timedelta(days=HORIZON_DAYS):
                issued = max(month.replace(day=day), self.today)
                items.append(
                    OpenItem(item_kind, f"Factura habitual de {month:%m/%Y}", contact_id, name,
                             issued + timedelta(days=term), amount, recurring=True)
                )  # fmt: skip
                month = add_months(month, 1)
            summaries.append(
                {
                    "tipo": item_kind,
                    "concepto": name,
                    "importe_mensual": _cents(amount),
                    "detalle": f"Ha facturado {len(monthly)} de los últimos {RECURRING_MONTHS} "
                    f"meses; vence a {term} días.",
                }
            )
        return items, summaries

    def vat(self) -> tuple[list[OpenItem], dict[str, Any] | None]:
        """Liquidación trimestral del IVA, con las cuentas 477 y 472 del plan español."""
        has_accounts = self.db.execute(
            text(
                "SELECT 1 FROM mart.dim_cuenta WHERE tenant_id = :t "
                "AND (codigo LIKE '477%' OR codigo LIKE '472%') LIMIT 1"
            ),
            {"t": self.tenant_id},
        ).first()
        if has_accounts is None:
            self.warnings.append(
                "No se han encontrado cuentas de IVA (472 y 477): la previsión no incluye "
                "la liquidación del IVA."
            )
            return [], None
        items: list[OpenItem] = []
        quarter_start = self.today.replace(month=3 * ((self.today.month - 1) // 3) + 1, day=1)
        # El trimestre anterior, si aún no ha vencido su liquidación, y el trimestre en curso.
        for start in (add_months(quarter_start, -3), quarter_start):
            end = month_end(add_months(start, 2))
            following = add_months(start, 3)
            settlement = following.replace(day=30 if following.month == 1 else 20)
            if settlement < self.today or settlement > self.today + timedelta(days=HORIZON_DAYS):
                continue
            balance = self.db.execute(
                text(
                    "SELECT COALESCE(-sum(f.saldo), 0) FROM mart.fact_asientos f "
                    "JOIN mart.dim_cuenta c "
                    "  ON c.tenant_id = f.tenant_id AND c.cuenta_id = f.cuenta_id "
                    "WHERE f.tenant_id = :t AND f.fecha BETWEEN :a AND :b "
                    "  AND (c.codigo LIKE '477%' OR c.codigo LIKE '472%')"
                    "  AND (CAST(:e AS bigint) IS NULL OR f.empresa_id = :e)"
                ),
                {"t": self.tenant_id, "a": start, "b": min(end, self.today), "e": self.company},
            ).scalar_one()
            amount = Decimal(balance)
            partial = end > self.today
            if partial:
                elapsed = (self.today - start).days + 1
                amount = amount * Decimal((end - start).days + 1) / Decimal(elapsed)
            if amount <= 0:
                continue
            concept = f"IVA del trimestre {(start.month - 1) // 3 + 1} de {start.year}"
            if partial:
                concept += " (estimado)"
            items.append(
                OpenItem("impuestos", concept, None, "Agencia Tributaria", settlement,
                         amount.quantize(CENT), recurring=True)
            )  # fmt: skip
        if not items:
            return [], None
        summary = {
            "tipo": "impuestos",
            "concepto": "Liquidación trimestral del IVA",
            "importe_mensual": None,
            "detalle": "IVA repercutido menos soportado de cada trimestre, a pagar el día 20 "
            "del mes siguiente (30 de enero para el cuarto trimestre).",
        }
        return items, summary

    # --- Resultado ------------------------------------------------------------------------

    def gather(self) -> "Calendar":
        """Saldo inicial y todo lo que se espera cobrar o pagar, sin repartir aún por semanas."""
        opening = self.opening_balance()
        paid = self.paid_invoices()
        recent = self.today - timedelta(days=DELAY_LOOKBACK_DAYS)
        customers = average_delays([row for row in paid["venta"] if row[2] >= recent])
        suppliers = average_delays([row for row in paid["compra"] if row[2] >= recent])
        if customers.invoices == 0:
            self.warnings.append(
                "No hay cobros conciliados en el último año: los cobros se sitúan en su "
                "fecha de vencimiento, sin corregir por retraso."
            )
        items = self.open_invoices()
        recurring: list[dict[str, Any]] = []
        payroll_items, payroll_summary = self.payroll()
        invoice_items, invoice_summaries = self.recurring_invoices()
        vat_items, vat_summary = self.vat()
        items += payroll_items + invoice_items + vat_items
        recurring += [s for s in (payroll_summary, vat_summary) if s] + invoice_summaries
        self.warnings.append(
            "No incluye ventas ni compras nuevas que aún no se han facturado (salvo las "
            "recurrentes), ni retenciones ni impuesto sobre sociedades."
        )
        return Calendar(opening, items, customers, suppliers, recurring, paid["venta"])

    def build(self) -> dict[str, Any]:
        calendar = self.gather()
        opening, items, recurring = calendar.opening, calendar.items, calendar.recurring
        customers, suppliers = calendar.customers, calendar.suppliers
        scenarios, beyond, detail = build_weeks(items, opening, self.today, customers, suppliers)
        error = backtest(calendar.paid_sales, self.today)
        if error is None:
            self.warnings.append(
                "Aún no hay suficientes cobros conciliados para medir el error histórico "
                f"(hacen falta {MIN_BACKTEST_INVOICES} en los últimos seis meses)."
            )
        return {
            "fecha": self.today.isoformat(),
            "saldo_inicial": _cents(opening),
            "semanas": [
                {
                    "semana": n + 1,
                    "desde": (self.today + timedelta(days=7 * n)).isoformat(),
                    "hasta": (self.today + timedelta(days=7 * n + 6)).isoformat(),
                }
                for n in range(WEEKS)
            ],
            "escenarios": scenarios,
            "partidas": detail,
            "recurrentes": recurring,
            "supuestos": {
                "retraso_cobro_dias": str(Decimal(str(customers.default)).quantize(Decimal("0.1"))),
                "retraso_pago_dias": str(Decimal(str(suppliers.default)).quantize(Decimal("0.1"))),
                "clientes_con_historial": customers.contacts,
                "proveedores_con_historial": suppliers.contacts,
                "facturas_cobradas": customers.invoices,
                "facturas_pagadas": suppliers.invoices,
            },
            "error_historico": error,
            "fuera_de_horizonte": {
                key: {k: _cents(v) for k, v in values.items()} for key, values in beyond.items()
            },
            "avisos": self.warnings,
        }
