"""Simulador (SIM-9): un recálculo del laboratorio con un plan de tamaño real tarda menos de 500 ms.

Criterio de calidad del diseño (docs/simulador/00-diseno.md, sección 9): «cada recálculo del laboratorio
en menos de 500 ms con un plan de tamaño real». Aquí se mide la parte del motor, que es la que crece con
el tamaño del plan: simular el plan y el escenario, explicar la diferencia palanca por palanca y calcular la
sensibilidad (unas veinte simulaciones). El resto del recorrido (red, validación y pintado) se mide en el
recorrido de extremo a extremo.

El plan «real» es generoso a propósito: 36 meses, 12 líneas de venta con unidades y precio, 8 puestos con
14 pagas, 30 gastos fijos y 20 sucesos a la vez. Se toma el mejor de cinco intentos para que un pico del
ordenador no cuente como una regresión.
"""

import time
import uuid
from datetime import date
from typing import Any

import pytest

from engine.simulador.laboratorio import laboratorio
from engine.simulador.modelo import Palancas, Plan

LIMIT_MS = 500


def big_plan(horizon: int) -> Plan:
    return Plan.model_validate(
        {
            "anio": 2027, "mes_inicio": 1, "horizonte": horizon,
            "ventas": [
                {"id": f"v{i}", "nombre": f"Línea {i}", "metodo": "unidades_precio",
                 "unidades_mes": "120", "precio": "85.50", "coste_unitario": "41.20",
                 "crecimiento_mensual_pct": "0.5"}
                for i in range(12)
            ],
            "puestos": [
                {"id": f"p{i}", "nombre": f"Puesto {i}", "personas": 2,
                 "sueldo_bruto_anual": "28000.00", "pagas": 14, "coste_empresa_pct": "30"}
                for i in range(8)
            ],
            "gastos_fijos": [
                {"id": f"g{i}", "nombre": f"Gasto {i}", "importe_mensual": "350.00",
                 "subida_anual_pct": "2"}
                for i in range(30)
            ],
            "dias_cobro": "45", "dias_pago": "30", "caja_inicial": "50000.00",
            "tipo_impuesto_pct": "25",
        }
    )  # fmt: skip


def busy_levers(horizon: int) -> Palancas:
    return Palancas.model_validate(
        {
            "volumen_pct": "-8", "precio_pct": "3", "personal_pct": "4", "gastos_fijos_pct": "-2",
            "dias_cobro": "60",
            "sucesos": [
                {"tipo": "gasto_unico", "nombre": f"Gasto {i}", "importe": "1500.00",
                 "mes": 1 + i % horizon}
                for i in range(20)
            ],
        }
    )  # fmt: skip


def best_of(runs: int, work: Any) -> tuple[float, Any]:
    best, result = float("inf"), None
    for _ in range(runs):
        started = time.perf_counter()
        result = work()
        best = min(best, (time.perf_counter() - started) * 1000)
    return best, result


@pytest.mark.parametrize("horizon", [12, 36])
def test_un_recalculo_del_laboratorio_con_un_plan_grande_tarda_menos_de_500_ms(
    horizon: int,
) -> None:
    plan, levers = big_plan(horizon), busy_levers(horizon)
    milliseconds, out = best_of(
        5,
        lambda: laboratorio(
            None,  # type: ignore[arg-type]  # con plan guardado y sin empresa no se toca la base
            uuid.uuid4(), None, horizon, levers, None, date(2026, 11, 28), plan,
        ),
    )  # fmt: skip
    # Que sea rápido porque hace el trabajo, no porque devuelva poco.
    assert len(out["escenario"]["meses"]) == horizon and len(out["base"]["meses"]) == horizon
    assert len(out["descomposicion"]["efectos"]) >= 5 and len(out["sensibilidad"]["filas"]) == 7
    assert milliseconds < LIMIT_MS, f"{horizon} meses: {milliseconds:.0f} ms (límite {LIMIT_MS} ms)"
