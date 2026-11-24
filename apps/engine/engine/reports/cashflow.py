"""Informe de flujo de caja libre.

Reúne en una sola respuesta lo que la pantalla necesita: indicadores, el puente del EBITDA a
la variación de caja, la evolución mensual, el circulante, la proyección por escenarios y las
decisiones que sugieren las cifras. Todos los números salen de métricas del catálogo.
"""

import uuid
from dataclasses import dataclass
from datetime import date, timedelta
from decimal import Decimal
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import text
from sqlalchemy.orm import Session

from engine.db import limit_statement_time
from engine.metrics.catalog import Catalog
from engine.metrics.evaluator import Evaluator, Scope
from engine.metrics.periods import Period, add_months, buckets, comparison_period, month_end
from engine.metrics.query import PeriodIn, _data_status, _text
from engine.reports.projection import (
    HORIZON_MONTHS,
    Assumptions,
    Baseline,
    Scenario,
    scenarios,
)

ZERO = Decimal(0)
REFERENCE_MONTHS = 3
HISTORY_MONTHS = 12
FAR_FUTURE = date(2999, 12, 31)

Severity = Literal["critica", "aviso", "oportunidad", "positiva"]


class CashflowIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    periodo: PeriodIn
    empresas: list[int] = Field(default_factory=list, max_length=100)
    supuestos: Assumptions = Field(default_factory=Assumptions)


@dataclass
class Decision:
    id: str
    severidad: Severity
    titulo: str
    detalle: str
    accion: str
    # Cifras que provocan la recomendación: [{etiqueta, valor, unidad}]
    cifras: list[dict[str, str | None]]

    def to_dict(self) -> dict[str, Any]:
        return self.__dict__


def _money(label: str, value: Decimal | None) -> dict[str, str | None]:
    return {"etiqueta": label, "valor": _text(value), "unidad": "moneda"}


def _number(label: str, value: Decimal | None, unit: str) -> dict[str, str | None]:
    return {"etiqueta": label, "valor": _text(value), "unidad": unit}


class CashflowReport:
    def __init__(
        self, db: Session, tenant_id: uuid.UUID, catalog: Catalog, request: CashflowIn
    ) -> None:
        self.db = db
        self.tenant_id = tenant_id
        self.catalog = catalog
        self.request = request
        self.evaluator = Evaluator(db, tenant_id, catalog)
        self.period = Period(request.periodo.desde, request.periodo.hasta)
        self.filters: tuple[tuple[str, tuple[Any, ...]], ...] = (
            (("empresa", tuple(request.empresas)),) if request.empresas else ()
        )

    # --- Acceso a métricas ----------------------------------------------------------------

    def value(self, metric: str, period: Period) -> Decimal | None:
        scope = Scope(period, filters=self.filters)
        return self.evaluator.evaluate(metric, scope).get((None, ()), ZERO)

    def series(self, metric: str, period: Period) -> dict[date, Decimal | None]:
        scope = Scope(period, filters=self.filters, granularity="mes")
        values = self.evaluator.evaluate(metric, scope)
        return {
            b.start.replace(day=1): values.get((b.start.replace(day=1), ()), ZERO)
            for b in buckets(period, "mes")
        }

    def breakdown(self, metric: str, dimension: str) -> list[tuple[Any, str, Decimal]]:
        scope = Scope(self.period, dimensions=(dimension,), filters=self.filters)
        rows = [
            (dims[0], self.evaluator.labels[dimension].get(dims[0], "Sin asignar"), value)
            for (_bucket, dims), value in self.evaluator.evaluate(metric, scope).items()
            if value is not None
        ]
        return sorted(rows, key=lambda row: row[2], reverse=True)

    # --- Fechas de referencia -------------------------------------------------------------

    def data_bounds(self) -> tuple[date, date] | None:
        """Primer y último día con apuntes contabilizados."""
        clause = ""
        params: dict[str, Any] = {"t": self.tenant_id}
        if self.request.empresas:
            names = []
            for index, company in enumerate(self.request.empresas):
                params[f"c{index}"] = company
                names.append(f":c{index}")
            clause = f" AND empresa_id IN ({', '.join(names)})"
        row = self.db.execute(
            text(
                f"SELECT min(fecha), max(fecha) FROM mart.fact_asientos WHERE tenant_id = :t{clause}"  # noqa: S608
            ),
            params,
        ).one()
        return (row[0], row[1]) if row[0] else None

    def reference_period(self, bounds: tuple[date, date]) -> Period:
        """Últimos meses completos con datos: el ritmo actual del negocio."""
        first, last = bounds
        today = date.today()
        end = month_end(last)
        if end > today and last.replace(day=1) > first.replace(day=1):
            # El mes en curso está a medias: distorsionaría la media.
            end = last.replace(day=1) - timedelta(days=1)
        start = max(first.replace(day=1), add_months(end.replace(day=1), -(REFERENCE_MONTHS - 1)))
        return Period(start, end)

    # --- Secciones ------------------------------------------------------------------------

    def kpis(self, previous: Period) -> list[dict[str, Any]]:
        result = []
        for metric_id in (
            "flujo_caja_libre",
            "flujo_caja_operativo",
            "ebitda",
            "conversion_caja",
            "variacion_tesoreria",
            "inversiones",
        ):
            metric = self.catalog.metric(metric_id)
            current, before = self.value(metric_id, self.period), self.value(metric_id, previous)
            if metric_id == "conversion_caja":
                # Con EBITDA nulo o negativo el porcentaje no significa nada: mejor no darlo.
                if (self.value("ebitda", self.period) or ZERO) <= 0:
                    current = None
                if (self.value("ebitda", previous) or ZERO) <= 0:
                    before = None
            difference = current - before if current is not None and before is not None else None
            result.append(
                {
                    "id": metric_id,
                    "nombre": metric.nombre,
                    "descripcion": metric.descripcion,
                    "unidad": metric.unidad,
                    "sentido": metric.sentido,
                    "valor": _text(current),
                    "anterior": _text(before),
                    "variacion": _text(difference),
                    "variacion_pct": _text(difference / abs(before) * 100)
                    if difference is not None and before
                    else None,
                }
            )
        return result

    def bridge(self) -> dict[str, Any]:
        """Del EBITDA a la variación de caja. Cada paso suma o resta caja."""
        p = self.period

        def value(metric: str) -> Decimal:
            return self.value(metric, p) or ZERO

        def change(line: str) -> Decimal:
            scope = Scope(p, dimensions=("linea",), filters=self.filters)
            values = self.evaluator.evaluate("variacion_circulante", scope)
            return -(values.get((None, (line,)), ZERO) or ZERO)

        steps: list[dict[str, Any]] = [
            {"id": "ebitda", "nombre": "EBITDA", "tipo": "inicio", "valor": value("ebitda")},
            {
                "id": "impuestos",
                "nombre": "Impuesto sobre beneficios",
                "tipo": "paso",
                "valor": -value("impuesto_beneficios"),
            },
            {
                "id": "otros_resultados",
                "nombre": "Otros resultados",
                "tipo": "paso",
                "valor": value("otros_resultados"),
            },
            {"id": "clientes", "nombre": "Clientes", "tipo": "paso", "valor": change("clientes")},
            {
                "id": "existencias",
                "nombre": "Existencias",
                "tipo": "paso",
                "valor": change("existencias"),
            },
            {
                "id": "proveedores",
                "nombre": "Proveedores",
                "tipo": "paso",
                "valor": change("proveedores"),
            },
            {
                "id": "otro_circulante",
                "nombre": "Impuestos y otros saldos corrientes",
                "tipo": "paso",
                "valor": change("otros_activo_corriente") + change("pasivo_corriente"),
            },
            {
                "id": "flujo_caja_operativo",
                "nombre": "Flujo de caja operativo",
                "tipo": "subtotal",
                "valor": value("flujo_caja_operativo"),
            },
            {
                "id": "inversiones",
                "nombre": "Inversiones",
                "tipo": "paso",
                "valor": -value("inversiones"),
            },
            {
                "id": "flujo_caja_libre",
                "nombre": "Flujo de caja libre",
                "tipo": "subtotal",
                "valor": value("flujo_caja_libre"),
            },
            {
                "id": "financiero",
                "nombre": "Resultado financiero",
                "tipo": "paso",
                "valor": value("resultado_financiero"),
            },
            {
                "id": "financiacion",
                "nombre": "Financiación neta",
                "tipo": "paso",
                "valor": value("financiacion_neta"),
            },
        ]
        unexplained = value("caja_sin_clasificar")
        if unexplained != 0:
            steps.append(
                {
                    "id": "sin_clasificar",
                    "nombre": "Sin clasificar",
                    "tipo": "paso",
                    "valor": unexplained,
                }
            )
        steps.append(
            {
                "id": "variacion_tesoreria",
                "nombre": "Variación de caja",
                "tipo": "total",
                "valor": value("variacion_tesoreria"),
            }
        )
        # Los pasos sin importe no aportan nada al gráfico.
        steps = [s for s in steps if s["tipo"] != "paso" or s["valor"] != 0]
        return {
            "pasos": [{**s, "valor": _text(s["valor"])} for s in steps],
            "cuadra": unexplained == 0,
            "caja_inicial": _text(
                self.value("tesoreria", Period(date(1900, 1, 1), p.start - timedelta(days=1)))
            ),
            "caja_final": _text(self.value("tesoreria", p)),
        }

    def evolution(self, last_data: date) -> list[dict[str, Any]]:
        # Nunca más allá del último mes con apuntes: un mes futuro saldría como un falso cero.
        end = min(month_end(self.period.end), month_end(last_data))
        window = Period(add_months(end.replace(day=1), -(HISTORY_MONTHS - 1)), end)
        if self.period.months > HISTORY_MONTHS and self.period.month_aligned:
            window = Period(self.period.start, max(end, month_end(self.period.start)))
        metrics = (
            "ebitda", "flujo_caja_operativo", "inversiones", "flujo_caja_libre", "tesoreria",
            "clientes", "proveedores", "ingresos",
        )  # fmt: skip
        data = {metric: self.series(metric, window) for metric in metrics}
        return [
            {"mes": month.isoformat(), **{metric: _text(data[metric][month]) for metric in metrics}}
            for month in data["ebitda"]
        ]

    def working_capital(self) -> dict[str, Any]:
        def aging(metric: str) -> list[dict[str, Any]]:
            rows = sorted(self.breakdown(metric, "antiguedad"), key=lambda row: str(row[0]))
            return [{"id": key, "nombre": name, "valor": _text(value)} for key, name, value in rows]

        def top(metric: str, dimension: str) -> list[dict[str, Any]]:
            rows = [r for r in self.breakdown(metric, dimension) if r[2] != 0][:8]
            return [{"id": key, "nombre": name, "valor": _text(value)} for key, name, value in rows]

        return {
            "periodo_medio_cobro": _text(self.value("periodo_medio_cobro", self.period)),
            "periodo_medio_pago": _text(self.value("periodo_medio_pago", self.period)),
            "pendiente_cobro": _text(self.value("pendiente_cobro", self.period)),
            "pendiente_pago": _text(self.value("pendiente_pago", self.period)),
            "antiguedad_cobro": aging("pendiente_cobro"),
            "antiguedad_pago": aging("pendiente_pago"),
            "mayores_deudores": top("pendiente_cobro", "cliente"),
        }

    def baseline(self, reference: Period) -> Baseline:
        months = Decimal(reference.months)

        def average(metric: str) -> Decimal:
            return (self.value(metric, reference) or ZERO) / months

        balance_at = Period(date(1900, 1, 1), reference.end)
        revenue = average("ingresos") + average("otros_ingresos")
        external = average("otros_gastos_explotacion")
        return Baseline(
            start=add_months(reference.end.replace(day=1), 1),
            cash=self.value("tesoreria", balance_at) or ZERO,
            receivables=self.value("clientes", balance_at) or ZERO,
            payables=self.value("proveedores", balance_at) or ZERO,
            monthly_revenue=revenue,
            monthly_cost_of_sales=average("coste_ventas"),
            monthly_overheads=average("gastos_personal") + external,
            monthly_external_overheads=external,
            monthly_capex=max(ZERO, average("inversiones")),
            collection_days=self.value("periodo_medio_cobro", reference),
            payment_days=self.value("periodo_medio_pago", reference),
        )

    # --- Decisiones -------------------------------------------------------------------------

    def decisions(
        self,
        base: Baseline,
        projected: list[Scenario],
        reference: Period,
        bridge: dict[str, Any],
        working_capital: dict[str, Any],
    ) -> list[Decision]:
        result: list[Decision] = []
        by_id = {scenario.id: scenario for scenario in projected}
        expected, prudent = by_id["esperado"], by_id["prudente"]
        months = Decimal(reference.months)
        monthly_fcf = (self.value("flujo_caja_libre", reference) or ZERO) / months
        ebitda = self.value("ebitda", self.period) or ZERO
        fcf = self.value("flujo_caja_libre", self.period) or ZERO
        runway = base.cash / -monthly_fcf if monthly_fcf < 0 and base.cash > 0 else None

        # 1. Autonomía de caja.
        if monthly_fcf < 0:
            if base.cash <= 0:
                result.append(Decision(
                    "sin_caja", "critica", "No hay caja disponible",
                    "El saldo de caja y bancos es cero o negativo y la actividad sigue consumiendo caja cada mes.",
                    "Asegura financiación inmediata y retrasa todos los pagos que no sean críticos.",
                    [_money("Caja", base.cash), _money("Consumo mensual medio", -monthly_fcf)],
                ))  # fmt: skip
            elif runway is not None and runway < 6:
                result.append(Decision(
                    "autonomia", "critica" if runway < 3 else "aviso",
                    f"Quedan {runway:.1f} meses de caja al ritmo actual".replace(".", ","),
                    f"En los últimos {reference.months} meses la actividad ha consumido de media esa cantidad al mes. "
                    "Sin cambios, la caja se agota en ese plazo.",
                    "Decide ya entre reducir el consumo mensual, acelerar cobros o cerrar financiación; "
                    "con menos de seis meses de margen, las opciones se encarecen.",
                    [_money("Caja", base.cash), _money("Consumo mensual medio", -monthly_fcf),
                     _number("Autonomía", runway, "meses")],
                ))  # fmt: skip
        elif monthly_fcf > 0:
            result.append(Decision(
                "genera_caja", "positiva", "La actividad genera caja",
                f"En los últimos {reference.months} meses el flujo de caja libre medio ha sido positivo.",
                "Decide el destino del excedente: colchón de tesorería, reducir deuda o invertir en crecimiento.",
                [_money("Flujo de caja libre mensual medio", monthly_fcf), _money("Caja", base.cash)],
            ))  # fmt: skip

        # 2. Ruptura de caja en la proyección.
        if expected.shortfall_month:
            result.append(Decision(
                "ruptura_esperada", "critica",
                "La proyección esperada se queda sin caja",
                "Con los supuestos actuales, el saldo de caja pasa a negativo dentro del horizonte de doce meses.",
                "Calcula con el simulador cuánta financiación o qué recorte de gasto evita la ruptura, "
                "y negócialo antes de necesitarlo.",
                [{"etiqueta": "Mes de ruptura", "valor": expected.shortfall_month.isoformat(), "unidad": "mes"},
                 _money("Caja mínima proyectada", expected.lowest.cash)],
            ))  # fmt: skip
        elif prudent.shortfall_month:
            result.append(Decision(
                "ruptura_prudente", "aviso",
                "En el escenario prudente la caja no aguanta",
                "Si las ventas flojean y los clientes pagan más tarde, el saldo de caja pasa a negativo.",
                "Contrata una línea de crédito mientras no la necesitas y fija un saldo mínimo de seguridad.",
                [{"etiqueta": "Mes de ruptura", "valor": prudent.shortfall_month.isoformat(), "unidad": "mes"},
                 _money("Caja mínima en el escenario prudente", prudent.lowest.cash)],
            ))  # fmt: skip

        # 3. Punto de equilibrio.
        break_even = base.break_even_revenue
        if break_even is not None and base.monthly_revenue < break_even:
            result.append(Decision(
                "punto_equilibrio", "aviso", "Los ingresos no cubren la estructura",
                "El margen bruto de los ingresos actuales no alcanza para pagar el personal y los gastos generales.",
                "Hay dos palancas: subir ingresos hasta el punto de equilibrio o ajustar la estructura. "
                "Prueba ambas en el simulador.",
                [_money("Ingresos mensuales actuales", base.monthly_revenue),
                 _money("Ingresos mensuales de equilibrio", break_even),
                 _money("Falta cada mes", break_even - base.monthly_revenue)],
            ))  # fmt: skip

        # 4. El beneficio no se convierte en caja.
        if ebitda > 0 and fcf < ebitda / 2:
            steps = {s["id"]: Decimal(s["valor"]) for s in bridge["pasos"]}
            absorbers = {
                "clientes": "el aumento del saldo de clientes",
                "existencias": "el aumento de existencias",
                "inversiones": "las inversiones",
                "otro_circulante": "impuestos y otros saldos corrientes",
                "proveedores": "la reducción del saldo de proveedores",
            }
            worst = min(absorbers, key=lambda key: steps.get(key, ZERO))
            if steps.get(worst, ZERO) < 0:
                result.append(Decision(
                    "conversion", "aviso", "El beneficio no se está convirtiendo en caja",
                    f"Menos de la mitad del EBITDA del periodo ha llegado a caja. Lo que más absorbe es {absorbers[worst]}.",
                    "Revisa esa partida: es dinero ganado que todavía no está disponible.",
                    [_money("EBITDA", ebitda), _money("Flujo de caja libre", fcf),
                     _money(absorbers[worst].capitalize(), steps[worst])],
                ))  # fmt: skip

        # 5. Cobros vencidos.
        outstanding = Decimal(working_capital["pendiente_cobro"] or 0)
        overdue = sum(
            (
                Decimal(row["valor"])
                for row in working_capital["antiguedad_cobro"]
                if row["id"] != "0_no_vencido"
            ),
            ZERO,
        )
        if outstanding > 0 and overdue / outstanding >= Decimal("0.2"):
            debtor = (
                working_capital["mayores_deudores"][0]
                if working_capital["mayores_deudores"]
                else None
            )
            figures = [_money("Vencido", overdue), _money("Pendiente de cobro", outstanding),
                       _number("Vencido sobre el total", overdue / outstanding * 100, "porcentaje")]  # fmt: skip
            if debtor:
                figures.append(
                    _money(f"Mayor deudor: {debtor['nombre']}", Decimal(debtor["valor"]))
                )
            result.append(Decision(
                "cobros_vencidos", "critica" if overdue / outstanding >= Decimal("0.4") else "aviso",
                "Hay cobros vencidos sin recuperar",
                "Una parte relevante de lo que deben los clientes ya ha pasado su fecha de vencimiento.",
                "Reclama por orden de importe, empezando por el mayor deudor. Es la forma más barata de conseguir caja.",
                figures,
            ))  # fmt: skip

        # 6. Días de cobro frente a días de pago.
        dso, dpo = base.collection_days, base.payment_days
        if (
            dso is not None
            and dso > 45
            and (dpo is None or dso > dpo + 15)
            and base.monthly_revenue > 0
        ):
            freed = base.monthly_revenue / 30 * 10
            result.append(Decision(
                "plazo_cobro", "oportunidad", "Cobrar diez días antes liberaría caja",
                "Se tarda más en cobrar a los clientes que en pagar a los proveedores: la empresa financia a sus clientes.",
                "Revisa condiciones de pago, anticipa la facturación y valora el descuento por pronto pago o el factoring.",
                [_number("Días de cobro", dso, "dias"), _number("Días de pago", dpo, "dias"),
                 _money("Caja liberada con 10 días menos", freed)],
            ))  # fmt: skip

        # 7. La caja no queda explicada: aviso de calidad del dato.
        if not bridge["cuadra"]:
            result.append(Decision(
                "sin_clasificar", "aviso", "Parte de la variación de caja no queda explicada",
                "Hay movimientos que no pertenecen a ninguna línea de informe, o asientos de cierre de ejercicio.",
                "Revisa en Plan de cuentas las cuentas sin asignar.",
                [_money("Sin clasificar", next(Decimal(s["valor"]) for s in bridge["pasos"] if s["id"] == "sin_clasificar"))],
            ))  # fmt: skip

        order = {"critica": 0, "aviso": 1, "oportunidad": 2, "positiva": 3}
        return sorted(result, key=lambda d: order[d.severidad])

    # --- Informe ----------------------------------------------------------------------------

    def build(self) -> dict[str, Any]:
        limit_statement_time(self.db)
        last_sync, reliable = _data_status(self.db, self.tenant_id)
        fiscal = int(
            self.db.execute(
                text("SELECT fiscal_year_start_month FROM tenants WHERE id = :t"),
                {"t": self.tenant_id},
            ).scalar_one_or_none()
            or 1
        )
        previous = comparison_period(self.period, "periodo_anterior", fiscal)
        bounds = self.data_bounds()
        meta: dict[str, Any] = {
            "periodo": self.period.to_dict(),
            "periodo_anterior": previous.to_dict(),
            "ultima_sincronizacion": last_sync,
            "fiable": reliable,
            "con_datos": bounds is not None,
            "datos": {"desde": bounds[0].isoformat(), "hasta": bounds[1].isoformat()}
            if bounds
            else None,
            "empresas": [
                {"id": row[0], "nombre": row[1], "moneda": row[2]}
                for row in self.db.execute(
                    text(
                        "SELECT empresa_id, nombre, moneda FROM mart.dim_empresa "
                        "WHERE tenant_id = :t ORDER BY nombre"
                    ),
                    {"t": self.tenant_id},
                )
            ],
        }
        if bounds is None:
            return {"metadatos": meta}

        reference = self.reference_period(bounds)
        base = self.baseline(reference)
        projected = scenarios(base, self.request.supuestos)
        bridge = self.bridge()
        working_capital = self.working_capital()
        monthly_fcf = (self.value("flujo_caja_libre", reference) or ZERO) / Decimal(
            reference.months
        )
        current_cash = self.value("tesoreria", Period(date(1900, 1, 1), FAR_FUTURE)) or ZERO
        runway = current_cash / -monthly_fcf if monthly_fcf < 0 and current_cash > 0 else None

        meta.update(
            periodo_referencia=reference.to_dict(),
            meses_de_historia=Period(bounds[0].replace(day=1), month_end(bounds[1])).months,
            consultas=len(self.evaluator.queries),
        )
        return {
            "metadatos": meta,
            "indicadores": self.kpis(previous),
            "caja": {
                "actual": _text(current_cash),
                "flujo_caja_libre_mensual": _text(monthly_fcf),
                # None si la actividad genera caja: no hay fecha de agotamiento.
                "autonomia_meses": _text(runway),
                "punto_equilibrio_mensual": _text(base.break_even_revenue),
                "ingresos_mensuales": _text(base.monthly_revenue),
            },
            "puente": bridge,
            "evolucion": self.evolution(bounds[1]),
            "circulante": working_capital,
            "proyeccion": {
                "horizonte_meses": HORIZON_MONTHS,
                "base": {
                    "caja": _text(base.cash),
                    "ingresos_mensuales": _text(base.monthly_revenue),
                    "margen_bruto_pct": _text(
                        base.gross_margin * 100 if base.gross_margin is not None else None
                    ),
                    "gastos_mensuales": _text(base.monthly_overheads),
                    "inversiones_mensuales": _text(base.monthly_capex),
                    "dias_cobro": _text(base.collection_days),
                    "dias_pago": _text(base.payment_days),
                },
                "supuestos": self.request.supuestos.model_dump(mode="json"),
                "escenarios": [
                    {
                        "id": s.id,
                        "nombre": s.name,
                        "descripcion": s.description,
                        "caja_final": _text(s.final_cash),
                        "caja_minima": _text(s.lowest.cash),
                        "mes_caja_minima": s.lowest.month.isoformat(),
                        "mes_ruptura": s.shortfall_month.isoformat() if s.shortfall_month else None,
                        "meses": [
                            {
                                "mes": p.month.isoformat(),
                                "ingresos": _text(p.revenue),
                                "ebitda": _text(p.ebitda),
                                "flujo_caja_libre": _text(p.free_cash_flow),
                                "caja": _text(p.cash),
                            }
                            for p in s.points
                        ],
                    }
                    for s in projected
                ],
            },
            "decisiones": [
                d.to_dict()
                for d in self.decisions(base, projected, reference, bridge, working_capital)
            ],
        }
