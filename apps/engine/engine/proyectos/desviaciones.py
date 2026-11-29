"""Desviaciones y previsión al cierre de los proyectos (PRO-5): valor ganado.

Compara lo previsto con lo real y proyecta cómo acabará el proyecto. Es el método estándar de
gestión de proyectos (valor ganado), **con sus hipótesis siempre a la vista**:

- **Presupuesto de costes (BAC)**: el coste teórico vigente (propio o derivado de Odoo).
- **Valor ganado (EV)** = BAC por el avance de referencia (PRO-4): lo que *debería* haber costado
  el trabajo hecho.
- **Valor planificado (PV)** = BAC por el avance esperado por calendario: lo que *debería* llevarse
  gastado a hoy según el plazo.
- **Coste real (AC)**: lo gastado hasta hoy (PRO-2).
- **Índice de coste** (CPI) = EV / AC: por debajo de 1, cuesta más de lo previsto.
  **Índice de plazo** (SPI) = EV / PV: por debajo de 1, va más lento de lo previsto.
- **Coste previsto al cierre (EAC)** = BAC / CPI: si el resto del proyecto cuesta lo mismo por
  unidad de avance que hasta ahora. Solo con un avance mínimo (10 %) y sin él dice «aún no
  estimable»: con poco avance el cociente es puro ruido.

Sin presupuesto de costes, sin avance medible o sin coste real, lo que no se puede calcular queda a
`None` y se explica; nunca se inventa un cero.
"""

import uuid
from datetime import date
from decimal import Decimal
from typing import Any

from sqlalchemy.orm import Session

from engine.proyectos.avance import progress as measure_progress
from engine.proyectos.economia import (
    COST_LABELS,
    ZERO,
    find_project,
    money,
    pct,
    project_detail,
)
from engine.proyectos.presupuesto import budget

MIN_PROGRESS = Decimal(10)  # % de avance mínimo para proyectar el coste al cierre (decisión P4)
HUNDRED = Decimal(100)
ONE = Decimal(1)
TYPES = ("personal", "compras", "otros_gastos", "sin_clasificar")
# El presupuesto llama «otros» a lo que la economía llama «otros_gastos».
PLAN_KEY = {"personal": "personal", "compras": "compras", "otros_gastos": "otros"}


def _ratio(numerator: Decimal, denominator: Decimal) -> str | None:
    """Índice a tres decimales, o None si no hay con qué dividir."""
    return (
        None
        if denominator <= 0
        else format((numerator / denominator).quantize(Decimal("0.001")), "f")
    )


def _months(start: date, end: date) -> list[date]:
    """Primer día de cada mes entre dos fechas, ambos incluidos."""
    months = []
    cursor = date(start.year, start.month, 1)
    while cursor <= end:
        months.append(cursor)
        cursor = date(cursor.year + (cursor.month == 12), cursor.month % 12 + 1, 1)
    return months


def _month_end(first: date) -> date:
    nxt = date(first.year + (first.month == 12), first.month % 12 + 1, 1)
    return date.fromordinal(nxt.toordinal() - 1)


def _curve(
    detail: dict[str, Any],
    project: dict[str, Any],
    plan_cost: Decimal | None,
    plan_income: Decimal | None,
    today: date,
) -> list[dict[str, Any]]:
    """Curva S: coste e ingreso acumulados, previstos (reparto lineal por calendario) y reales."""
    real = {m["mes"]: m for m in detail["por_mes"]}
    start = date.fromisoformat(project["inicio"]) if project["inicio"] else None
    end = date.fromisoformat(project["fin"]) if project["fin"] else None
    if real:
        first_real = date.fromisoformat(min(real) + "-01")
        last_real = date.fromisoformat(max(real) + "-01")
        start = min(start, first_real) if start else first_real
        end = max(end, _month_end(last_real)) if end else _month_end(last_real)
    if not start or not end:
        return []
    span = max((end - start).days, 1)
    points: list[dict[str, Any]] = []
    running_cost = running_income = ZERO
    for first in _months(start, end):
        key = first.strftime("%Y-%m")
        last_day = _month_end(first)
        fraction = min(max(Decimal((min(last_day, end) - start).days) / span, ZERO), ONE)
        if key in real:
            running_cost = Decimal(real[key]["costes_acumulados"])
            running_income = Decimal(real[key]["ingresos_acumulados"])
        past = first <= today
        points.append(
            {
                "mes": key,
                "coste_previsto": money(plan_cost * fraction) if plan_cost is not None else None,
                "ingreso_previsto": money(plan_income * fraction)
                if plan_income is not None
                else None,
                # Después de hoy no hay real: la línea se corta, no se alarga con ceros.
                "coste_real": money(running_cost) if past else None,
                "ingreso_real": money(running_income) if past else None,
            }
        )
    return points


def project_deviations(
    db: Session,
    tenant: uuid.UUID,
    key: str,
    today: date,
    manager: int | None = None,
    company: int | None = None,
) -> dict[str, Any] | None:
    """Desviaciones, valor ganado, previsión al cierre y curva S de un proyecto."""
    project = find_project(db, tenant, key, manager, company)
    detail = project_detail(db, tenant, key, None, manager, company)
    if project is None or detail is None:
        return None
    plan = budget(db, tenant, project, company)["vigente"]
    if project["origen"] == "proyecto":
        advance = measure_progress(db, tenant, project, today)
    else:
        advance = None
    economy = detail["economia"]
    notes: list[str] = []
    if company is not None:
        notes.append(
            "Ingresos y costes reales son solo los de la empresa seleccionada; el avance (tareas,"
            " horas e hitos) es el del proyecto entero."
        )

    bac = Decimal(plan["costes"]) if plan["costes"] is not None else None
    plan_income = Decimal(plan["ingresos"]) if plan["ingresos"] is not None else None
    real_cost = Decimal(economy["costes"])
    real_income = Decimal(economy["ingresos"])
    reference = (
        Decimal(advance["avance"]["referencia_pct"])
        if advance and advance["avance"]["referencia_pct"] is not None
        else None
    )
    expected = (
        Decimal(advance["plazo"]["avance_esperado_pct"])
        if advance and advance["plazo"]["avance_esperado_pct"] is not None
        else None
    )

    if bac is None or bac <= 0:
        notes.append("Sin presupuesto de costes: no se puede medir el valor ganado.")
    if reference is None:
        notes.append("Sin avance medible: no se puede medir el valor ganado.")
    if not plan["completo"] and bac:
        notes.append(
            "El presupuesto de costes es parcial (faltan "
            + ", ".join(plan["faltan"])
            + "): el coste previsto al cierre sale infravalorado."
        )

    evm: dict[str, Any] = {
        "presupuesto_costes": money(bac) if bac is not None else None,
        "valor_ganado": None,
        "valor_planificado": None,
        "coste_real": money(real_cost),
        "desviacion_de_coste": None,
        "desviacion_de_plazo": None,
        "indice_de_coste": None,
        "indice_de_plazo": None,
        "coste_previsto_al_cierre": None,
        "coste_pendiente": None,
        "desviacion_al_cierre": None,
        "estimable": False,
    }
    by_type: list[dict[str, Any]] = []
    forecast_margin: Decimal | None = None
    if bac is not None and bac > 0 and reference is not None:
        ev = bac * reference / HUNDRED
        evm["valor_ganado"] = money(ev)
        evm["desviacion_de_coste"] = money(ev - real_cost)
        evm["indice_de_coste"] = _ratio(ev, real_cost)
        if expected is not None:
            pv = bac * expected / HUNDRED
            evm["valor_planificado"] = money(pv)
            evm["desviacion_de_plazo"] = money(ev - pv)
            evm["indice_de_plazo"] = _ratio(ev, pv)
        # Por tipo de coste: lo que debería haber costado el trabajo hecho frente a lo gastado.
        real_by_type = {c["tipo"]: Decimal(c["importe"]) for c in economy["costes_por_tipo"]}
        for kind in TYPES:
            planned = (
                Decimal(plan[PLAN_KEY[kind]]) if kind in PLAN_KEY and plan[PLAN_KEY[kind]] else ZERO
            )
            earned = planned * reference / HUNDRED
            by_type.append(
                {
                    "tipo": kind,
                    "nombre": COST_LABELS[kind],
                    "presupuesto": money(planned),
                    "ganado": money(earned),
                    "real": money(real_by_type.get(kind, ZERO)),
                    "desviacion": money(earned - real_by_type.get(kind, ZERO)),
                }
            )
        if reference >= MIN_PROGRESS and real_cost > 0 and ev > 0:
            eac = bac * real_cost / ev
            evm["estimable"] = True
            evm["coste_previsto_al_cierre"] = money(eac)
            evm["coste_pendiente"] = money(eac - real_cost)
            evm["desviacion_al_cierre"] = money(bac - eac)
            if plan_income is not None:
                forecast_margin = plan_income - eac
        elif reference < MIN_PROGRESS:
            notes.append(
                f"Avance del {money(reference)} %: aún no estimable (se exige al menos"
                f" {money(MIN_PROGRESS)} %)."
            )
        elif real_cost <= 0:
            notes.append("Aún no hay coste real con el que proyectar.")

    plan_margin = Decimal(plan["margen"]) if plan["margen"] is not None else None
    # Facturación frente a avance: positivo, dinero por reclamar; negativo, facturado por delante
    # del trabajo hecho.
    billing: dict[str, Any] = {
        "trabajo_hecho": None,
        "facturado": money(real_income),
        "diferencia": None,
    }
    if plan_income is not None and reference is not None:
        done = plan_income * reference / HUNDRED
        billing["trabajo_hecho"] = money(done)
        billing["diferencia"] = money(done - real_income)

    margin = {
        "teorico": money(plan_margin) if plan_margin is not None else None,
        "teorico_pct": plan["margen_pct"],
        "real_hoy": economy["margen"],
        "real_hoy_pct": economy["margen_pct"],
        "previsto_al_cierre": money(forecast_margin) if forecast_margin is not None else None,
        "previsto_al_cierre_pct": pct(forecast_margin, plan_income)
        if forecast_margin is not None and plan_income
        else None,
        # Con los mismos ingresos teóricos, toda la diferencia es la desviación de coste al cierre.
        "desviacion": money(forecast_margin - plan_margin)
        if forecast_margin is not None and plan_margin is not None
        else None,
    }
    return {
        "proyecto": detail["proyecto"],
        "presupuesto": plan,
        "avance_referencia_pct": money(reference) if reference is not None else None,
        "avance_esperado_pct": money(expected) if expected is not None else None,
        "valor_ganado": evm,
        "por_tipo": by_type,
        "facturacion_frente_a_avance": billing,
        "margen": margin,
        "curva": _curve(detail, project, bac, plan_income, today),
        "notas": notes,
        "hipotesis": [
            "Valor ganado = presupuesto de costes por el avance de referencia (tareas ponderadas"
            " por horas, o la medida disponible).",
            "Coste previsto al cierre = presupuesto / índice de coste: supone que el resto del"
            " proyecto costará lo mismo por unidad de avance que hasta ahora.",
            "El plan por calendario reparte el presupuesto de forma lineal entre inicio y fin.",
        ],
    }
