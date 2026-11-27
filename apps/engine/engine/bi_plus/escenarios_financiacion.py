"""CAPEX y préstamos de los escenarios (06d): calendarios con `Decimal`, sin tocar el modelo.

**CAPEX.** Una inversión se paga entera en su mes: sale de caja y entra en el inmovilizado, no es
gasto del mes. Se amortiza de forma lineal desde el mes de puesta en servicio (por defecto, el de
pago) durante su vida útil, hasta su valor residual. La cuota se redondea a céntimos y la última se
ajusta para que el total amortizado sea exactamente `importe - valor residual`.

**Préstamos.** Entra el importe en el mes de la disposición. El interés de cada mes es el tipo anual
entre 12 sobre el saldo con que empieza el mes, así que el mes de la disposición no devenga. Durante
la carencia solo se pagan intereses. Después, cuota constante de sistema francés (o principal
constante si el tipo es cero), con la **última cuota ajustada** para dejar el saldo en cero
exactamente: el redondeo está documentado y nunca se esconde en una cuenta de cuadre. La comisión
de apertura se paga y se lleva a resultados en el mes de la disposición. El principal que se
devuelve no es gasto. El saldo se divide en corto plazo (principal que vence en los 12 meses
siguientes) y largo plazo, mirando el calendario completo aunque pase del horizonte.
"""

from dataclasses import dataclass
from decimal import ROUND_HALF_EVEN, Decimal
from typing import Any

from pydantic import BaseModel, ConfigDict, Field, model_validator

ZERO = Decimal(0)
CENT = Decimal("0.01")
HUNDRED = Decimal(100)
MAX_MONTH = 36
SHORT_TERM_MONTHS = 12


def _cents(value: Decimal) -> Decimal:
    return value.quantize(CENT, rounding=ROUND_HALF_EVEN)


class CapexItem(BaseModel):
    """Una inversión: se paga en `mes`, se amortiza desde la puesta en servicio."""

    model_config = ConfigDict(extra="forbid")

    nombre: str = Field(min_length=1, max_length=60)
    importe: Decimal = Field(gt=0, le=Decimal("1000000000"))
    mes: int = Field(ge=1, le=MAX_MONTH)
    puesta_en_servicio_mes: int | None = Field(default=None, ge=1, le=MAX_MONTH)
    vida_util_meses: int = Field(ge=1, le=600)
    valor_residual: Decimal = Field(default=ZERO, ge=0)

    @model_validator(mode="after")
    def _coherent(self) -> "CapexItem":
        if self.valor_residual > self.importe:
            raise ValueError(f"El valor residual de «{self.nombre}» supera su importe.")
        if self.puesta_en_servicio_mes is not None and self.puesta_en_servicio_mes < self.mes:
            raise ValueError(f"«{self.nombre}» se pone en servicio antes de pagarse.")
        return self


class LoanItem(BaseModel):
    """Un préstamo: se dispone en `mes_disposicion`; la carencia es solo de principal."""

    model_config = ConfigDict(extra="forbid")

    nombre: str = Field(min_length=1, max_length=60)
    importe: Decimal = Field(gt=0, le=Decimal("1000000000"))
    mes_disposicion: int = Field(ge=1, le=MAX_MONTH)
    tipo_interes_pct: Decimal = Field(ge=0, le=100)  # anual
    plazo_meses: int = Field(ge=1, le=360)
    carencia_meses: int = Field(default=0, ge=0, le=359)
    comision_apertura_pct: Decimal = Field(default=ZERO, ge=0, le=10)

    @model_validator(mode="after")
    def _coherent(self) -> "LoanItem":
        if self.carencia_meses >= self.plazo_meses:
            raise ValueError(f"La carencia de «{self.nombre}» tiene que ser menor que su plazo.")
        return self


@dataclass(frozen=True)
class CapexPlan:
    payments: list[Decimal]
    amortization: list[Decimal]


def capex_schedule(items: list[CapexItem], horizon: int) -> CapexPlan:
    """Pagos y amortización de cada mes del horizonte."""
    payments = [ZERO] * horizon
    amortization = [ZERO] * horizon
    for item in items:
        payments[item.mes - 1] += item.importe
        depreciable = item.importe - item.valor_residual
        monthly = _cents(depreciable / item.vida_util_meses)
        start = (item.puesta_en_servicio_mes or item.mes) - 1
        for k in range(item.vida_util_meses):
            month = start + k
            if month >= horizon:
                break
            last = k == item.vida_util_meses - 1
            amortization[month] += (
                depreciable - monthly * (item.vida_util_meses - 1) if last else monthly
            )
    return CapexPlan(payments, amortization)


def loan_calendar(loan: LoanItem) -> list[dict[str, Decimal]]:
    """Calendario completo de un préstamo, mes a mes desde el primero del escenario."""
    total_months = loan.mes_disposicion + loan.plazo_meses
    rate = loan.tipo_interes_pct / HUNDRED / 12
    payments = loan.plazo_meses - loan.carencia_meses
    if rate == 0:
        installment = _cents(loan.importe / payments)
    else:
        installment = _cents(loan.importe * rate / (1 - (1 + rate) ** -payments))
    rows: list[dict[str, Decimal]] = []
    balance = ZERO
    for month in range(1, total_months + 1):
        opening = balance
        interest = _cents(opening * rate) if month > loan.mes_disposicion else ZERO
        disposition = loan.importe if month == loan.mes_disposicion else ZERO
        commission = (
            _cents(loan.importe * loan.comision_apertura_pct / HUNDRED)
            if month == loan.mes_disposicion
            else ZERO
        )
        principal = ZERO
        index = month - loan.mes_disposicion  # 1 es la primera cuota
        if index > loan.carencia_meses and opening > 0:
            if index == loan.plazo_meses:
                principal = opening  # última cuota: deja el saldo en cero
            elif rate == 0:
                principal = min(opening, installment)
            else:
                principal = min(opening, max(ZERO, installment - interest))
        balance = opening + disposition - principal
        rows.append(
            {
                "disposicion": disposition,
                "interes": interest,
                "comision": commission,
                "principal": principal,
                "saldo": balance,
            }
        )
    return rows


@dataclass(frozen=True)
class LoanPlan:
    disbursement: list[Decimal]
    interest: list[Decimal]
    commission: list[Decimal]
    principal: list[Decimal]
    balance: list[Decimal]
    short_term: list[Decimal]


def loans_schedule(items: list[LoanItem], horizon: int) -> LoanPlan:
    """Suma de los calendarios de todos los préstamos sobre el horizonte."""
    names = ("disposicion", "interes", "comision", "principal", "saldo")
    total: dict[str, list[Decimal]] = {key: [ZERO] * horizon for key in names}
    short = [ZERO] * horizon
    for loan in items:
        rows = loan_calendar(loan)
        for month in range(horizon):
            if month < len(rows):
                for key in names:
                    total[key][month] += rows[month][key]
            # Saldo de un préstamo ya liquidado o aún sin disponer: cero en ambos casos.
            due = sum(
                (
                    rows[m]["principal"]
                    for m in range(month + 1, min(month + 1 + SHORT_TERM_MONTHS, len(rows)))
                ),
                ZERO,
            )
            short[month] += due
    return LoanPlan(
        total["disposicion"],
        total["interes"],
        total["comision"],
        total["principal"],
        total["saldo"],
        short,
    )


def describe(item: CapexItem | LoanItem) -> dict[str, Any]:
    """Descripción corta para la ficha de supuestos."""
    return item.model_dump(mode="json")
