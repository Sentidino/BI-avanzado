"""Sensibilidad de un escenario (06c): matriz de 1 o 2 variables y tornado.

Reutiliza el modelo determinista (`escenarios_modelo.run`): cada celda es una ejecución completa
con una o dos variables cambiadas y el resto igual que en el escenario. Nada se estima ni se
interpola. No hay probabilidades: son cálculos de «qué pasaría si», no pronósticos.

- **Matriz**: 5 valores por variable, centrados en el valor del escenario y separados por un paso
  fijo. Una celda cuyo valor cae fuera del rango admitido del supuesto queda sin valor («fuera de
  rango»); nunca se recorta en silencio.
- **Tornado**: cada variable por separado, con las demás en el valor del escenario, a -2 y +2
  pasos. Los efectos son **aislados, no aditivos**: sumarlos no da el efecto conjunto.
"""

from decimal import Decimal
from typing import Any

from pydantic import ValidationError

from engine.bi_plus import escenarios_modelo as modelo

STEPS = (-2, -1, 0, 1, 2)
# Variable -> (nombre, paso, unidad del paso).
VARIABLES: dict[str, tuple[str, Decimal, str]] = {
    "crecimiento_ventas_pct": ("Crecimiento mensual de ventas", Decimal(1), "puntos"),
    "margen_bruto_pct": ("Margen bruto", Decimal(5), "puntos"),
    "personal_variacion_pct": ("Variación del gasto de personal", Decimal(10), "puntos"),
    "otros_gastos_variacion_pct": ("Variación de otros gastos", Decimal(10), "puntos"),
    "dias_cobro": ("Días de cobro", Decimal(15), "días"),
    "dias_pago": ("Días de pago", Decimal(15), "días"),
    "tipo_impuesto_pct": ("Tipo de impuesto sobre el BAI positivo", Decimal(5), "puntos"),
}
METRICS: dict[str, str] = {
    "ebitda_horizonte": "EBITDA del horizonte",
    "resultado_horizonte": "Resultado del horizonte",
    "flujo_horizonte": "Flujo de caja del horizonte",
    "caja_minima": "Caja mínima",
}


class SensitivityError(ValueError):
    """Una petición de sensibilidad que no se puede atender (variable sin valor, etc.)."""


def _effective(results: dict[str, Any]) -> dict[str, Decimal | None]:
    """Valor con el que se calculó cada variable (el histórico o el cálculo si estaba vacía)."""
    table = {row["campo"]: row["valor"] for row in results["supuestos"]}
    return {k: Decimal(v) if (v := table.get(k)) is not None else None for k in VARIABLES}


def _metric(
    base: dict[str, Any], stored: dict[str, Any], overrides: dict[str, Decimal], metric: str
) -> str | None:
    raw = {**stored, **{k: format(v, "f") for k, v in overrides.items()}}
    try:
        assumptions = modelo.Assumptions.model_validate(raw)
    except ValidationError:
        return None  # fuera del rango admitido
    value: str = modelo.run(base, assumptions)["metricas"][metric]
    return value


def _plain(value: Decimal) -> str:
    """Número sin ceros sobrantes: 50.00 -> «50», -20.00 -> «-20», 57.50 -> «57.5»."""
    return format(value.normalize() + 0, "f")


def _axis(field: str, centre: Decimal) -> dict[str, Any]:
    name, step, unit = VARIABLES[field]
    return {
        "campo": field,
        "nombre": name,
        "unidad": f"{unit} de paso {format(step, 'f')}",
        "centro": _plain(centre),
        "valores": [_plain(centre + step * k) for k in STEPS],
    }


def analyse(
    base: dict[str, Any],
    stored: dict[str, Any],
    results: dict[str, Any],
    x: str,
    y: str | None,
    metric: str,
) -> dict[str, Any]:
    """Matriz (x e y opcional) y tornado de todas las variables, sobre una métrica."""
    if metric not in METRICS:
        raise SensitivityError("La métrica no es válida.")
    if x not in VARIABLES or (y is not None and y not in VARIABLES):
        raise SensitivityError("La variable no es válida.")
    if y == x:
        raise SensitivityError("Elige dos variables distintas.")
    centres = _effective(results)
    for field in (x, y):
        if field is not None and centres[field] is None:
            raise SensitivityError(
                f"«{field}» no tiene valor en este escenario (sin compras no hay días de pago):"
                " no se puede variar."
            )
    base_value = _metric(base, stored, {}, metric)
    if base_value is None:  # el propio escenario se calculó, así que no debería pasar
        raise SensitivityError("No se puede recalcular el escenario con sus supuestos.")
    x_axis = _axis(x, centres[x] or Decimal(0))
    y_axis = _axis(y, centres[y] or Decimal(0)) if y else None
    cells: list[list[str | None]] = []
    for y_value in y_axis["valores"] if y_axis else [None]:
        row: list[str | None] = []
        for x_value in x_axis["valores"]:
            overrides = {x: Decimal(x_value)}
            if y and y_value is not None:
                overrides[y] = Decimal(y_value)
            row.append(_metric(base, stored, overrides, metric))
        cells.append(row)
    tornado: list[dict[str, Any]] = []
    for field, centre in centres.items():
        if centre is None:
            continue
        step = VARIABLES[field][1]
        low = _metric(base, stored, {field: centre - 2 * step}, metric)
        high = _metric(base, stored, {field: centre + 2 * step}, metric)
        delta_low = Decimal(low) - Decimal(base_value) if low is not None else None
        delta_high = Decimal(high) - Decimal(base_value) if high is not None else None
        swing = (
            abs(delta_high - delta_low)
            if delta_low is not None and delta_high is not None
            else None
        )
        tornado.append(
            {
                "campo": field,
                "nombre": VARIABLES[field][0],
                "bajo": {"valor": _plain(centre - 2 * step), "metrica": low,
                         "diferencia": None if delta_low is None else modelo.money(delta_low)},
                "alto": {"valor": _plain(centre + 2 * step), "metrica": high,
                         "diferencia": None if delta_high is None else modelo.money(delta_high)},
                "amplitud": None if swing is None else modelo.money(swing),
            }
        )  # fmt: skip
    tornado.sort(key=lambda t: -Decimal(t["amplitud"]) if t["amplitud"] is not None else Decimal(0))
    return {
        "metrica": {"id": metric, "nombre": METRICS[metric]},
        "valor_del_escenario": base_value,
        "x": x_axis,
        "y": y_axis,
        "celdas": cells,
        "tornado": tornado,
        "notas": [
            "Cada celda es una ejecución completa del modelo con esos valores; el resto de los"
            " supuestos no cambia.",
            "Una celda sin valor es un supuesto fuera del rango admitido: no se recorta.",
            "Los efectos del tornado son aislados, no aditivos. No son probabilidades.",
        ],
    }
