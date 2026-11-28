"""Del plan al presupuesto (SIM-8a): aprobar, congelar y medir las desviaciones frente al real.

Un plan con datos de una empresa de Odoo se **aprueba como presupuesto**: se guarda una copia
congelada (el plan y lo que simulaba mes a mes) y el plan deja de poder editarse. A partir de ahí,
cada mes cerrado se compara con **lo real del libro publicado** (nunca Odoo en vivo), por bloque, y
se dice en lenguaje llano; y se calcula una **previsión actualizada**: lo real hasta el último mes
cerrado y el presupuesto para el resto.

Reglas (de `CLAUDE.md` y del diseño):

- **Todo es `Decimal`** y sale del motor: la web solo da formato (regla 3).
- **Se mide contra la copia congelada**, no contra el plan ni contra una simulación nueva: un
  presupuesto aprobado no cambia de cifras aunque cambie la versión del modelo.
- **Lo real es lo mismo que el informe de Pérdidas y Ganancias**: se lee con la misma función que
  construye el punto de partida (`real_by_month`) y se prueba que cuadra al céntimo con el libro.
- **Solo el dueño aprueba**; quien ve el plan compartido ve su presupuesto y sus desviaciones, y
  para quien no lo ve o desde otro cliente **no existe (404)**.
- **Un periodo, un presupuesto** por empresa: dos presupuestos que se solapan harían ambiguo contra
  cuál se mide.
- Se comparan los cuatro bloques que el simulador recoge (ventas, coste de ventas, personal y
  gastos) y los dos que salen de ellos (margen bruto y resultado de explotación antes de
  amortizaciones). No entran las amortizaciones, los intereses, el impuesto ni la caja: el real de
  esos bloques no se lee del libro con la misma regla que el plan, y se dice.
"""

import json
import uuid
from datetime import date
from decimal import ROUND_HALF_EVEN, Decimal
from typing import Any

from sqlalchemy import text
from sqlalchemy.orm import Session

from engine.bi_plus.escenarios_modelo import add_months, money
from engine.simulador import contenido, planes
from engine.simulador.laboratorio import SIMULATION_LABEL
from engine.simulador.modelo import ZERO, Palancas, input_hash, simular
from engine.simulador.planes import Conflict, SimError
from engine.simulador.punto_partida import real_by_month

NBSP = "\N{NO-BREAK SPACE}"
MONTHS = [
    "enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre",
    "octubre", "noviembre", "diciembre",
]  # fmt: skip
# Bloque -> (etiqueta, sentido): con +1 más es mejor (ventas, margen); con -1, menos (costes).
BLOCKS: list[tuple[str, str, int]] = [
    ("ventas", "Ventas", 1),
    ("coste_ventas", "Coste de ventas", -1),
    ("margen_bruto", "Margen bruto", 1),
    ("personal", "Personal", -1),
    ("gastos", "Gastos fijos", -1),
    ("ebitda", "Resultado de explotación antes de amortizaciones", 1),
]
NOT_COMPARED = (
    "No se comparan las amortizaciones, los intereses, el impuesto ni la caja: el real de esos "
    "conceptos no se lee del libro con la misma regla que el plan."
)


# ------------------------------------------------------------------------------------- formato


def _eur(value: Decimal) -> str:
    q = value.quantize(Decimal("0.01"), ROUND_HALF_EVEN)
    whole, fraction = f"{abs(q):.2f}".split(".")
    grouped = f"{int(whole):,}".replace(",", ".")
    return f"{'-' if q < 0 else ''}{grouped},{fraction}{NBSP}€"


def _pct(value: Decimal) -> str:
    return f"{abs(value).quantize(Decimal('0.1'), ROUND_HALF_EVEN)}".replace(".", ",") + f"{NBSP}%"


def _label(month: str) -> str:
    return f"{MONTHS[int(month[5:]) - 1]} de {month[:4]}"


def _month_range(month: str) -> tuple[date, date]:
    first = date(int(month[:4]), int(month[5:]), 1)
    following = add_months(month, 1)
    return first, date(int(following[:4]), int(following[5:]), 1).replace(day=1) - date.resolution


# ------------------------------------------------------------------------------------- aprobar


def _plan_months(anio: int, mes: int, horizon: int) -> list[str]:
    return [add_months(f"{anio:04d}-{mes:02d}", i) for i in range(horizon)]


def _overlap(db: Session, tenant: uuid.UUID, company: int, plan_id: int, months: list[str]) -> int:
    first = int(months[0][:4]) * 12 + int(months[0][5:]) - 1
    last = first + len(months) - 1
    return int(
        db.execute(
            text(
                "SELECT count(*) FROM sim_budgets WHERE tenant_id = :t AND empresa = :c "
                "AND plan_id <> :p AND (anio * 12 + mes_inicio - 1) <= :last "
                "AND (anio * 12 + mes_inicio - 1 + horizonte - 1) >= :first"
            ),
            {"t": tenant, "c": company, "p": plan_id, "first": first, "last": last},
        ).scalar_one()
    )


def approve(db: Session, tenant: uuid.UUID, plan_id: int, user: uuid.UUID) -> dict[str, Any]:
    """Congela el plan como presupuesto. Solo su dueño; el plan debe tener contenido y partir de una
    empresa de Odoo, y no solaparse con otro presupuesto de esa empresa."""
    _, estado = planes._owned(db, tenant, plan_id, user)
    if estado == "presupuesto":
        raise Conflict("Este plan ya está aprobado como presupuesto.")
    plan, company, _horizon = contenido.saved_plan(db, tenant, plan_id, user)
    if company is None:
        raise SimError(
            "Para aprobarlo como presupuesto el plan tiene que partir de una empresa de Odoo: sin "
            "ella no hay datos reales con los que compararlo."
        )
    try:
        result = simular(plan)
    except ValueError as error:
        raise SimError(str(error)) from error
    months = _plan_months(plan.anio, plan.mes_inicio, plan.horizonte)
    if _overlap(db, tenant, company, plan_id, months):
        raise Conflict(
            "Ya hay otro presupuesto aprobado de esta empresa que se solapa con este periodo. "
            "Un periodo solo puede tener un presupuesto."
        )
    frozen = {
        "version_modelo": result["version_modelo"],
        "meses": result["meses"],
        "pyg": result["pyg"],
        "pyg_totales": result["pyg_totales"],
    }
    db.execute(
        text(
            "INSERT INTO sim_budgets (tenant_id, plan_id, approved_by, empresa, anio, mes_inicio, "
            "horizonte, plan, resultado, huella) VALUES (:t, :p, :u, :c, :a, :m, :h, "
            "CAST(:pl AS jsonb), CAST(:r AS jsonb), :hu)"
        ),
        {
            "t": tenant,
            "p": plan_id,
            "u": user,
            "c": company,
            "a": plan.anio,
            "m": plan.mes_inicio,
            "h": plan.horizonte,
            "pl": json.dumps(plan.model_dump(mode="json", exclude_none=True)),
            "r": json.dumps(frozen),
            "hu": input_hash(plan, Palancas()),
        },
    )
    db.execute(
        text(
            "UPDATE sim_plans SET estado = 'presupuesto', revision = revision + 1, "
            "updated_at = now() WHERE tenant_id = :t AND id = :id"
        ),
        {"t": tenant, "id": plan_id},
    )
    planes._event(
        db, tenant, plan_id, user, "aprobado", {"empresa": company, "meses": plan.horizonte}
    )
    return get_budget(db, tenant, plan_id, user)


# ------------------------------------------------------------------------------------ leer


def _row(db: Session, tenant: uuid.UUID, plan_id: int) -> Any:
    return db.execute(
        text(
            "SELECT b.empresa, b.anio, b.mes_inicio, b.horizonte, b.resultado, b.approved_at, "
            "u.name, c.name FROM sim_budgets b "
            "LEFT JOIN users u ON u.tenant_id = b.tenant_id AND u.id = b.approved_by "
            "LEFT JOIN raw.res_company c ON c.tenant_id = b.tenant_id AND c.odoo_id = b.empresa "
            "WHERE b.tenant_id = :t AND b.plan_id = :p"
        ),
        {"t": tenant, "p": plan_id},
    ).one_or_none()


def get_budget(db: Session, tenant: uuid.UUID, plan_id: int, user: uuid.UUID) -> dict[str, Any]:
    """El presupuesto congelado de un plan visible, o `aprobado: false` si aún no lo es."""
    contenido._header(db, tenant, plan_id, user)  # si no lo ve, no existe
    row = _row(db, tenant, plan_id)
    if row is None:
        return {"aprobado": False, "etiqueta": SIMULATION_LABEL}
    frozen = row[4]
    return {
        "aprobado": True,
        "etiqueta": SIMULATION_LABEL,
        "aprobado_en": row[5].isoformat(),
        "aprobado_por": row[6],
        "empresa": {"id": int(row[0]), "nombre": row[7]},
        "periodo": {"anio": row[1], "mes_inicio": row[2], "horizonte": row[3]},
        "meses": frozen["meses"],
        "mensual": frozen["pyg"],
        "totales": frozen["pyg_totales"],
    }


# ------------------------------------------------------------------------------- desviaciones


def _budget_months(frozen: dict[str, Any]) -> dict[str, dict[str, Decimal]]:
    """Las cuatro partidas del presupuesto congelado, por mes, y lo que sale de ellas."""
    pyg = frozen["pyg"]
    out: dict[str, dict[str, Decimal]] = {}
    for i, month in enumerate(frozen["meses"]):
        out[month] = _derive(
            Decimal(pyg["ventas"][i]),
            Decimal(pyg["coste_ventas"][i]),
            Decimal(pyg["personal"][i]),
            Decimal(pyg["gastos_fijos"][i]) + Decimal(pyg["gastos_puntuales"][i]),
        )
    return out


def _derive(sales: Decimal, cost: Decimal, staff: Decimal, expenses: Decimal) -> dict[str, Decimal]:
    margin = sales - cost
    return {
        "ventas": sales,
        "coste_ventas": cost,
        "margen_bruto": margin,
        "personal": staff,
        "gastos": expenses,
        "ebitda": margin - staff - expenses,
    }


def _real_months(
    real: dict[str, dict[str, Decimal]], months: list[str]
) -> dict[str, dict[str, Decimal]]:
    def at(line: str, month: str) -> Decimal:
        return real.get(line, {}).get(month, ZERO)

    return {
        month: _derive(
            at("ingresos", month),
            at("coste_ventas", month),
            at("personal", month),
            at("otros_gastos_explotacion", month),
        )
        for month in months
    }


def _gap(budget: Decimal, real: Decimal, sense: int) -> dict[str, Any]:
    deviation = real - budget
    favorable = None if deviation == 0 else (deviation > 0) == (sense > 0)
    return {
        "presupuesto": money(budget),
        "real": money(real),
        "desviacion": money(deviation),
        "desviacion_pct": money(deviation / abs(budget) * 100) if budget != 0 else None,
        "favorable": favorable,
    }


def _sentence(label: str, sense: int, budget: Decimal, real: Decimal) -> str:
    deviation = real - budget
    if deviation == 0:
        return f"{label}: llevas {_eur(real)}, justo lo presupuestado."
    where = "por encima" if deviation > 0 else "por debajo"
    pct = f" ({_pct(deviation / abs(budget) * 100)})" if budget != 0 else ""
    verdict = "a tu favor" if (deviation > 0) == (sense > 0) else "en tu contra"
    return (
        f"{label}: llevas {_eur(real)} y el presupuesto era {_eur(budget)}: "
        f"{_eur(abs(deviation))} {where}{pct}, {verdict}."
    )


def _sentences(
    closed: list[str],
    total_months: int,
    budget: dict[str, dict[str, Decimal]],
    real: dict[str, dict[str, Decimal]],
) -> list[str]:
    totals = {
        key: (
            sum((budget[m][key] for m in closed), ZERO),
            sum((real[m][key] for m in closed), ZERO),
        )
        for key, _, _ in BLOCKS
    }
    out = [
        f"Hasta {_label(closed[-1])} han terminado {len(closed)} de {total_months} meses del "
        "presupuesto."
    ]
    out += [_sentence(label, sense, *totals[key]) for key, label, sense in BLOCKS]
    if len(closed) > 1:
        worst = max(closed, key=lambda m: abs(real[m]["ebitda"] - budget[m]["ebitda"]))
        gap = real[worst]["ebitda"] - budget[worst]["ebitda"]
        if gap != 0:
            out.append(
                f"El mes que más se desvió fue {_label(worst)}: el resultado de explotación "
                f"fue {_eur(abs(gap))} {'por encima' if gap > 0 else 'por debajo'} de lo "
                "presupuestado."
            )
    return out


def desviaciones(
    db: Session,
    tenant: uuid.UUID,
    plan_id: int,
    user: uuid.UUID,
    cut: date | None,
    today: date,
) -> dict[str, Any]:
    """Cada mes cerrado frente al presupuesto, por bloque, y la previsión actualizada."""
    contenido._header(db, tenant, plan_id, user)  # si no lo ve, no existe
    row = _row(db, tenant, plan_id)
    if row is None:
        raise SimError("Solo un plan aprobado como presupuesto tiene desviaciones.")
    if cut is None:
        cut = today.replace(day=1) - date.resolution
    if _month_range(f"{cut.year:04d}-{cut.month:02d}")[1] != cut:
        raise SimError("La fecha de corte tiene que ser el último día de un mes.")
    if cut > today:
        raise SimError("La fecha de corte no puede ser futura.")
    company, frozen = int(row[0]), row[4]
    months: list[str] = list(frozen["meses"])
    closed = [m for m in months if _month_range(m)[1] <= cut]
    budget = _budget_months(frozen)
    base: dict[str, Any] = {
        "etiqueta": SIMULATION_LABEL,
        "plan_id": plan_id,
        "empresa": {"id": company, "nombre": row[7]},
        "corte": cut.isoformat(),
        "meses_totales": len(months),
        "meses_cerrados": len(closed),
        "ultimo_mes_cerrado": closed[-1] if closed else None,
        "no_se_compara": NOT_COMPARED,
    }
    if not closed:
        return {
            **base,
            "sin_datos": True,
            "motivo": (
                f"Todavía no ha terminado ningún mes del presupuesto (el primero es "
                f"{_label(months[0])}) a la fecha de corte {cut.isoformat()}."
            ),
            "bloques": [],
            "frases": [],
            "avisos": [],
            "prevision_actualizada": None,
        }
    real = _real_months(real_by_month(db, tenant, company, _month_range(closed[0])[0], cut), closed)
    warnings = [
        f"Odoo no tiene apuntes publicados de {_label(m)}: se enseña como cero real. Si ese mes ya "
        "está cerrado, sincroniza los datos."
        for m in closed
        if all(v == 0 for v in real[m].values())
    ]
    blocks = []
    for key, label, sense in BLOCKS:
        monthly = [{"mes": m, **_gap(budget[m][key], real[m][key], sense)} for m in closed]
        accumulated = _gap(
            sum((budget[m][key] for m in closed), ZERO),
            sum((real[m][key] for m in closed), ZERO),
            sense,
        )
        blocks.append(
            {
                "clave": key,
                "etiqueta": label,
                "sentido": "mas_es_mejor" if sense > 0 else "menos_es_mejor",
                "meses": monthly,
                "acumulado": accumulated,
            }
        )
    return {
        **base,
        "sin_datos": False,
        "motivo": None,
        "bloques": blocks,
        "frases": _sentences(closed, len(months), budget, real),
        "avisos": warnings,
        "prevision_actualizada": _forecast(months, closed, budget, real),
    }


def _forecast(
    months: list[str],
    closed: list[str],
    budget: dict[str, dict[str, Decimal]],
    real: dict[str, dict[str, Decimal]],
) -> dict[str, Any]:
    """Lo real hasta el último mes cerrado y el presupuesto para los meses que faltan."""
    keys = [key for key, _, _ in BLOCKS]
    rows = []
    for month in months:
        is_real = month in closed
        source = real if is_real else budget
        rows.append(
            {
                "mes": month,
                "origen": "real" if is_real else "presupuesto",
                **{key: money(source[month][key]) for key in keys},
            }
        )
    plan_total = {key: sum((budget[m][key] for m in months), ZERO) for key in keys}
    forecast_total = {
        key: sum(((real if m in closed else budget)[m][key] for m in months), ZERO) for key in keys
    }
    return {
        "meses": rows,
        "totales": {
            "presupuesto": {key: money(plan_total[key]) for key in keys},
            "prevision": {key: money(forecast_total[key]) for key in keys},
            "diferencia": {key: money(forecast_total[key] - plan_total[key]) for key in keys},
        },
        "nota": (
            "Lo real hasta el último mes cerrado y el presupuesto para el resto. Llega hasta el "
            "resultado de explotación antes de amortizaciones."
        ),
    }
