"""Plantilla `weekly_liquidity` (I05): tesorería a 13 semanas de una empresa.

Responde a «¿cuándo podría faltar dinero?» con dos cantidades distintas, porque no es lo mismo
necesitar pagar que querer conservar un colchón:

- **Caja antes de financiación**: caja utilizable (saldo de bancos menos caja restringida) más
  los cobros y menos los pagos previstos de cada semana, sin usar ninguna línea de crédito.
- **Holgura**: esa caja, más la línea de crédito elegible aún sin disponer, menos la reserva
  operativa. Su mínimo en las 13 semanas es el «menor colchón» (D08).

El calendario de cobros y pagos es el mismo de «Previsiones» (`engine.forecast.treasury`, escenario
esperado), limitado a la empresa. El escenario adverso es ese calendario con un conjunto de
supuestos aplicado: mover un cobro o un pago, entero o en parte, a otra fecha. Mover no cambia el
total: las dos series acaban con la misma caja salvo que algo salga del horizonte.

La parte de cálculo (`project`, `apply_moves`, `summarize`) es pura y en `Decimal`.
"""

import uuid
from collections.abc import Callable
from dataclasses import dataclass, replace
from datetime import date, timedelta
from decimal import Decimal
from typing import Any

from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import select, text
from sqlalchemy.orm import Session

from engine.af2 import liquidez
from engine.af2.ejecuciones import RunError
from engine.af2.paquete import Chart, Evidence, Fact, Limit, Point, Result, Series
from engine.af2.plantillas import Context
from engine.forecast.treasury import OpenItem, TreasuryForecast, expected_date
from engine.metrics.catalog import get_catalog
from engine.models import Af2AssumptionSet

ZERO = Decimal(0)
WEEKS = 13
MAX_EVIDENCE = 40
INCOMING = ("cobros", "cobros_recurrentes")
SCENARIO_LABELS = {"base": "Base", "downside": "Adverso"}


@dataclass(frozen=True)
class Flow:
    """Un cobro (importe positivo) o un pago (negativo) situado en un día."""

    clave: str
    fecha: date
    importe: Decimal
    concepto: str = ""
    tipo: str = ""
    estimado: bool = False
    factura_id: int | None = None
    contacto: str | None = None


@dataclass(frozen=True)
class Move:
    """Supuesto: una partida, entera o en parte, pasa a otra fecha por el mismo importe."""

    clave: str
    a_fecha: date
    # Importe que se mueve, en positivo. Sin él, la partida entera.
    importe: Decimal | None = None


@dataclass(frozen=True)
class Week:
    numero: int
    desde: date
    hasta: date
    neto: Decimal
    # Caja utilizable al final de la semana, antes de usar ninguna línea.
    caja: Decimal
    linea: Decimal | None
    reserva: Decimal | None
    # Caja más línea sin disponer menos reserva. `None` si no hay reserva registrada.
    holgura: Decimal | None


# Para una fecha: (línea elegible sin disponer, reserva, caja restringida) vigentes ese día.
LiquidityAt = Callable[[date], tuple[Decimal | None, Decimal | None, Decimal]]


def week_of(day: date, corte: date) -> int:
    """Semana (desde 1) en la que cae un día. La semana 1 empieza al día siguiente del corte."""
    return max(0, (day - corte).days - 1) // 7 + 1


def apply_moves(flows: list[Flow], moves: list[Move]) -> tuple[list[Flow], list[str]]:
    """Aplica los supuestos en orden. Devuelve el calendario nuevo y las claves que ya no valen.

    Un supuesto caduca si su partida ya no está en el calendario (la factura se cobró o se
    anuló) o si pide mover más de lo que queda: no se aplica y se avisa, no se inventa nada.
    """
    result = list(flows)
    expired: list[str] = []
    for move in moves:
        index = next((i for i, flow in enumerate(result) if flow.clave == move.clave), None)
        if index is None:
            expired.append(move.clave)
            continue
        flow = result[index]
        size = abs(flow.importe)
        amount = size if move.importe is None else move.importe
        if amount <= 0 or amount > size:
            expired.append(move.clave)
            continue
        sign = 1 if flow.importe >= 0 else -1
        moved = replace(flow, fecha=move.a_fecha, importe=sign * amount)
        if amount == size:
            result[index] = moved
        else:
            result[index] = replace(flow, importe=sign * (size - amount))
            result.append(moved)
    return result, expired


def project(opening: Decimal, flows: list[Flow], corte: date, at: LiquidityAt) -> list[Week]:
    """Saldo semana a semana durante 13 semanas. Lo que cae más allá no se cuenta."""
    net = [ZERO] * WEEKS
    for flow in flows:
        number = week_of(flow.fecha, corte)
        if number <= WEEKS:
            net[number - 1] += flow.importe
    weeks: list[Week] = []
    balance = opening
    for number in range(1, WEEKS + 1):
        start = corte + timedelta(days=7 * (number - 1) + 1)
        end = corte + timedelta(days=7 * number)
        balance += net[number - 1]
        line, reserve, restricted = at(end)
        cash = balance - restricted
        headroom = None if reserve is None else cash + (line or ZERO) - reserve
        weeks.append(Week(number, start, end, net[number - 1], cash, line, reserve, headroom))
    return weeks


@dataclass(frozen=True)
class Summary:
    caja_final: Decimal
    caja_min: Decimal
    caja_min_semana: int
    primera_caja_negativa: int | None
    semanas_caja_negativa: int
    holgura_min: Decimal | None
    holgura_min_semana: int | None
    primera_bajo_reserva: int | None
    semanas_bajo_reserva: int | None
    # Primera semana, tras caer bajo la reserva, en la que se vuelve a cubrir.
    recuperacion: int | None


def summarize(weeks: list[Week]) -> Summary:
    lowest = min(weeks, key=lambda week: (week.caja, week.numero))
    negative = [week.numero for week in weeks if week.caja < 0]
    known = [week for week in weeks if week.holgura is not None]
    tight = min(known, key=lambda week: (week.holgura, week.numero), default=None)
    below = [week.numero for week in known if week.holgura is not None and week.holgura < 0]
    recovery = next(
        (
            week.numero
            for week in known
            if below and week.numero > below[0] and week.holgura is not None and week.holgura >= 0
        ),
        None,
    )
    return Summary(
        caja_final=weeks[-1].caja,
        caja_min=lowest.caja,
        caja_min_semana=lowest.numero,
        primera_caja_negativa=negative[0] if negative else None,
        semanas_caja_negativa=len(negative),
        holgura_min=tight.holgura if tight else None,
        holgura_min_semana=tight.numero if tight else None,
        primera_bajo_reserva=below[0] if below else None,
        semanas_bajo_reserva=len(below) if known else None,
        recuperacion=recovery,
    )


# ------------------------------------------------------------------------------- supuestos


class MoveIn(BaseModel):
    """Un supuesto tal como se guarda. El importe, como texto decimal."""

    model_config = ConfigDict(extra="forbid")
    tipo: str = Field(default="mover", pattern="^mover$")
    clave: str = Field(min_length=3, max_length=120, pattern=r"^[a-z_]+:[A-Za-z0-9:._-]+$")
    a_fecha: date
    importe: str | None = Field(default=None, pattern=r"^\d{1,15}(\.\d{1,2})?$")

    def to_move(self) -> Move:
        amount = None if self.importe is None else Decimal(self.importe)
        return Move(self.clave, self.a_fecha, amount)


class AssumptionError(ValueError):
    def __init__(self, message: str, status: int = 422) -> None:
        super().__init__(message)
        self.status = status


def _set_json(row: Af2AssumptionSet) -> dict[str, Any]:
    return {
        "id": row.id,
        "empresa_id": row.empresa_id,
        "nombre": row.nombre,
        "version": row.version,
        "origen_id": row.origen_id,
        "supuestos": row.supuestos,
        "etiqueta": version_label(row),
        "creado": row.created_at.isoformat(),
    }


def version_label(row: Af2AssumptionSet) -> str:
    """Identificador legible de una versión de supuestos, para el paquete y la consulta fija."""
    return f"supuestos-{row.id}-v{row.version}"


def create_set(
    db: Session,
    tenant: uuid.UUID,
    empresa: int,
    name: str,
    moves: list[MoveIn],
    origin: int | None,
    user: uuid.UUID | None,
) -> dict[str, Any]:
    """Guarda un conjunto de supuestos. Con `origin`, es una versión nueva de ese conjunto.

    Un conjunto guardado no se modifica: editarlo es crear otra versión que apunta a la anterior.
    """
    version = 1
    if origin is not None:
        previous = get_set(db, tenant, empresa, origin)
        version = previous.version + 1
    row = Af2AssumptionSet(
        tenant_id=tenant,
        empresa_id=empresa,
        nombre=name.strip(),
        version=version,
        origen_id=origin,
        supuestos=[move.model_dump(mode="json", exclude_none=True) for move in moves],
        user_id=user,
    )
    db.add(row)
    db.flush()
    db.refresh(row)
    return _set_json(row)


def get_set(db: Session, tenant: uuid.UUID, empresa: int, set_id: int) -> Af2AssumptionSet:
    row = db.execute(
        select(Af2AssumptionSet).where(
            Af2AssumptionSet.tenant_id == tenant,
            Af2AssumptionSet.empresa_id == empresa,
            Af2AssumptionSet.id == set_id,
        )
    ).scalar_one_or_none()
    if row is None:
        raise AssumptionError("Ese conjunto de supuestos no existe para esta empresa.", 404)
    return row


def list_sets(db: Session, tenant: uuid.UUID, empresa: int) -> list[dict[str, Any]]:
    rows = db.execute(
        select(Af2AssumptionSet)
        .where(Af2AssumptionSet.tenant_id == tenant, Af2AssumptionSet.empresa_id == empresa)
        .order_by(Af2AssumptionSet.id.desc())
        .limit(100)
    ).scalars()
    return [_set_json(row) for row in rows]


# ------------------------------------------------------------------------------- plantilla


class Params(BaseModel):
    model_config = ConfigDict(extra="forbid")
    # Conjunto de supuestos del escenario adverso. Sin él, solo el escenario base.
    supuestos: int | None = Field(default=None, gt=0)


def flow_key(item: OpenItem) -> str:
    if item.invoice_id is not None:
        return f"factura:{item.invoice_id}"
    return f"{item.kind}:{item.due.isoformat()}:{item.contact_id or 0}"


def _has_cash_accounts(db: Session, tenant: uuid.UUID, empresa: int, corte: date) -> bool:
    """¿Hay algún apunte en cuentas de caja y bancos de esta empresa hasta el corte?"""
    return bool(
        db.execute(
            text(
                "SELECT EXISTS (SELECT 1 FROM mart.fact_asientos f"
                "  JOIN account_lines al ON al.tenant_id = f.tenant_id"
                "   AND al.cuenta_id = f.cuenta_id AND al.linea = 'tesoreria'"
                " WHERE f.tenant_id = :t AND f.empresa_id = :e AND f.fecha <= :c)"
            ),
            {"t": tenant, "e": empresa, "c": corte},
        ).scalar()
    )


def _flows(forecast: TreasuryForecast) -> tuple[list[Flow], int]:
    """Calendario base: cada partida en el día en que se espera, con el signo de la caja."""
    calendar = forecast.gather()
    flows: list[Flow] = []
    for item in calendar.items:
        incoming = item.kind in INCOMING
        delays = calendar.customers if incoming else calendar.suppliers
        when = expected_date(item, "esperado", delays, forecast.today)
        if when is None:
            continue
        flows.append(
            Flow(
                clave=flow_key(item),
                fecha=when,
                importe=item.amount if incoming else -item.amount,
                concepto=item.concept,
                tipo=item.kind,
                estimado=item.recurring or item.kind in ("nominas", "impuestos"),
                factura_id=item.invoice_id,
                contacto=item.contact,
            )
        )
    return flows, calendar.customers.invoices


def _scenario_facts(key: str, weeks: list[Week], evidence: tuple[str, ...]) -> list[Fact]:
    label = SCENARIO_LABELS[key].lower()
    summary = summarize(weeks)
    by_number = {week.numero: week for week in weeks}

    def week_fact(fact_id: str, text_: str, number: int) -> Fact:
        return Fact(fact_id, text_, Decimal(number), "semanas", "estimado", by_number[number].hasta)

    facts = [
        Fact(f"{key}_caja_final", f"Caja al final de las 13 semanas ({label})",
             summary.caja_final, "moneda", "estimado", weeks[-1].hasta, evidencias=evidence),
        Fact(f"{key}_caja_min", f"Mínimo de caja antes de financiación ({label})",
             summary.caja_min, "moneda", "estimado", by_number[summary.caja_min_semana].hasta,
             evidencias=evidence),
        week_fact(f"{key}_caja_argmin", f"Semana del mínimo de caja ({label})",
                  summary.caja_min_semana),
        Fact(f"{key}_semanas_caja_negativa", f"Semanas con caja negativa ({label})",
             Decimal(summary.semanas_caja_negativa), "semanas", "estimado"),
        Fact(f"{key}_min", f"Menor colchón sobre la reserva ({label})", summary.holgura_min,
             "moneda", "estimado",
             by_number[summary.holgura_min_semana].hasta if summary.holgura_min_semana else None,
             evidencias=evidence),
    ]  # fmt: skip
    if summary.primera_caja_negativa is not None:
        facts.append(
            week_fact(f"{key}_primera_caja_negativa",
                      f"Primera semana con caja negativa antes de financiación ({label})",
                      summary.primera_caja_negativa)
        )  # fmt: skip
    if summary.holgura_min is None or summary.holgura_min_semana is None:
        return facts
    facts.append(
        week_fact(f"{key}_argmin", f"Semana del menor colchón ({label})",
                  summary.holgura_min_semana)
    )  # fmt: skip
    facts.append(
        Fact(f"{key}_semanas_bajo_reserva", f"Semanas por debajo de la reserva ({label})",
             Decimal(summary.semanas_bajo_reserva or 0), "semanas", "estimado")
    )  # fmt: skip
    facts.append(
        Fact(f"{key}_brecha", f"Importe que falta para conservar la reserva ({label})",
             max(ZERO, -summary.holgura_min), "moneda", "estimado", evidencias=evidence)
    )  # fmt: skip
    if summary.primera_bajo_reserva is not None:
        facts.append(
            week_fact(f"{key}_primera_bajo_reserva",
                      f"Primera semana por debajo de la reserva ({label})",
                      summary.primera_bajo_reserva)
        )  # fmt: skip
    if summary.recuperacion is not None:
        facts.append(
            week_fact(f"{key}_recuperacion",
                      f"Semana en que se recupera la reserva ({label})", summary.recuperacion)
        )  # fmt: skip
    return facts


def _series(key: str, weeks: list[Week], with_headroom: bool) -> list[Series]:
    label = SCENARIO_LABELS[key]

    def points(values: list[Decimal | None]) -> tuple[Point, ...]:
        return tuple(
            Point(week.hasta.isoformat(), value, "previsto", f"Semana {week.numero}")
            for week, value in zip(weeks, values, strict=True)
        )

    series = [
        Series(f"caja_{key}", f"Caja antes de financiación ({label.lower()})", "semana",
               "Semana", "moneda", points([week.caja for week in weeks]), key)
    ]  # fmt: skip
    if with_headroom:
        series.append(
            Series(f"holgura_{key}", f"Colchón sobre la reserva ({label.lower()})", "semana",
                   "Semana", "moneda", points([week.holgura for week in weeks]), key)
        )  # fmt: skip
    return series


def weekly_liquidity(context: Context) -> Result:
    params = Params.model_validate(context.parametros.model_dump())
    db, tenant, empresa, corte = context.db, context.tenant, context.empresa_id, context.corte
    forecast = TreasuryForecast(db, tenant, get_catalog(), today=corte, company=empresa)
    items = liquidez.active_items(db, tenant, empresa)

    def at(day: date) -> tuple[Decimal | None, Decimal | None, Decimal]:
        current = liquidez.resolve(items, day)
        return current.lineas_disponible, current.reserva, current.restringida

    now = liquidez.resolve(items, corte)
    limits: list[Limit] = []
    evidence: list[Evidence] = [
        Evidence("saldo_bancos", "consulta", "Saldo contable de caja y bancos al corte",
                 {"metrica": "tesoreria", "fecha": corte.isoformat()})
    ]  # fmt: skip
    if now.reserva_id is not None:
        evidence.append(Evidence("reserva", "configuracion", "Reserva operativa registrada",
                                 {"liquidez_id": now.reserva_id}))  # fmt: skip
    for line in now.lineas:
        evidence.append(Evidence(f"linea_{line.id}", "configuracion", line.nombre,
                                 {"liquidez_id": line.id, "elegible": line.elegible}))  # fmt: skip
    for item in now.restringidas:
        evidence.append(Evidence(f"restringida_{item.id}", "configuracion", item.nombre,
                                 {"liquidez_id": item.id}))  # fmt: skip
    line_refs = tuple(f"linea_{line.id}" for line in now.lineas)
    reserve_refs = ("reserva",) if now.reserva_id is not None else ()

    if not _has_cash_accounts(db, tenant, empresa, corte):
        facts = [Fact("caja_utilizable", "Caja utilizable al corte", None, "moneda", fecha=corte)]
        return Result(
            hechos=tuple(facts),
            evidencias=tuple(evidence),
            limitaciones=(Limit("sin_saldo_inicial", ("caja_utilizable",)),),
            fuentes=("Odoo: apuntes publicados de caja y bancos",),
        )

    opening = forecast.opening_balance()
    usable = opening - now.restringida
    line_now = now.lineas_disponible or ZERO
    available = None if now.reserva is None else usable + line_now - now.reserva
    facts = [
        Fact("saldo_bancos", "Saldo contable de caja y bancos", opening, "moneda", fecha=corte,
             evidencias=("saldo_bancos",)),
        Fact("caja_restringida", "Caja restringida", now.restringida, "moneda", fecha=corte,
             evidencias=tuple(f"restringida_{item.id}" for item in now.restringidas)),
        Fact("caja_utilizable", "Caja utilizable al corte", usable, "moneda", fecha=corte,
             evidencias=("saldo_bancos",)),
        Fact("linea_disponible", "Línea de crédito disponible", now.lineas_disponible, "moneda",
             fecha=corte, evidencias=line_refs),
        Fact("reserva", "Reserva operativa", now.reserva, "moneda", fecha=corte,
             evidencias=reserve_refs),
        Fact("liquidez_disponible", "Liquidez disponible (caja utilizable más línea)",
             usable + (now.lineas_disponible or ZERO), "moneda", fecha=corte,
             evidencias=("saldo_bancos", *line_refs)),
        Fact("holgura_hoy", "Colchón sobre la reserva al corte", available, "moneda",
             fecha=corte, evidencias=("saldo_bancos", *line_refs, *reserve_refs)),
    ]  # fmt: skip

    base_flows, reconciled = _flows(forecast)
    horizon = [flow for flow in base_flows if week_of(flow.fecha, corte) <= WEEKS]
    evidence.append(
        Evidence("calendario", "consulta", "Cobros y pagos previstos en las 13 semanas",
                 {"partidas": len(horizon), "facturas_conciliadas": reconciled})
    )  # fmt: skip
    seen = {item.id for item in evidence}
    for flow in sorted(horizon, key=lambda item: (-abs(item.importe), item.clave))[:MAX_EVIDENCE]:
        evidence_id = ("partida_" + "".join(c if c.isalnum() else "_" for c in flow.clave))[:60]
        evidence_id = evidence_id.lower()
        if evidence_id in seen:
            continue
        seen.add(evidence_id)
        evidence.append(
            Evidence(
                evidence_id,
                "documento" if flow.factura_id is not None else "supuesto",
                flow.concepto or flow.tipo,
                {
                    "clave": flow.clave,
                    "tipo": flow.tipo,
                    "factura_id": flow.factura_id,
                    "contacto": flow.contacto,
                    "fecha": flow.fecha.isoformat(),
                    "semana": week_of(flow.fecha, corte),
                    "importe": format(flow.importe.quantize(Decimal("0.01")), "f"),
                    "estimado": flow.estimado,
                },
            )
        )

    scenarios: dict[str, list[Week]] = {"base": project(opening, base_flows, corte, at)}
    supuestos_version: str | None = None
    if params.supuestos is not None:
        try:
            chosen = get_set(db, tenant, empresa, params.supuestos)
        except AssumptionError as error:
            raise RunError(str(error), error.status) from error
        supuestos_version = version_label(chosen)
        moves = [MoveIn.model_validate(item).to_move() for item in chosen.supuestos]
        moved, expired = apply_moves(base_flows, moves)
        evidence.append(Evidence("supuestos", "supuesto", chosen.nombre,
                                 {"supuestos_id": chosen.id, "version": chosen.version,
                                  "supuestos": chosen.supuestos}))  # fmt: skip
        scenarios["downside"] = project(opening, moved, corte, at)
        for key in expired:
            limits.append(Limit("supuesto_caducado", ("caja_downside",), key))

    with_headroom = now.reserva is not None or any(
        week.reserva is not None for week in scenarios["base"]
    )
    series: list[Series] = []
    for key, weeks in scenarios.items():
        refs = ("saldo_bancos", "calendario", *(("supuestos",) if key == "downside" else ()))
        facts.extend(_scenario_facts(key, weeks, refs))
        series.extend(_series(key, weeks, with_headroom))

    charts = [
        Chart("cash_by_week", "lineas", "Caja prevista antes de financiación",
              tuple(f"caja_{key}" for key in scenarios), ZERO, "Caja a cero")
    ]  # fmt: skip
    pending = [f"{key}_min" for key in scenarios]
    if with_headroom:
        charts.insert(
            0,
            Chart("headroom_by_week", "lineas", "Colchón semanal sobre la reserva",
                  tuple(f"holgura_{key}" for key in scenarios), ZERO,
                  "Reserva operativa cubierta"),
        )  # fmt: skip
    else:
        limits.append(Limit("sin_reserva_operativa", ("reserva", "holgura_hoy", *pending)))
    if now.lineas_disponible is None:
        affected = ("linea_disponible", *(pending if with_headroom else ()))
        limits.append(Limit("sin_lineas_de_credito", affected))
    return Result(
        hechos=tuple(facts),
        series=tuple(series),
        graficas=tuple(charts),
        evidencias=tuple(evidence),
        limitaciones=tuple(limits),
        fuentes=(
            "Odoo: saldo contable de caja y bancos",
            "Odoo: facturas pendientes por vencimiento y retraso medio de cada contacto",
            "Estimado: nóminas, facturas habituales e IVA trimestral",
            "Sentidiño BI: reserva, líneas de crédito y caja restringida (Ajustes → Liquidez)",
        ),
        supuestos_version=supuestos_version,
        conciliacion="no_medida",
    )
