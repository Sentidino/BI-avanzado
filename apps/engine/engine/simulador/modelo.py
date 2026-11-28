"""Modelo del simulador de gestión (SIM-2): un plan, unas palancas y su resultado mes a mes.

Función pura con `Decimal`: nada de `float`, nada de leer ni escribir en la base de datos. Las
mismas entradas dan el mismo resultado y la misma huella. Diseño: docs/simulador/00-diseno.md,
sección 5.

**Qué calcula**, para cada mes del horizonte:

    ventas       = suma de las líneas de venta (importe, unidades x precio o una serie mes a mes)
    coste ventas = por línea, % de sus ventas del plan o coste unitario x unidades
    personal     = por puesto: personas x sueldo anual x pagas del mes / pagas x (1 + coste empresa)
    gastos fijos = por concepto, con su subida anual desde el mes 13
    EBITDA       = ventas - coste de ventas - personal - gastos fijos - gastos puntuales
    EBIT         = EBITDA - amortización (solo la de los CAPEX del plan)
    BAI          = EBIT - intereses y comisiones de los préstamos
    resultado    = BAI - impuesto (tipo del usuario sobre el BAI positivo de cada mes)

**Caja.** Clientes = ventas del mes x días de cobro / 30; proveedores = coste de ventas del mes x
días de pago / 30. Cobros y pagos salen de la variación de esos saldos respecto al mes anterior (el
de apertura, en el primer mes). El personal, los gastos fijos, los gastos puntuales y el impuesto se
pagan en su mes. La caja negativa es un déficit que se enseña: no se cubre con deuda ficticia.

**Cuadre.** Cada mes la caja directa (cobros menos pagos) y la indirecta (resultado más
amortización, menos la variación de clientes, más la de proveedores, menos la inversión, más la
financiación) tienen que dar exactamente lo mismo. Si no, es un defecto del cálculo
(`ModelError`) y nunca algo que se muestre.

**Redondeo.** Los importes se redondean a céntimos al calcularse y lo demás son sumas y restas. El
personal se reparte con redondeo acumulado, así que su total sobre el horizonte es exacto.

**Palancas.** Volumen y precio se aplican por separado para poder explicar cada efecto: el precio no
cambia el coste y el volumen sí. `descomponer` aplica las palancas una a una en un orden fijo; la
suma de los efectos es exactamente el cambio total.

**Fuera de este modelo** (se dice en pantalla): IVA, impuesto por tramos, existencias y retenciones.
"""

import hashlib
import json
from decimal import Decimal, localcontext
from typing import Annotated, Any, Literal

from pydantic import BaseModel, BeforeValidator, ConfigDict, Field, model_validator

from engine.bi_plus import escenarios_financiacion as financiacion
from engine.bi_plus.escenarios_modelo import ModelError, add_months, cents, money

ZERO = Decimal(0)
ONE = Decimal(1)
HUNDRED = Decimal(100)
DAYS_PER_MONTH = Decimal(30)
MODEL_VERSION = "2026-11-28.1"
MAX_HORIZON = 36
# Meses (del calendario) en que se cobra una paga extra, según el número de pagas al año.
EXTRA_PAY_MONTHS: dict[int, frozenset[int]] = {
    12: frozenset(),
    14: frozenset({6, 12}),
    15: frozenset({3, 6, 12}),
}

__all__ = ["ModelError", "Palancas", "Plan", "descomponer", "simular"]


def _no_float(value: Any) -> Any:
    if isinstance(value, float):
        raise ValueError("Los importes y porcentajes se envían como texto, no como número decimal.")
    return value


Money = Annotated[Decimal, BeforeValidator(_no_float), Field(max_digits=15, decimal_places=2)]
Pct = Annotated[Decimal, BeforeValidator(_no_float), Field(max_digits=9, decimal_places=4)]
Qty = Annotated[Decimal, BeforeValidator(_no_float), Field(max_digits=15, decimal_places=4)]
Ident = Annotated[str, Field(pattern=r"^[a-z0-9_]{1,40}$")]


class SalesLine(BaseModel):
    """Una línea de venta (producto, servicio o familia) y lo que cuesta venderla."""

    model_config = ConfigDict(extra="forbid")

    id: Ident
    nombre: str = Field(min_length=1, max_length=80)
    metodo: Literal["importe", "unidades_precio", "serie"]
    importe_mensual: Money | None = Field(default=None, ge=0)
    unidades_mes: Qty | None = Field(default=None, ge=0)
    precio: Money | None = Field(default=None, ge=0)
    serie: list[Money] | None = Field(default=None, max_length=MAX_HORIZON)
    # Crecimiento mensual de lo vendido: el mes 1 es el importe o las unidades indicadas.
    crecimiento_mensual_pct: Pct = Field(default=ZERO, ge=-20, le=30)
    coste_pct: Pct | None = Field(default=None, ge=0, le=300)
    coste_unitario: Money | None = Field(default=None, ge=0)
    proveedor: str | None = Field(default=None, min_length=1, max_length=60)

    @model_validator(mode="after")
    def _coherent(self) -> "SalesLine":
        label = f"La línea de venta «{self.nombre}»"
        need = {
            "importe": (self.importe_mensual is not None, "su importe al mes"),
            "unidades_precio": (
                self.unidades_mes is not None and self.precio is not None,
                "las unidades al mes y el precio",
            ),
            "serie": (self.serie is not None, "su importe de cada mes"),
        }[self.metodo]
        if not need[0]:
            raise ValueError(f"{label} necesita {need[1]}.")
        if self.coste_pct is not None and self.coste_unitario is not None:
            raise ValueError(f"{label} no puede tener coste en porcentaje y coste por unidad.")
        if self.coste_unitario is not None and self.metodo != "unidades_precio":
            raise ValueError(f"{label} solo puede tener coste por unidad si vende unidades.")
        return self


class Position(BaseModel):
    """Un puesto de trabajo. `desde_mes` y `hasta_mes` cuentan meses del plan, empezando en 1."""

    model_config = ConfigDict(extra="forbid")

    id: Ident
    nombre: str = Field(min_length=1, max_length=80)
    personas: int = Field(ge=1, le=1000)
    sueldo_bruto_anual: Money = Field(gt=0, le=Decimal("10000000"))
    pagas: Literal[12, 14, 15] = 12
    coste_empresa_pct: Pct = Field(default=ZERO, ge=0, le=100)
    desde_mes: int = Field(default=1, ge=1, le=MAX_HORIZON)
    hasta_mes: int | None = Field(default=None, ge=1, le=MAX_HORIZON)

    @model_validator(mode="after")
    def _window(self) -> "Position":
        if self.hasta_mes is not None and self.hasta_mes < self.desde_mes:
            raise ValueError(f"El puesto «{self.nombre}» termina antes de empezar.")
        return self


class FixedCost(BaseModel):
    """Un gasto fijo: importe al mes o una serie mes a mes, con su subida anual desde el mes 13."""

    model_config = ConfigDict(extra="forbid")

    id: Ident
    nombre: str = Field(min_length=1, max_length=80)
    importe_mensual: Money | None = Field(default=None, ge=0)
    serie: list[Money] | None = Field(default=None, max_length=MAX_HORIZON)
    subida_anual_pct: Pct = Field(default=ZERO, ge=-50, le=100)
    desde_mes: int = Field(default=1, ge=1, le=MAX_HORIZON)

    @model_validator(mode="after")
    def _one_source(self) -> "FixedCost":
        if (self.importe_mensual is None) == (self.serie is None):
            raise ValueError(
                f"El gasto «{self.nombre}» necesita o un importe al mes o uno para cada mes, "
                "no los dos."
            )
        return self


def _unique(items: list[Any], what: str) -> None:
    seen: set[str] = set()
    for item in items:
        if item.id in seen:
            raise ValueError(f"Hay dos {what} con el identificador «{item.id}».")
        seen.add(item.id)


class Plan(BaseModel):
    """El plan base: lo que el usuario espera, sin palancas."""

    model_config = ConfigDict(extra="forbid")

    anio: int = Field(ge=2000, le=2100)
    mes_inicio: int = Field(ge=1, le=12)
    horizonte: int = Field(default=12, ge=1, le=MAX_HORIZON)
    ventas: list[SalesLine] = Field(default_factory=list, max_length=30)
    puestos: list[Position] = Field(default_factory=list, max_length=40)
    gastos_fijos: list[FixedCost] = Field(default_factory=list, max_length=60)
    dias_cobro: Pct = Field(default=ZERO, ge=0, le=365)
    dias_pago: Pct = Field(default=ZERO, ge=0, le=365)
    caja_inicial: Money = ZERO
    clientes_inicial: Money = Field(default=ZERO, ge=0)
    proveedores_inicial: Money = Field(default=ZERO, ge=0)
    tipo_impuesto_pct: Pct = Field(default=ZERO, ge=0, le=100)
    capex: list[financiacion.CapexItem] = Field(default_factory=list, max_length=10)
    prestamos: list[financiacion.LoanItem] = Field(default_factory=list, max_length=5)

    @model_validator(mode="after")
    def _coherent(self) -> "Plan":
        _unique(self.ventas, "líneas de venta")
        _unique(self.puestos, "puestos")
        _unique(self.gastos_fijos, "gastos fijos")
        for line in self.ventas:
            if line.serie is not None and len(line.serie) != self.horizonte:
                raise ValueError(
                    f"La línea «{line.nombre}» tiene {len(line.serie)} importes y el plan dura "
                    f"{self.horizonte} meses."
                )
        for cost in self.gastos_fijos:
            if cost.serie is not None and len(cost.serie) != self.horizonte:
                raise ValueError(
                    f"El gasto «{cost.nombre}» tiene {len(cost.serie)} importes y el plan dura "
                    f"{self.horizonte} meses."
                )
            if cost.desde_mes > self.horizonte:
                raise ValueError(f"El gasto «{cost.nombre}» empieza después de acabar el plan.")
        for position in self.puestos:
            if position.desde_mes > self.horizonte:
                raise ValueError(
                    f"El puesto «{position.nombre}» empieza después de acabar el plan."
                )
        _inside_horizon(self.capex, self.prestamos, self.horizonte)
        return self


def _inside_horizon(
    capex: list[financiacion.CapexItem], loans: list[financiacion.LoanItem], horizon: int
) -> None:
    for item in capex:
        if item.mes > horizon:
            raise ValueError(
                f"El CAPEX «{item.nombre}» se paga en el mes {item.mes}, fuera de los {horizon} "
                "meses del plan."
            )
    for loan in loans:
        if loan.mes_disposicion > horizon:
            raise ValueError(
                f"El préstamo «{loan.nombre}» se dispone en el mes {loan.mes_disposicion}, fuera "
                f"de los {horizon} meses del plan."
            )


class SupplierRise(BaseModel):
    """Subida (o bajada) de precio de un proveedor desde un mes. Sin proveedor, afecta a todos."""

    model_config = ConfigDict(extra="forbid")

    proveedor: str | None = Field(default=None, min_length=1, max_length=60)
    pct: Pct = Field(ge=-50, le=300)
    desde_mes: int = Field(default=1, ge=1, le=MAX_HORIZON)


class LostSales(BaseModel):
    model_config = ConfigDict(extra="forbid")

    tipo: Literal["perdida_ventas"]
    nombre: str = Field(min_length=1, max_length=80)
    linea: Ident | None = None
    pct: Pct = Field(gt=0, le=100)
    desde_mes: int = Field(ge=1, le=MAX_HORIZON)


class NewPosition(BaseModel):
    model_config = ConfigDict(extra="forbid")

    tipo: Literal["puesto_nuevo"]
    puesto: Position


class PositionEnds(BaseModel):
    model_config = ConfigDict(extra="forbid")

    tipo: Literal["baja_puesto"]
    puesto: Ident
    desde_mes: int = Field(ge=1, le=MAX_HORIZON)


class OneOffCost(BaseModel):
    model_config = ConfigDict(extra="forbid")

    tipo: Literal["gasto_unico"]
    nombre: str = Field(min_length=1, max_length=80)
    importe: Money = Field(gt=0)
    mes: int = Field(ge=1, le=MAX_HORIZON)


class CapexEvent(BaseModel):
    model_config = ConfigDict(extra="forbid")

    tipo: Literal["capex"]
    item: financiacion.CapexItem


class LoanEvent(BaseModel):
    model_config = ConfigDict(extra="forbid")

    tipo: Literal["prestamo"]
    item: financiacion.LoanItem


Event = Annotated[
    LostSales | NewPosition | PositionEnds | OneOffCost | CapexEvent | LoanEvent,
    Field(discriminator="tipo"),
]


class Palancas(BaseModel):
    """Lo que el usuario mueve para probar una decisión. Sin tocar nada, sale el plan."""

    model_config = ConfigDict(extra="forbid")

    volumen_pct: Pct = Field(default=ZERO, ge=-100, le=500)
    precio_pct: Pct = Field(default=ZERO, ge=-100, le=500)
    proveedores: list[SupplierRise] = Field(default_factory=list, max_length=20)
    personal_pct: Pct = Field(default=ZERO, ge=-80, le=200)
    gastos_fijos_pct: Pct = Field(default=ZERO, ge=-80, le=200)
    dias_cobro: Pct | None = Field(default=None, ge=0, le=365)
    dias_pago: Pct | None = Field(default=None, ge=0, le=365)
    sucesos: list[Event] = Field(default_factory=list, max_length=20)


# ----------------------------------------------------------------------------------------- cálculo


def _month_of(plan_month: str) -> int:
    return int(plan_month.split("-")[1])


def _sales_plan(line: SalesLine, t: int) -> tuple[Decimal, Decimal | None]:
    """Ventas del plan en el mes `t` (1 es el primero) y, si vende unidades, las unidades."""
    growth = (ONE + line.crecimiento_mensual_pct / HUNDRED) ** (t - 1)
    # El modelo de la línea ya garantiza que el dato de su método existe.
    if line.metodo == "serie":
        return (line.serie or [])[t - 1], None
    if line.metodo == "importe":
        return cents((line.importe_mensual or ZERO) * growth), None
    units = (line.unidades_mes or ZERO) * growth
    return cents(units * (line.precio or ZERO)), units


def _all_positions(plan: Plan, levers: Palancas) -> list[Position]:
    positions = list(plan.puestos)
    positions += [event.puesto for event in levers.sucesos if isinstance(event, NewPosition)]
    _unique(positions, "puestos")
    return positions


def _position_window(position: Position, levers: Palancas, horizon: int) -> tuple[int, int]:
    end = position.hasta_mes if position.hasta_mes is not None else horizon
    for event in levers.sucesos:
        if isinstance(event, PositionEnds) and event.puesto == position.id:
            end = min(end, event.desde_mes - 1)
    return position.desde_mes, min(end, horizon)


def _event_month(event: Any) -> int | None:
    """Mes en que ocurre un suceso. El CAPEX y el préstamo validan su propio calendario."""
    if isinstance(event, LostSales | PositionEnds):
        return int(event.desde_mes)
    if isinstance(event, OneOffCost):
        return int(event.mes)
    if isinstance(event, NewPosition):
        return int(event.puesto.desde_mes)
    return None


def _check_references(plan: Plan, levers: Palancas) -> None:
    lines = {line.id for line in plan.ventas}
    position_ids = {p.id for p in _all_positions(plan, levers)}
    horizon = plan.horizonte
    for event in levers.sucesos:
        if isinstance(event, LostSales) and event.linea is not None and event.linea not in lines:
            raise ValueError(f"«{event.nombre}» se refiere a una línea de venta que no existe.")
        if isinstance(event, PositionEnds) and event.puesto not in position_ids:
            raise ValueError("Una baja se refiere a un puesto que no existe.")
        month = _event_month(event)
        if month is not None and month > horizon:
            raise ValueError(
                f"Un suceso ocurre en el mes {month}, fuera de los {horizon} meses del plan."
            )
    for rise in levers.proveedores:
        if rise.desde_mes > horizon:
            raise ValueError(
                f"Una subida de proveedor empieza en el mes {rise.desde_mes}, fuera del plan."
            )
    _inside_horizon(
        [e.item for e in levers.sucesos if isinstance(e, CapexEvent)],
        [e.item for e in levers.sucesos if isinstance(e, LoanEvent)],
        horizon,
    )


def simular(plan: Plan, palancas: Palancas | None = None) -> dict[str, Any]:
    """Calcula el plan con las palancas dadas. Lanza `ValueError` si algo no es coherente."""
    levers = palancas or Palancas()
    _check_references(plan, levers)
    with localcontext() as ctx:
        ctx.prec = 50
        return _simulate(plan, levers)


def _simulate(plan: Plan, levers: Palancas) -> dict[str, Any]:
    horizon = plan.horizonte
    months = [add_months(f"{plan.anio:04d}-{plan.mes_inicio:02d}", i) for i in range(horizon)]
    volume = ONE + levers.volumen_pct / HUNDRED
    price = ONE + levers.precio_pct / HUNDRED
    staff_factor = ONE + levers.personal_pct / HUNDRED
    fixed_factor = ONE + levers.gastos_fijos_pct / HUNDRED
    receivable_days = plan.dias_cobro if levers.dias_cobro is None else levers.dias_cobro
    payable_days = plan.dias_pago if levers.dias_pago is None else levers.dias_pago
    losses = [e for e in levers.sucesos if isinstance(e, LostSales)]
    one_offs = [e for e in levers.sucesos if isinstance(e, OneOffCost)]
    capex = [*plan.capex, *(e.item for e in levers.sucesos if isinstance(e, CapexEvent))]
    loans = [*plan.prestamos, *(e.item for e in levers.sucesos if isinstance(e, LoanEvent))]
    capex_plan = financiacion.capex_schedule(capex, horizon)
    loan_plan = financiacion.loans_schedule(loans, horizon)
    positions = _all_positions(plan, levers)
    windows = {p.id: _position_window(p, levers, horizon) for p in positions}
    cumulative = {p.id: ZERO for p in positions}

    rows: dict[str, list[Decimal]] = {
        key: []
        for key in (
            "ventas", "coste_ventas", "personal", "gastos_fijos", "gastos_puntuales",
            "amortizaciones", "financiero", "impuestos", "clientes", "proveedores",
        )
    }  # fmt: skip
    touched_suppliers: set[str] = set()
    for t in range(1, horizon + 1):
        calendar_month = _month_of(months[t - 1])
        sales_total = cost_total = ZERO
        for line in plan.ventas:
            base, units = _sales_plan(line, t)
            loss = ONE
            for event in losses:
                if (event.linea is None or event.linea == line.id) and event.desde_mes <= t:
                    loss *= ONE - event.pct / HUNDRED
            supplier = ONE
            for rise in levers.proveedores:
                if rise.desde_mes <= t and (
                    rise.proveedor is None or rise.proveedor == line.proveedor
                ):
                    supplier *= ONE + rise.pct / HUNDRED
                    if rise.proveedor is not None:
                        touched_suppliers.add(rise.proveedor)
            sales_total += cents(base * loss * volume * price)
            if line.coste_unitario is not None and units is not None:
                cost_total += cents(units * loss * volume * line.coste_unitario * supplier)
            elif line.coste_pct is not None:
                cost_total += cents(base * loss * volume * line.coste_pct / HUNDRED * supplier)
        staff = ZERO
        for position in positions:
            start, end = windows[position.id]
            if start <= t <= end:
                units_paid = ONE + (
                    ONE if calendar_month in EXTRA_PAY_MONTHS[position.pagas] else ZERO
                )
                exact = (
                    position.personas
                    * position.sueldo_bruto_anual
                    * units_paid
                    / position.pagas
                    * (ONE + position.coste_empresa_pct / HUNDRED)
                    * staff_factor
                )
                before = cumulative[position.id]
                cumulative[position.id] = before + exact
                staff += cents(cumulative[position.id]) - cents(before)
        fixed = ZERO
        for cost in plan.gastos_fijos:
            if t >= cost.desde_mes:
                amount = (cost.importe_mensual or ZERO) if cost.serie is None else cost.serie[t - 1]
                step = (ONE + cost.subida_anual_pct / HUNDRED) ** ((t - 1) // 12)
                fixed += cents(amount * step * fixed_factor)
        one_off = sum((e.importe for e in one_offs if e.mes == t), ZERO)
        amortization = capex_plan.amortization[t - 1]
        financial = -(loan_plan.interest[t - 1] + loan_plan.commission[t - 1])
        ebit = sales_total - cost_total - staff - fixed - one_off - amortization
        bai = ebit + financial
        tax = cents(max(bai, ZERO) * plan.tipo_impuesto_pct / HUNDRED)
        for key, value in (
            ("ventas", sales_total), ("coste_ventas", cost_total), ("personal", staff),
            ("gastos_fijos", fixed), ("gastos_puntuales", one_off),
            ("amortizaciones", amortization), ("financiero", financial), ("impuestos", tax),
            ("clientes", cents(sales_total * receivable_days / DAYS_PER_MONTH)),
            ("proveedores", cents(cost_total * payable_days / DAYS_PER_MONTH)),
        ):  # fmt: skip
            rows[key].append(value)

    result = _statements(plan, months, rows, capex_plan, loan_plan)
    unused = sorted(
        {r.proveedor for r in levers.proveedores if r.proveedor is not None} - touched_suppliers
    )
    for name in unused:
        result["alertas"].append(
            {
                "codigo": "proveedor_sin_efecto",
                "texto": f"La subida del proveedor «{name}» no afecta a ninguna línea de venta: "
                "ninguna tiene ese proveedor.",
            }
        )
    result["hash_entradas"] = input_hash(plan, levers)
    return result


def _statements(
    plan: Plan,
    months: list[str],
    rows: dict[str, list[Decimal]],
    capex_plan: financiacion.CapexPlan,
    loan_plan: financiacion.LoanPlan,
) -> dict[str, Any]:
    horizon = plan.horizonte
    pyg: dict[str, list[Decimal]] = {
        k: []
        for k in (
            "ventas", "coste_ventas", "margen_bruto", "personal", "gastos_fijos",
            "gastos_puntuales", "ebitda", "amortizaciones", "ebit", "financiero", "bai",
            "impuestos", "resultado",
        )
    }  # fmt: skip
    cash: dict[str, list[Decimal]] = {
        k: []
        for k in (
            "caja_inicial", "cobros", "pagos_compras", "pagos_personal", "pagos_gastos",
            "impuestos", "intereses_y_comisiones", "inversion", "disposicion_prestamos",
            "devolucion_principal", "flujo", "caja_final", "flujo_indirecto",
        )
    }  # fmt: skip
    receivable_before = plan.clientes_inicial
    payable_before = plan.proveedores_inicial
    balance = plan.caja_inicial
    for i in range(horizon):
        sales, cost = rows["ventas"][i], rows["coste_ventas"][i]
        margin = sales - cost
        ebitda = (
            margin - rows["personal"][i] - rows["gastos_fijos"][i] - rows["gastos_puntuales"][i]
        )
        ebit = ebitda - rows["amortizaciones"][i]
        bai = ebit + rows["financiero"][i]
        result = bai - rows["impuestos"][i]
        for key, value in (
            ("ventas", sales), ("coste_ventas", cost), ("margen_bruto", margin),
            ("personal", rows["personal"][i]), ("gastos_fijos", rows["gastos_fijos"][i]),
            ("gastos_puntuales", rows["gastos_puntuales"][i]), ("ebitda", ebitda),
            ("amortizaciones", rows["amortizaciones"][i]), ("ebit", ebit),
            ("financiero", rows["financiero"][i]), ("bai", bai),
            ("impuestos", rows["impuestos"][i]), ("resultado", result),
        ):  # fmt: skip
            pyg[key].append(value)

        receivable, payable = rows["clientes"][i], rows["proveedores"][i]
        collections = sales + receivable_before - receivable
        purchases_paid = cost + payable_before - payable
        paid_expenses = rows["gastos_fijos"][i] + rows["gastos_puntuales"][i]
        interest = loan_plan.interest[i] + loan_plan.commission[i]
        flow = (
            collections - purchases_paid - rows["personal"][i] - paid_expenses
            - rows["impuestos"][i] - interest - capex_plan.payments[i]
            + loan_plan.disbursement[i] - loan_plan.principal[i]
        )  # fmt: skip
        indirect = (
            result + rows["amortizaciones"][i]
            - (receivable - receivable_before) + (payable - payable_before)
            - capex_plan.payments[i] + loan_plan.disbursement[i] - loan_plan.principal[i]
        )  # fmt: skip
        if flow != indirect:
            raise ModelError(
                f"La caja no cuadra en {months[i]}: directa {flow} e indirecta {indirect}."
            )
        for key, value in (
            ("caja_inicial", balance), ("cobros", collections), ("pagos_compras", purchases_paid),
            ("pagos_personal", rows["personal"][i]), ("pagos_gastos", paid_expenses),
            ("impuestos", rows["impuestos"][i]), ("intereses_y_comisiones", interest),
            ("inversion", capex_plan.payments[i]),
            ("disposicion_prestamos", loan_plan.disbursement[i]),
            ("devolucion_principal", loan_plan.principal[i]), ("flujo", flow),
            ("caja_final", balance + flow), ("flujo_indirecto", indirect),
        ):  # fmt: skip
            cash[key].append(value)
        balance += flow
        receivable_before, payable_before = receivable, payable

    alerts: list[dict[str, str]] = []
    deficit = [months[i] for i in range(horizon) if cash["caja_final"][i] < 0]
    if deficit:
        alerts.append(
            {
                "codigo": "deficit_de_caja",
                "texto": f"La caja queda en negativo a partir de {deficit[0]}: es un déficit que "
                "habría que financiar. El simulador no lo cubre con deuda ficticia.",
            }
        )
    return {
        "version_modelo": MODEL_VERSION,
        "meses": months,
        "pyg": {k: [money(v) for v in values] for k, values in pyg.items()},
        "pyg_totales": {k: money(sum(values, ZERO)) for k, values in pyg.items()},
        "caja": {k: [money(v) for v in values] for k, values in cash.items()},
        "indicadores": _indicators(plan, months, pyg, cash, deficit),
        "alertas": alerts,
    }


def _indicators(
    plan: Plan,
    months: list[str],
    pyg: dict[str, list[Decimal]],
    cash: dict[str, list[Decimal]],
    deficit: list[str],
) -> dict[str, Any]:
    horizon = plan.horizonte
    sales_total = sum(pyg["ventas"], ZERO)
    margin_total = sum(pyg["margen_bruto"], ZERO)
    lowest = min(range(horizon), key=lambda i: (cash["caja_final"][i], i))
    structure = (sum(pyg["personal"], ZERO) + sum(pyg["gastos_fijos"], ZERO)) / Decimal(horizon)
    average_sales = sales_total / Decimal(horizon)
    equilibrium: dict[str, Any]
    if sales_total <= 0:
        equilibrium = {"evaluable": False, "motivo": "El plan no tiene ventas."}
    elif margin_total <= 0:
        equilibrium = {
            "evaluable": False,
            "motivo": "Las ventas no cubren ni su propio coste: no hay margen con el que "
            "pagar la estructura.",
        }
    else:
        rate = margin_total / sales_total
        needed = structure / rate
        equilibrium = {
            "evaluable": True,
            "ventas_mensuales_necesarias": money(needed),
            "ventas_mensuales_medias": money(average_sales),
            "margen_de_seguridad": money(average_sales - needed),
            "margen_bruto_pct": money(rate * HUNDRED),
            "estructura_mensual": money(structure),
        }
    return {
        "ventas_total": money(sales_total),
        "ebitda_total": money(sum(pyg["ebitda"], ZERO)),
        "resultado_total": money(sum(pyg["resultado"], ZERO)),
        "margen_bruto_pct": money(margin_total / sales_total * HUNDRED)
        if sales_total > 0
        else None,
        "caja_inicial": money(plan.caja_inicial),
        "caja_final": money(cash["caja_final"][-1]),
        "caja_minima": {"importe": money(cash["caja_final"][lowest]), "mes": months[lowest]},
        "meses_en_deficit": deficit,
        "punto_de_equilibrio": equilibrium,
    }


def input_hash(plan: Plan, levers: Palancas) -> str:
    """Huella de las entradas y de la versión del modelo: mismas entradas, misma huella."""
    payload = {
        "modelo": MODEL_VERSION,
        "plan": plan.model_dump(mode="json"),
        "palancas": levers.model_dump(mode="json"),
    }
    text = json.dumps(payload, sort_keys=True, separators=(",", ":"), ensure_ascii=False)
    return hashlib.sha256(text.encode()).hexdigest()


# ------------------------------------------------------------------------------- descomposición

_LEVER_ORDER = (
    "volumen, precio, proveedores, personal, gastos fijos, sucesos (en su orden), cobro y pago"
)


def descomponer(plan: Plan, palancas: Palancas) -> dict[str, Any]:
    """Qué aporta cada palanca al resultado y a la caja final, del plan al escenario.

    Las palancas se aplican una a una en un orden fijo (`_LEVER_ORDER`) y cada efecto es el cambio
    que produce sobre lo acumulado hasta entonces, así que incluye su interacción con las
    anteriores y la
    suma es **exactamente** el cambio total. Una palanca sin tocar no aparece.
    """
    steps: list[tuple[str, str, Palancas]] = []
    current = Palancas()

    def push(code: str, label: str, **change: Any) -> None:
        nonlocal current
        current = current.model_copy(update=change)
        steps.append((code, label, current))

    if palancas.volumen_pct != 0:
        push("volumen", "Volumen de ventas", volumen_pct=palancas.volumen_pct)
    if palancas.precio_pct != 0:
        push("precio", "Precio de venta", precio_pct=palancas.precio_pct)
    for rise in palancas.proveedores:
        target = (
            f"del proveedor «{rise.proveedor}»" if rise.proveedor else "de todos los proveedores"
        )
        push(
            f"proveedor_{len(current.proveedores) + 1}",
            f"Precio {target} desde el mes {rise.desde_mes}",
            proveedores=[*current.proveedores, rise],
        )
    if palancas.personal_pct != 0:
        push("personal", "Coste de personal", personal_pct=palancas.personal_pct)
    if palancas.gastos_fijos_pct != 0:
        push("gastos_fijos", "Gastos fijos", gastos_fijos_pct=palancas.gastos_fijos_pct)
    for event in palancas.sucesos:
        push(
            f"suceso_{len(current.sucesos) + 1}",
            _event_label(event),
            sucesos=[*current.sucesos, event],
        )
    if palancas.dias_cobro is not None:
        push("dias_cobro", "Días de cobro", dias_cobro=palancas.dias_cobro)
    if palancas.dias_pago is not None:
        push("dias_pago", "Días de pago", dias_pago=palancas.dias_pago)

    base = simular(plan)
    previous = base
    effects: list[dict[str, str]] = []
    for code, label, state in steps:
        now = simular(plan, state)
        effects.append(
            {
                "palanca": code,
                "etiqueta": label,
                "efecto_resultado": money(
                    Decimal(now["indicadores"]["resultado_total"])
                    - Decimal(previous["indicadores"]["resultado_total"])
                ),
                "efecto_caja_final": money(
                    Decimal(now["indicadores"]["caja_final"])
                    - Decimal(previous["indicadores"]["caja_final"])
                ),
            }
        )
        previous = now
    total = {
        "resultado": money(
            Decimal(previous["indicadores"]["resultado_total"])
            - Decimal(base["indicadores"]["resultado_total"])
        ),
        "caja_final": money(
            Decimal(previous["indicadores"]["caja_final"])
            - Decimal(base["indicadores"]["caja_final"])
        ),
    }
    if sum((Decimal(e["efecto_resultado"]) for e in effects), ZERO) != Decimal(total["resultado"]):
        raise ModelError("La descomposición no suma el cambio total del resultado.")
    if sum((Decimal(e["efecto_caja_final"]) for e in effects), ZERO) != Decimal(
        total["caja_final"]
    ):
        raise ModelError("La descomposición no suma el cambio total de la caja final.")
    return {"orden": _LEVER_ORDER, "efectos": effects, "total": total}


def _event_label(event: Any) -> str:
    if isinstance(event, LostSales):
        return event.nombre
    if isinstance(event, NewPosition):
        return f"Contratar: {event.puesto.nombre}"
    if isinstance(event, PositionEnds):
        return f"Baja del puesto desde el mes {event.desde_mes}"
    if isinstance(event, OneOffCost):
        return f"Gasto puntual: {event.nombre}"
    if isinstance(event, CapexEvent):
        return f"Inversión: {event.item.nombre}"
    return f"Préstamo: {event.item.nombre}"
