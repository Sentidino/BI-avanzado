"""Proyección de caja a 12 meses por escenarios.

No es una previsión estadística: parte del ritmo real de los últimos meses y de unos supuestos
explícitos que el usuario puede cambiar. Todo el cálculo es con Decimal.

Modelo de cada mes:

    ingresos    = ingresos del mes anterior x (1 + crecimiento)
    coste       = ingresos x (1 - margen bruto)
    gastos      = gastos de estructura x (1 + variación) + gasto nuevo
    EBITDA      = ingresos - coste - gastos
    clientes    = saldo que corresponde a esos ingresos con los días de cobro supuestos
    proveedores = saldo que corresponde a compras y gastos con los días de pago supuestos
    caja libre  = EBITDA - aumento de clientes + aumento de proveedores - inversiones
    caja        = caja anterior + caja libre + financiación

No incluye impuestos, intereses ni devolución de deuda.
"""

from dataclasses import dataclass
from datetime import date
from decimal import Decimal

from pydantic import BaseModel, ConfigDict, Field

from engine.metrics.periods import add_months

HORIZON_MONTHS = 12
ZERO = Decimal(0)
DAYS_PER_MONTH = Decimal(30)
SHIFT_RAMP_MONTHS = 3  # meses que tarda en notarse el cambio de plazo de un escenario


class Assumptions(BaseModel):
    """Supuestos del escenario esperado. Los que no se indican mantienen el ritmo actual."""

    model_config = ConfigDict(extra="forbid")

    crecimiento_ingresos_pct: Decimal = Field(default=ZERO, ge=-20, le=30)  # mensual
    dias_cobro: Decimal | None = Field(default=None, ge=0, le=365)
    dias_pago: Decimal | None = Field(default=None, ge=0, le=365)
    variacion_gastos_pct: Decimal = Field(default=ZERO, ge=-80, le=200)
    gasto_mensual_nuevo: Decimal = Field(default=ZERO, ge=-10_000_000, le=10_000_000)
    inversion_puntual: Decimal = Field(default=ZERO, ge=0, le=100_000_000)
    mes_inversion: int = Field(default=1, ge=1, le=HORIZON_MONTHS)
    financiacion_puntual: Decimal = Field(default=ZERO, ge=0, le=100_000_000)
    mes_financiacion: int = Field(default=1, ge=1, le=HORIZON_MONTHS)


@dataclass(frozen=True)
class Baseline:
    """Punto de partida, medido sobre los últimos meses reales."""

    start: date  # primer mes proyectado
    cash: Decimal
    receivables: Decimal
    payables: Decimal
    monthly_revenue: Decimal
    monthly_cost_of_sales: Decimal
    monthly_overheads: Decimal  # personal y otros gastos de explotación
    monthly_external_overheads: Decimal  # la parte que se compra a proveedores
    monthly_capex: Decimal
    collection_days: Decimal | None
    payment_days: Decimal | None

    @property
    def gross_margin(self) -> Decimal | None:
        if self.monthly_revenue <= 0:
            return None
        return (self.monthly_revenue - self.monthly_cost_of_sales) / self.monthly_revenue

    @property
    def break_even_revenue(self) -> Decimal | None:
        """Ingresos mensuales con los que el EBITDA es cero."""
        margin = self.gross_margin
        if margin is None or margin <= 0:
            return None
        return self.monthly_overheads / margin


@dataclass(frozen=True)
class MonthPoint:
    month: date
    revenue: Decimal
    ebitda: Decimal
    free_cash_flow: Decimal
    cash: Decimal


@dataclass(frozen=True)
class Scenario:
    id: str
    name: str
    description: str
    points: list[MonthPoint]

    @property
    def final_cash(self) -> Decimal:
        return self.points[-1].cash

    @property
    def lowest(self) -> MonthPoint:
        return min(self.points, key=lambda p: p.cash)

    @property
    def shortfall_month(self) -> date | None:
        """Primer mes en que la caja queda por debajo de cero."""
        return next((p.month for p in self.points if p.cash < 0), None)


# Cómo se apartan los escenarios extremos del esperado.
PRUDENT = {"growth": Decimal(-2), "collection_days": Decimal(15), "overheads": Decimal(5)}
OPTIMISTIC = {"growth": Decimal(2), "collection_days": Decimal(-10), "overheads": Decimal(-3)}


def _balance(
    volume: Decimal,
    base_volume: Decimal,
    base_balance: Decimal,
    days: Decimal | None,
    base_days: Decimal | None,
) -> Decimal:
    """Saldo de clientes o proveedores que corresponde a un volumen mensual.

    Parte del saldo real de hoy, para que la proyección no dé un salto en el primer mes: el
    saldo acompaña al volumen y a la variación de los días de cobro o pago.
    """
    if base_volume > 0 and base_balance != 0:
        balance = base_balance * volume / base_volume
        if days is not None and base_days:
            balance = balance * days / base_days
        return balance
    # Sin historia de saldo, se estima con los días supuestos.
    return volume * days / DAYS_PER_MONTH if days is not None else base_balance


def project(
    base: Baseline,
    assumptions: Assumptions,
    *,
    growth_shift: Decimal = ZERO,
    collection_days_shift: Decimal = ZERO,
    overheads_shift: Decimal = ZERO,
) -> list[MonthPoint]:
    growth = (assumptions.crecimiento_ingresos_pct + growth_shift) / 100
    cost_ratio = (
        base.monthly_cost_of_sales / base.monthly_revenue if base.monthly_revenue > 0 else ZERO
    )
    overheads_factor = 1 + (assumptions.variacion_gastos_pct + overheads_shift) / 100

    collection_days = (
        assumptions.dias_cobro if assumptions.dias_cobro is not None else base.collection_days
    )
    payment_days = assumptions.dias_pago if assumptions.dias_pago is not None else base.payment_days

    base_purchases = base.monthly_cost_of_sales + base.monthly_external_overheads
    revenue = base.monthly_revenue
    cash, receivables, payables = base.cash, base.receivables, base.payables
    points = []
    for index in range(1, HORIZON_MONTHS + 1):
        revenue = max(ZERO, revenue * (1 + growth))
        cost = revenue * cost_ratio
        # El gasto nuevo se supone pagado al contado (nóminas, alquiler): no pasa por proveedores.
        overheads = base.monthly_overheads * overheads_factor + assumptions.gasto_mensual_nuevo
        external = base.monthly_external_overheads * overheads_factor
        ebitda = revenue - cost - overheads

        # El retraso o adelanto de cobro de un escenario llega poco a poco, no de golpe.
        month_days = collection_days
        if month_days is not None:
            ramp = Decimal(min(index, SHIFT_RAMP_MONTHS)) / SHIFT_RAMP_MONTHS
            month_days = max(ZERO, month_days + collection_days_shift * ramp)
        new_receivables = _balance(
            revenue, base.monthly_revenue, base.receivables, month_days, base.collection_days
        )
        new_payables = _balance(
            cost + external, base_purchases, base.payables, payment_days, base.payment_days
        )
        capex = base.monthly_capex + (
            assumptions.inversion_puntual if index == assumptions.mes_inversion else ZERO
        )
        free_cash_flow = (
            ebitda - (new_receivables - receivables) + (new_payables - payables) - capex
        )
        cash += free_cash_flow + (
            assumptions.financiacion_puntual if index == assumptions.mes_financiacion else ZERO
        )
        receivables, payables = new_receivables, new_payables
        points.append(
            MonthPoint(add_months(base.start, index - 1), revenue, ebitda, free_cash_flow, cash)
        )
    return points


def scenarios(base: Baseline, assumptions: Assumptions) -> list[Scenario]:
    return [
        Scenario(
            "prudente",
            "Prudente",
            "Ventas 2 puntos menos cada mes, cobro hasta 15 días después y gastos un 5 % mayores.",
            project(
                base,
                assumptions,
                growth_shift=PRUDENT["growth"],
                collection_days_shift=PRUDENT["collection_days"],
                overheads_shift=PRUDENT["overheads"],
            ),
        ),
        Scenario(
            "esperado", "Esperado", "Con los supuestos indicados.", project(base, assumptions)
        ),
        Scenario(
            "optimista",
            "Optimista",
            "Ventas 2 puntos más cada mes, cobro hasta 10 días antes y gastos un 3 % menores.",
            project(
                base,
                assumptions,
                growth_shift=OPTIMISTIC["growth"],
                collection_days_shift=OPTIMISTIC["collection_days"],
                overheads_shift=OPTIMISTIC["overheads"],
            ),
        ),
    ]
