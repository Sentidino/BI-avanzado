"""Modelo determinista enlazado de escenarios (06a): cuenta de resultados, balance y caja.

Función pura sobre una base congelada y unos supuestos, con `Decimal`. Nada de `float`.

Cada mes, con el ritmo de los últimos tres meses de la base como punto de partida:

    ventas       = ventas base x (1 + crecimiento)^mes
    coste ventas = ventas x (1 - margen bruto)
    personal, otros gastos = media base x (1 + variación)
    EBITDA       = ventas + otros ingresos - coste - personal - otros gastos
    EBIT         = EBITDA - amortización            (la amortización no supera el inmovilizado)
    BAI          = EBIT + resultado financiero
    resultado    = BAI - impuesto                   (tipo del usuario sobre BAI positivo)
    clientes     = ventas x días de cobro / 30      (sin IVA)
    proveedores  = (coste + otros gastos) x días de pago / 30

Los importes que mandan (ventas, costes, amortización, impuesto, saldos de clientes y proveedores)
se redondean a céntimos al calcularse; todo lo demás son sumas y restas de esos importes, así que
el balance cuadra y la caja directa coincide con la indirecta **exactamente**, sin cuenta de
cuadre. Si no cuadra es un defecto del cálculo (`ModelError`), nunca algo que se muestre.

Fuera de 06a, por decisión de fases: CAPEX, financiación, IVA, curvas de cobro por cohortes,
restricciones y sensibilidad. La caja negativa se muestra como déficit: no se cubre con un
préstamo ficticio.
"""

from decimal import ROUND_HALF_EVEN, Decimal, localcontext
from typing import Any

from pydantic import BaseModel, ConfigDict, Field

ZERO = Decimal(0)
CENT = Decimal("0.01")
HUNDRED = Decimal(100)
DAYS_PER_MONTH = Decimal(30)
MODEL_VERSION = "2026-11-28.1"
DEFAULT_HORIZON = 12
MAX_HORIZON = 36
BASE_MONTHS = 3  # meses finales de la base que dan el ritmo de partida

PYG_KEYS = [
    "ventas",
    "otros_ingresos",
    "coste_ventas",
    "margen_bruto",
    "personal",
    "otros_gastos",
    "ebitda",
    "amortizaciones",
    "ebit",
    "financiero",
    "bai",
    "impuestos",
    "resultado",
]
BALANCE_KEYS = [
    "tesoreria",
    "clientes",
    "existencias",
    "otros_activo_corriente",
    "activo_no_corriente",
    "total_activo",
    "proveedores",
    "pasivo_corriente",
    "deuda_corto_plazo",
    "pasivo_no_corriente",
    "patrimonio_neto",
    "total_pasivo_pn",
]
CASH_KEYS = [
    "caja_inicial",
    "cobros",
    "pagos_proveedores",
    "pagos_personal",
    "resultado_financiero",
    "impuestos",
    "flujo",
    "caja_final",
    "resultado",
    "amortizaciones",
    "variacion_clientes",
    "variacion_proveedores",
    "flujo_indirecto",
]


class ModelError(ArithmeticError):
    """El modelo no cuadra: un defecto del cálculo, no algo que se muestre al usuario."""


class FieldError(ValueError):
    """Un supuesto o la base no permiten calcular. Lleva el campo para el mensaje."""

    def __init__(self, field: str, message: str) -> None:
        super().__init__(message)
        self.field = field


class Assumptions(BaseModel):
    """Supuestos del escenario. Los que valen `None` toman el valor histórico de la base."""

    model_config = ConfigDict(extra="forbid")

    horizonte: int = Field(default=DEFAULT_HORIZON, ge=1, le=MAX_HORIZON)
    crecimiento_ventas_pct: Decimal = Field(default=ZERO, ge=-20, le=30)  # mensual
    margen_bruto_pct: Decimal | None = Field(default=None, ge=-100, le=100)
    personal_variacion_pct: Decimal = Field(default=ZERO, ge=-80, le=200)
    otros_gastos_variacion_pct: Decimal = Field(default=ZERO, ge=-80, le=200)
    dias_cobro: Decimal | None = Field(default=None, ge=0, le=365)
    dias_pago: Decimal | None = Field(default=None, ge=0, le=365)
    tipo_impuesto_pct: Decimal = Field(default=ZERO, ge=0, le=100)


def cents(value: Decimal) -> Decimal:
    return value.quantize(CENT, rounding=ROUND_HALF_EVEN)


def money(value: Decimal) -> str:
    return format(cents(value), "f")


def add_months(month: str, count: int) -> str:
    year, number = (int(part) for part in month.split("-"))
    index = year * 12 + (number - 1) + count
    return f"{index // 12:04d}-{index % 12 + 1:02d}"


def _mean(values: list[Decimal]) -> Decimal:
    return sum(values, ZERO) / Decimal(len(values))


def _series(base: dict[str, Any], line: str) -> list[Decimal]:
    return [Decimal(v) for v in base["resultado"][line][-BASE_MONTHS:]]


def run(base: dict[str, Any], assumptions: Assumptions) -> dict[str, Any]:
    """Calcula el escenario. `base` es el contenido (`datos`) de una base congelada."""
    with localcontext() as ctx:
        ctx.prec = 50
        return _run(base, assumptions)


def _run(base: dict[str, Any], a: Assumptions) -> dict[str, Any]:
    sales0 = _mean(_series(base, "ingresos"))
    if sales0 <= 0:
        raise FieldError(
            "base",
            "La base no tiene ventas positivas en sus tres últimos meses: no hay un ritmo del que"
            " partir. Crea otra base con una fecha de corte posterior.",
        )
    cost0 = _mean(_series(base, "coste_ventas"))
    staff0 = _mean(_series(base, "personal"))
    other0 = _mean(_series(base, "otros_gastos_explotacion"))
    other_income0 = _mean(_series(base, "otros_ingresos"))
    amort0 = _mean(_series(base, "amortizaciones"))
    finance0 = _mean(_series(base, "financieros"))
    opening = {k: Decimal(v) for k, v in base["apertura"].items()}

    gross_margin = (sales0 - cost0) / sales0
    margin = a.margen_bruto_pct / HUNDRED if a.margen_bruto_pct is not None else gross_margin
    purchases0 = cost0 + other0
    receivable_days = (
        a.dias_cobro if a.dias_cobro is not None else opening["clientes"] / sales0 * DAYS_PER_MONTH
    )
    payable_days = (
        a.dias_pago
        if a.dias_pago is not None
        else (opening["proveedores"] / purchases0 * DAYS_PER_MONTH if purchases0 > 0 else None)
    )

    months = [add_months(base["meses"][-1], i) for i in range(1, a.horizonte + 1)]
    rows: dict[str, list[Decimal]] = {
        k: []
        for k in [
            "ventas",
            "otros_ingresos",
            "coste_ventas",
            "personal",
            "otros_gastos",
            "amortizaciones",
            "financiero",
            "impuestos",
            "clientes",
            "proveedores",
        ]
    }
    alerts: list[dict[str, str]] = []
    fixed_assets = opening["activo_no_corriente"]
    receivable = opening["clientes"]
    payable = opening["proveedores"]
    growth = Decimal(1) + a.crecimiento_ventas_pct / HUNDRED
    staff_factor = Decimal(1) + a.personal_variacion_pct / HUNDRED
    other_factor = Decimal(1) + a.otros_gastos_variacion_pct / HUNDRED

    clamped: list[str] = []
    for index, month in enumerate(months, start=1):
        sales = cents(sales0 * growth**index)
        cost = cents(sales * (Decimal(1) - margin))
        staff = cents(staff0 * staff_factor)
        other = cents(other0 * other_factor)
        other_income = cents(other_income0)
        amort = cents(amort0)
        if amort > fixed_assets:
            clamped.append(month)
            amort = max(fixed_assets, ZERO)
        fixed_assets -= amort
        finance = cents(finance0)
        ebit = sales + other_income - cost - staff - other - amort
        bai = ebit + finance
        tax = cents(max(bai, ZERO) * a.tipo_impuesto_pct / HUNDRED)
        receivable = cents(sales * receivable_days / DAYS_PER_MONTH)
        payable = (
            cents((cost + other) * payable_days / DAYS_PER_MONTH)
            if payable_days is not None
            else payable
        )
        for key, value in (
            ("ventas", sales), ("otros_ingresos", other_income), ("coste_ventas", cost),
            ("personal", staff), ("otros_gastos", other), ("amortizaciones", amort),
            ("financiero", finance), ("impuestos", tax), ("clientes", receivable),
            ("proveedores", payable),
        ):  # fmt: skip
            rows[key].append(value)

    result = _statements(base, opening, months, rows, alerts)
    if clamped:
        alerts.append(
            {
                "codigo": "amortizacion_limitada",
                "texto": "La amortización mensual del histórico supera el inmovilizado neto: se"
                f" limita a lo que queda desde {clamped[0]}.",
            }
        )
    result["alertas"] = alerts
    result["supuestos"] = _assumption_table(a, gross_margin, receivable_days, payable_days)
    result["ritmo_base"] = {
        "meses": base["meses"][-BASE_MONTHS:],
        "ventas_mensuales": money(sales0),
        "margen_bruto_pct": money(gross_margin * HUNDRED),
    }
    return result


def _statements(
    base: dict[str, Any],
    opening: dict[str, Decimal],
    months: list[str],
    rows: dict[str, list[Decimal]],
    alerts: list[dict[str, str]],
) -> dict[str, Any]:
    n = len(months)
    pyg: dict[str, list[Decimal]] = {k: [] for k in PYG_KEYS}
    balance: dict[str, list[Decimal]] = {k: [] for k in BALANCE_KEYS}
    cash: dict[str, list[Decimal]] = {k: [] for k in CASH_KEYS}

    cash_now = opening["tesoreria"]
    receivable = opening["clientes"]
    payable = opening["proveedores"]
    fixed_assets = opening["activo_no_corriente"]
    equity = opening["patrimonio_neto"]
    max_balance_gap = max_cash_gap = ZERO
    for i in range(n):
        sales, oi = rows["ventas"][i], rows["otros_ingresos"][i]
        cost, staff, other = rows["coste_ventas"][i], rows["personal"][i], rows["otros_gastos"][i]
        amort, fin, tax = rows["amortizaciones"][i], rows["financiero"][i], rows["impuestos"][i]
        new_receivable, new_payable = rows["clientes"][i], rows["proveedores"][i]
        ebitda = sales + oi - cost - staff - other
        ebit = ebitda - amort
        bai = ebit + fin
        net = bai - tax
        # Caja directa.
        collections = sales + oi + receivable - new_receivable
        supplier_payments = cost + other + payable - new_payable
        flow = collections - supplier_payments - staff + fin - tax
        # Caja indirecta: resultado + no monetarios - variación del circulante.
        d_rec, d_pay = new_receivable - receivable, new_payable - payable
        indirect = net + amort - d_rec + d_pay
        if flow != indirect:
            raise ModelError("La caja directa no coincide con la indirecta.")
        max_cash_gap = max(max_cash_gap, abs(flow - indirect))
        opening_cash = cash_now
        cash_now += flow
        fixed_assets -= amort
        equity += net
        receivable, payable = new_receivable, new_payable
        assets = (
            cash_now + receivable + opening["existencias"] + opening["otros_activo_corriente"]
            + fixed_assets
        )  # fmt: skip
        liabilities_equity = (
            payable + opening["pasivo_corriente"] + opening["deuda_corto_plazo"]
            + opening["pasivo_no_corriente"] + equity
        )  # fmt: skip
        if assets != liabilities_equity:
            raise ModelError("El balance no cuadra.")
        max_balance_gap = max(max_balance_gap, abs(assets - liabilities_equity))
        for key, value in (
            ("ventas", sales), ("otros_ingresos", oi), ("coste_ventas", cost),
            ("margen_bruto", sales - cost), ("personal", staff), ("otros_gastos", other),
            ("ebitda", ebitda), ("amortizaciones", amort), ("ebit", ebit), ("financiero", fin),
            ("bai", bai), ("impuestos", tax), ("resultado", net),
        ):  # fmt: skip
            pyg[key].append(value)
        for key, value in (
            ("tesoreria", cash_now), ("clientes", receivable),
            ("existencias", opening["existencias"]),
            ("otros_activo_corriente", opening["otros_activo_corriente"]),
            ("activo_no_corriente", fixed_assets), ("total_activo", assets),
            ("proveedores", payable), ("pasivo_corriente", opening["pasivo_corriente"]),
            ("deuda_corto_plazo", opening["deuda_corto_plazo"]),
            ("pasivo_no_corriente", opening["pasivo_no_corriente"]),
            ("patrimonio_neto", equity), ("total_pasivo_pn", liabilities_equity),
        ):  # fmt: skip
            balance[key].append(value)
        for key, value in (
            ("caja_inicial", opening_cash), ("cobros", collections),
            ("pagos_proveedores", supplier_payments), ("pagos_personal", staff),
            ("resultado_financiero", fin), ("impuestos", tax), ("flujo", flow),
            ("caja_final", cash_now), ("resultado", net), ("amortizaciones", amort),
            ("variacion_clientes", d_rec), ("variacion_proveedores", d_pay),
            ("flujo_indirecto", indirect),
        ):  # fmt: skip
            cash[key].append(value)

    deficits = [(months[i], v) for i, v in enumerate(balance["tesoreria"]) if v < 0]
    lowest = min(range(n), key=lambda i: balance["tesoreria"][i])
    if deficits:
        worst = min(deficits, key=lambda item: item[1])
        alerts.append(
            {
                "codigo": "deficit_de_caja",
                "texto": f"La caja es negativa desde {deficits[0][0]}: déficit máximo de"
                f" {money(-worst[1])} en {worst[0]}. No se cubre con financiación ficticia.",
            }
        )
    if any(v < 0 for v in balance["patrimonio_neto"]):
        alerts.append(
            {"codigo": "patrimonio_negativo", "texto": "El patrimonio neto pasa a ser negativo."}
        )
    metrics = {
        "ebitda_horizonte": money(sum(pyg["ebitda"], ZERO)),
        "resultado_horizonte": money(sum(pyg["resultado"], ZERO)),
        "flujo_horizonte": money(sum(cash["flujo"], ZERO)),
        "caja_minima": money(balance["tesoreria"][lowest]),
        "mes_caja_minima": months[lowest],
        "primer_deficit": deficits[0][0] if deficits else None,
        "deficit_maximo": money(-min(v for _, v in deficits)) if deficits else None,
    }
    out_monthly = {
        "meses": months,
        "pyg": {k: [money(v) for v in vs] for k, vs in pyg.items()},
        "balance": {k: [money(v) for v in vs] for k, vs in balance.items()},
        "caja": {k: [money(v) for v in vs] for k, vs in cash.items()},
    }
    return {
        **out_monthly,
        "anual": _annual(months, pyg, balance, cash),
        "metricas": metrics,
        "apertura": {k: money(v) for k, v in opening.items()},
        "cuadre": {
            "balance_diferencia_maxima": money(max_balance_gap),
            "caja_directa_indirecta_diferencia_maxima": money(max_cash_gap),
        },
    }


def _annual(
    months: list[str],
    pyg: dict[str, list[Decimal]],
    balance: dict[str, list[Decimal]],
    cash: dict[str, list[Decimal]],
) -> dict[str, Any]:
    """Vista por bloques de 12 meses: flujos sumados y saldos al cierre del bloque."""
    blocks = [list(range(i, min(i + 12, len(months)))) for i in range(0, len(months), 12)]
    flow_keys_pyg = [k for k in pyg]
    flow_keys_cash = [
        "cobros", "pagos_proveedores", "pagos_personal", "resultado_financiero", "impuestos",
        "flujo", "resultado", "amortizaciones", "variacion_clientes", "variacion_proveedores",
        "flujo_indirecto",
    ]  # fmt: skip

    def total(source: list[Decimal], block: list[int]) -> str:
        return money(sum((source[i] for i in block), ZERO))

    def pick(source: list[Decimal], block: list[int]) -> str:
        return money(source[block[-1]])

    return {
        "periodos": [f"{months[b[0]]} a {months[b[-1]]}" for b in blocks],
        "meses_por_periodo": [len(b) for b in blocks],
        "pyg": {k: [total(pyg[k], b) for b in blocks] for k in flow_keys_pyg},
        "balance": {k: [pick(v, b) for b in blocks] for k, v in balance.items()},
        "caja": {
            **{k: [total(cash[k], b) for b in blocks] for k in flow_keys_cash},
            "caja_inicial": [money(cash["caja_inicial"][b[0]]) for b in blocks],
            "caja_final": [money(cash["caja_final"][b[-1]]) for b in blocks],
        },
    }


def _assumption_table(
    a: Assumptions,
    gross_margin: Decimal,
    receivable_days: Decimal,
    payable_days: Decimal | None,
) -> list[dict[str, str | None]]:
    def row(field: str, value: str | None, unit: str, origin: str, note: str) -> dict[str, Any]:
        return {"campo": field, "valor": value, "unidad": unit, "origen": origin, "nota": note}

    def pct(value: Decimal) -> str:
        return money(value)

    return [
        row("horizonte", str(a.horizonte), "meses", "usuario", "Mensual; ampliable hasta 36."),
        row("crecimiento_ventas_pct", pct(a.crecimiento_ventas_pct), "% mensual", "usuario",
            "Sobre la media de ventas de los tres últimos meses de la base."),
        row("margen_bruto_pct",
            pct(a.margen_bruto_pct if a.margen_bruto_pct is not None else gross_margin * HUNDRED),
            "%", "usuario" if a.margen_bruto_pct is not None else "histórico",
            "Histórico: margen de los tres últimos meses de la base."),
        row("personal_variacion_pct", pct(a.personal_variacion_pct), "%", "usuario",
            "Sobre la media de gasto de personal de los tres últimos meses."),
        row("otros_gastos_variacion_pct", pct(a.otros_gastos_variacion_pct), "%", "usuario",
            "Sobre la media de otros gastos de explotación de los tres últimos meses."),
        row("dias_cobro", pct(receivable_days), "días",
            "usuario" if a.dias_cobro is not None else "cálculo",
            "Cálculo: clientes de apertura entre ventas, a 30 días por mes; incluye el efecto del"
            " IVA, que 06a no modela."),
        row("dias_pago", None if payable_days is None else pct(payable_days), "días",
            "usuario" if a.dias_pago is not None else "cálculo",
            "Cálculo: proveedores de apertura entre compras y gastos. Sin compras, el saldo se"
            " mantiene."),
        row("tipo_impuesto_pct", pct(a.tipo_impuesto_pct), "% sobre BAI positivo", "usuario",
            "Supuesto, no una estimación fiscal: no compensa pérdidas ni calcula pagos"
            " fraccionados. Con 0 no hay impuesto."),
    ]  # fmt: skip
