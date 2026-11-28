"""Laboratorio del simulador (SIM-6): el plan real, un escenario y lo que explica la diferencia.

Una sola llamada junta lo que la pantalla necesita para no calcular nada por su cuenta (regla 3 de
`CLAUDE.md`: las cifras salen del motor):

- el **plan de partida** de la empresa (SIM-3), con los avisos y el origen de cada cifra;
- el **plan base** simulado sin palancas y el **escenario** con las palancas del usuario;
- la **descomposición** por palanca (SIM-2): lo que aporta cada una al resultado y a la caja final;
- la **sensibilidad** (tornado): cada palanca por separado, un paso arriba y abajo, sobre el plan
  base. Los efectos son **aislados y no aditivos**: sumarlos no da el efecto conjunto de moverlas a
  la vez, y así se dice.

No guarda nada y nunca escribe en Odoo. Todo es `Decimal`.
"""

import uuid
from datetime import date
from decimal import Decimal
from typing import Any

from sqlalchemy.orm import Session

from engine.bi_plus.escenarios_modelo import money
from engine.simulador.coherencia import coherencia
from engine.simulador.modelo import Palancas, Plan, SupplierRise, descomponer, simular
from engine.simulador.punto_partida import punto_de_partida

SIMULATION_LABEL = "SIMULACIÓN — NO REAL"
# Palanca -> (etiqueta, paso, unidad). Los pasos son fijos y se enseñan: nada se escoge a dedo.
TORNADO: list[tuple[str, str, Decimal, str]] = [
    ("volumen_pct", "Volumen de ventas", Decimal(10), "%"),
    ("precio_pct", "Precio de venta", Decimal(5), "%"),
    ("proveedores", "Precio de los proveedores", Decimal(10), "%"),
    ("personal_pct", "Coste de personal", Decimal(10), "%"),
    ("gastos_fijos_pct", "Gastos fijos", Decimal(10), "%"),
    ("dias_cobro", "Días de cobro", Decimal(15), "días"),
    ("dias_pago", "Días de pago", Decimal(15), "días"),
]


def _lever(code: str, value: Decimal, plan: Plan) -> Palancas | None:
    """La palanca sola, con el valor dado. `None` si el valor cae fuera de lo admitido."""
    if code == "proveedores":
        if value < -50:
            return None
        return Palancas(proveedores=[SupplierRise(pct=value, desde_mes=1)])
    if code in ("dias_cobro", "dias_pago"):
        base = plan.dias_cobro if code == "dias_cobro" else plan.dias_pago
        absolute = base + value
        if absolute < 0 or absolute > 365:
            return None
        return Palancas(**{code: absolute})
    return Palancas(**{code: value})


def _sensitivity(plan: Plan, base: dict[str, Any]) -> list[dict[str, Any]]:
    base_result = Decimal(base["indicadores"]["resultado_total"])
    base_cash = Decimal(base["indicadores"]["caja_minima"]["importe"])
    rows = []
    for code, label, step, unit in TORNADO:
        effects: dict[str, dict[str, str] | None] = {}
        for side, value in (("bajo", -step), ("alto", step)):
            lever = _lever(code, value, plan)
            if lever is None:
                effects[side] = None
                continue
            out = simular(plan, lever)["indicadores"]
            effects[side] = {
                "resultado": money(Decimal(out["resultado_total"]) - base_result),
                "caja_minima": money(Decimal(out["caja_minima"]["importe"]) - base_cash),
            }
        rows.append(
            {"palanca": code, "etiqueta": label, "paso": str(step), "unidad": unit, **effects}
        )
    return rows


def _differences(base: dict[str, Any], scenario: dict[str, Any]) -> dict[str, Any]:
    """Escenario menos plan, en euros y (el resultado) en %. Todo con `Decimal`."""
    a, b = base["indicadores"], scenario["indicadores"]

    def diff(key: str) -> Decimal:
        return Decimal(b[key]) - Decimal(a[key])

    result_base = Decimal(a["resultado_total"])
    result_diff = diff("resultado_total")
    return {
        "ventas": money(diff("ventas_total")),
        "resultado": money(result_diff),
        "resultado_pct": money(result_diff / abs(result_base) * 100) if result_base != 0 else None,
        "caja_minima": money(
            Decimal(b["caja_minima"]["importe"]) - Decimal(a["caja_minima"]["importe"])
        ),
        "caja_final": money(diff("caja_final")),
    }


def laboratorio(
    db: Session,
    tenant: uuid.UUID,
    company: int | None,
    horizon: int,
    levers: Palancas,
    cut: date | None,
    today: date,
    saved: Plan | None = None,
) -> dict[str, Any]:
    """Laboratorio sobre el plan real de la empresa o, con `saved`, sobre el que el usuario ha
    rellenado en el asistente (que puede no tener empresa de Odoo)."""
    if saved is None:
        if company is None:
            raise ValueError("Hace falta una empresa o un plan guardado.")
        start = punto_de_partida(db, tenant, company, cut, horizon, today)
    elif company is not None:
        start = punto_de_partida(
            db, tenant, company, cut, horizon, today, (saved.anio, saved.mes_inicio)
        )
    else:
        start = {
            "empresa": {"id": 0, "nombre": None},
            "moneda": "EUR",
            "corte": None,
            "plan": saved.model_dump(mode="json", exclude_none=True),
            "origen": {},
            "avisos": [],
            "fiable": True,
            "fuera_del_plan": {},
            "cuadre": {"comprobado": False},
            "proveedores_principales": [],
        }
    plan = saved or Plan.model_validate(start["plan"])
    if saved is not None:
        start = {
            **start,
            "plan": saved.model_dump(mode="json", exclude_none=True),
            "cuadre": {
                "comprobado": False,
                "motivo": "El plan es el que has rellenado tú, no el real de Odoo.",
            },
            "avisos": [a["texto"] for a in coherencia(saved)["avisos"]],
            "fiable": True,
        }
    base = simular(plan)
    moved = levers.model_dump(mode="json", exclude_defaults=True)
    scenario = simular(plan, levers) if moved else base
    explanation = (
        descomponer(plan, levers)
        if moved
        else {"orden": [], "efectos": [], "total": {"resultado": "0.00", "caja_final": "0.00"}}
    )
    return {
        "etiqueta": SIMULATION_LABEL,
        "empresa": start["empresa"],
        "moneda": start["moneda"],
        "corte": start["corte"],
        "plan": start["plan"],
        "origen": start["origen"],
        "avisos": start["avisos"],
        "fiable": start["fiable"],
        "fuera_del_plan": start["fuera_del_plan"],
        "cuadre": start["cuadre"],
        "proveedores_principales": start["proveedores_principales"],
        "base": base,
        "escenario": scenario,
        "diferencias": _differences(base, scenario),
        "descomposicion": explanation,
        "sensibilidad": {
            "aviso": (
                "Cada palanca se mueve sola sobre el plan base: los efectos no se suman para "
                "dar el efecto de moverlas a la vez."
            ),
            "filas": _sensitivity(plan, base),
        },
    }
