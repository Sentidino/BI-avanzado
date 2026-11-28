"""Avisos de coherencia de un plan (SIM-4a): lo que el asistente le dice al usuario sin bloquearle.

Función pura sobre el plan: no lee ni escribe nada. Cada aviso dice **qué pasa y cómo arreglarlo**,
con el nombre del elemento y en el paso donde se arregla. Ninguno bloquea: el simulador calcula con
lo que haya. Hay dos clases:

- `aviso`: algo que parece raro («has puesto un sueldo de 9.000 € al año: ¿seguro?»).
- `falta`: algo que suele existir y no aparece («no veo gastos de alquiler»).

Los umbrales son **heurísticas de aviso, no normativa**: no se escribe ningún mínimo legal en el
código. Lo que se detecta por el nombre de un gasto («alquiler», «seguro»…) se dice como «no veo»,
no como «no tienes». Si se compara con una referencia (el punto de partida real de Odoo), se dice.
"""

import unicodedata
from decimal import Decimal
from typing import Any

from engine.simulador.modelo import ZERO, FixedCost, Plan

# Pasos del asistente (los mismos que en el diseño, apartado 4.2).
STEP_PERIOD, STEP_SALES, STEP_COSTS, STEP_TEAM, STEP_EXPENSES, STEP_INVEST, STEP_CASH = range(1, 8)

LOW_SALARY = Decimal(10000)  # € al año por persona: aviso, no un mínimo legal
HIGH_COLLECTION_DAYS = Decimal(120)
EXPENSES_DROP = Decimal("0.6")  # por debajo del 60 % de la referencia se pregunta si falta alguno

# Categoría -> (cómo se dice, fragmentos que se buscan en el nombre del gasto).
EXPECTED_EXPENSES: dict[str, tuple[str, tuple[str, ...]]] = {
    "alquiler": ("alquiler", ("alquiler", "arrendamiento", "renting", "local")),
    "seguros": ("seguros", ("seguro",)),
    "suministros": (
        "suministros (luz, agua, internet…)",
        ("suministro", "luz", "electric", "agua", "gas", "internet", "telefon"),
    ),
    "asesoria": ("asesoría o gestoría", ("asesor", "gestor", "gestoria", "contab")),
}


def _plain(text: str) -> str:
    folded = unicodedata.normalize("NFKD", text.lower())
    return "".join(c for c in folded if not unicodedata.combining(c))


def _eur(value: Decimal) -> str:
    return f"{value:,.0f} €".replace(",", ".")


def _annual(cost: FixedCost) -> Decimal:
    if cost.serie is not None:
        return sum(cost.serie[:12], ZERO)
    return (cost.importe_mensual or ZERO) * 12


def _issue(code: str, step: int, kind: str, text: str) -> dict[str, Any]:
    return {"codigo": code, "paso": step, "tipo": kind, "texto": text}


def coherencia(plan: Plan, referencia: Plan | None = None) -> dict[str, Any]:
    """Avisos del plan, ordenados por paso. `referencia` es el punto de partida real, si lo hay."""
    issues: list[dict[str, Any]] = []
    sells = bool(plan.ventas)

    if not sells:
        issues.append(
            _issue(
                "sin_ventas",
                STEP_SALES,
                "falta",
                "Todavía no has puesto ninguna línea de ventas: sin ventas, el resto del plan no "
                "tiene sobre qué calcularse.",
            )
        )
    for line in plan.ventas:
        if line.coste_pct is None and line.coste_unitario is None:
            issues.append(
                _issue(
                    "sin_coste",
                    STEP_COSTS,
                    "falta",
                    f"«{line.nombre}» no tiene coste de ventas: el margen saldría del 100 %. "
                    "Indica qué porcentaje de la venta te cuesta comprar o producir lo que vendes.",
                )
            )
        elif line.coste_pct is not None and line.coste_pct >= 100:
            issues.append(
                _issue(
                    "margen_negativo",
                    STEP_COSTS,
                    "aviso",
                    f"En «{line.nombre}» el coste es el {line.coste_pct:.0f} % de la venta: "
                    "pierdes dinero con cada euro que vendes. ¿Seguro?",
                )
            )
    if sells and not plan.puestos:
        issues.append(
            _issue(
                "sin_equipo",
                STEP_TEAM,
                "falta",
                "No has puesto ningún puesto de trabajo. Si tienes personas contratadas, añádelas: "
                "sin ellas el resultado sale mejor de lo que será.",
            )
        )
    for position in plan.puestos:
        if position.sueldo_bruto_anual < LOW_SALARY:
            issues.append(
                _issue(
                    "sueldo_bajo",
                    STEP_TEAM,
                    "aviso",
                    f"Has puesto un sueldo de {_eur(position.sueldo_bruto_anual)} al año para "
                    f"«{position.nombre}»: ¿seguro? Es el bruto anual de cada persona.",
                )
            )
    if sells and not plan.gastos_fijos:
        issues.append(
            _issue(
                "sin_gastos_fijos",
                STEP_EXPENSES,
                "falta",
                "No has puesto ningún gasto fijo (alquiler, seguros, suministros…): sin ellos el "
                "resultado sale mejor de lo que será.",
            )
        )
    elif plan.gastos_fijos:
        names = [_plain(cost.nombre) for cost in plan.gastos_fijos]
        missing = [
            label
            for label, needles in EXPECTED_EXPENSES.values()
            if not any(needle in name for name in names for needle in needles)
        ]
        if missing:
            issues.append(
                _issue(
                    "faltan_gastos",
                    STEP_EXPENSES,
                    "falta",
                    f"No veo gastos de {_join(missing)}. Si los tienes, añádelos: sin ellos el "
                    "resultado sale mejor de lo que será.",
                )
            )
    if referencia is not None and plan.gastos_fijos:
        mine = sum((_annual(c) for c in plan.gastos_fijos), ZERO)
        theirs = sum((_annual(c) for c in referencia.gastos_fijos), ZERO)
        if theirs > 0 and mine < theirs * EXPENSES_DROP:
            drop = (1 - mine / theirs) * 100
            issues.append(
                _issue(
                    "gastos_menores",
                    STEP_EXPENSES,
                    "aviso",
                    f"Tus gastos fijos son un {drop:.0f} % menores que los de los últimos 12 meses "
                    f"({_eur(mine)} frente a {_eur(theirs)}): ¿falta alguno?",
                )
            )
    if plan.dias_cobro > HIGH_COLLECTION_DAYS:
        issues.append(
            _issue(
                "cobro_largo",
                STEP_CASH,
                "aviso",
                f"Has puesto {plan.dias_cobro:.0f} días de cobro: tus clientes tardarían más de "
                f"{int(HIGH_COLLECTION_DAYS)} días en pagarte. ¿Es así? Alarga mucho la caja que "
                "necesitas.",
            )
        )
    if sells and plan.caja_inicial == 0:
        issues.append(
            _issue(
                "caja_cero",
                STEP_CASH,
                "aviso",
                "Partes con 0 € en caja. Si tienes saldo en bancos, ponlo: la caja mínima y los "
                "meses en déficit dependen de él.",
            )
        )
    if sells and plan.tipo_impuesto_pct == 0:
        issues.append(
            _issue(
                "sin_impuesto",
                STEP_CASH,
                "aviso",
                "No has puesto tipo de impuesto: el resultado saldrá antes de impuestos. Es un "
                "supuesto tuyo, no un cálculo fiscal.",
            )
        )
    issues.sort(key=lambda i: (i["paso"], i["codigo"]))
    by_step: dict[str, int] = {}
    for issue in issues:
        by_step[str(issue["paso"])] = by_step.get(str(issue["paso"]), 0) + 1
    return {"avisos": issues, "por_paso": by_step, "total": len(issues)}


def _join(items: list[str]) -> str:
    if len(items) == 1:
        return items[0]
    return f"{', '.join(items[:-1])} ni de {items[-1]}"
