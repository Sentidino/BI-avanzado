"""Tabla mes a mes del simulador (SIM-5a): ver, importar desde Excel y repartir un total.

Funciones puras sobre el plan: no leen ni escriben nada. La tabla recoge las dos partes del plan que
tienen un importe para cada mes: las **líneas de venta** y los **gastos fijos**. El resto (puestos,
costes en porcentaje, inversiones…) no es mes a mes y se rellena en el asistente.

**Importar.** La interfaz lee el archivo (o el texto pegado) y manda solo el texto de las celdas;
todo el análisis de importes se hace aquí, con `Decimal` y en formato español («1.234,56»). Cada
celda mala da su propio mensaje con la fila y el mes («Fila 4, marzo de 2027: «1.2.3» no es un
importe válido»); mientras haya un error no se devuelve ningún plan nuevo. Una fila que no cambia
se deja como está, así que subir otra vez la plantilla sin tocar nada no convierte nada. Una línea
que se edita a mano pasa a «mes a mes» (pierde sus unidades y su crecimiento) y se dice en la
vista previa.

**Repartir.** Un total anual se reparte entre meses sin perder ni un céntimo: cada mes recibe lo
que le toca por su peso y los céntimos que sobran van a los meses con más resto.
"""

import re
import unicodedata
from decimal import Decimal, InvalidOperation
from typing import Any

from pydantic import ValidationError

from engine.bi_plus.escenarios_modelo import add_months, money
from engine.simulador.modelo import ZERO, FixedCost, Plan, _sales_plan

MAX_ROWS = 100
MAX_COLUMNS = 40
MAX_CELL = 40
MAX_MAGNITUDE = Decimal(10) ** 13
MONTHS = [
    "enero", "febrero", "marzo", "abril", "mayo", "junio",
    "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre",
]  # fmt: skip
MONTH_NUMBER = {name: i + 1 for i, name in enumerate(MONTHS)} | {
    name[:3]: i + 1 for i, name in enumerate(MONTHS)
}
MONTH_NUMBER |= {"sept": 9, "setiembre": 9}
TYPES = {
    "ventas": "ventas", "venta": "ventas",
    "gasto fijo": "gastos", "gastos fijos": "gastos", "gasto": "gastos", "gastos": "gastos",
}  # fmt: skip
TYPE_LABEL = {"ventas": "Ventas", "gastos": "Gasto fijo"}
NBSP = "\N{NO-BREAK SPACE}"
AMOUNT = re.compile(r"^-?(\d{1,3}(\.\d{3})+|\d+)(,\d{1,2})?$")
FOUR = Decimal("0.0001")


def _plain(text: str) -> str:
    folded = unicodedata.normalize("NFKD", text.lower())
    return " ".join("".join(c for c in folded if not unicodedata.combining(c)).split())


def month_text(month: str) -> str:
    """«2027-03» -> «marzo de 2027»."""
    return f"{MONTHS[int(month[5:]) - 1]} de {month[:4]}"


def _letter(index: int) -> str:
    """Número de columna (1 es A) a su letra de Excel."""
    letters = ""
    while index > 0:
        index, rest = divmod(index - 1, 26)
        letters = chr(65 + rest) + letters
    return letters


def _parse_month(cell: str) -> str | None:
    """«2027-03», «marzo de 2027», «mar 2027», «marzo-2027» a «2027-03»; `None` si no es un mes."""
    text = _plain(cell)
    iso = re.fullmatch(r"(\d{4})-(\d{1,2})", text)
    if iso and 1 <= int(iso.group(2)) <= 12:
        return f"{iso.group(1)}-{int(iso.group(2)):02d}"
    named = re.fullmatch(r"([a-z]+)\.?\s*(?:de|-|/)?\s*(\d{4})", text)
    if named and named.group(1) in MONTH_NUMBER:
        return f"{named.group(2)}-{MONTH_NUMBER[named.group(1)]:02d}"
    return None


def _plan_months(plan: Plan) -> list[str]:
    start = f"{plan.anio:04d}-{plan.mes_inicio:02d}"
    return [add_months(start, i) for i in range(plan.horizonte)]


def _cost_values(cost: FixedCost, horizon: int) -> list[Decimal]:
    """Lo que se enseña de un gasto: su serie, o su importe desde el mes en que empieza."""
    if cost.serie is not None:
        return list(cost.serie)
    return [
        (cost.importe_mensual or ZERO) if t >= cost.desde_mes else ZERO
        for t in range(1, horizon + 1)
    ]


def tabla_de(plan: Plan) -> dict[str, Any]:
    """Las filas mes a mes del plan: ventas de cada línea y gastos fijos."""
    horizon = plan.horizonte
    rows: list[dict[str, Any]] = []
    for line in plan.ventas:
        sales = [_sales_plan(line, t)[0] for t in range(1, horizon + 1)]
        rows.append(
            {
                "tipo": "ventas",
                "id": line.id,
                "nombre": line.nombre,
                "metodo": line.metodo,
                "valores": [money(v) for v in sales],
                "total": money(sum(sales, ZERO)),
                "convierte": line.metodo != "serie",
            }
        )
    for cost in plan.gastos_fijos:
        costs = _cost_values(cost, horizon)
        rows.append(
            {
                "tipo": "gastos",
                "id": cost.id,
                "nombre": cost.nombre,
                "metodo": "serie" if cost.serie is not None else "mensual",
                "valores": [money(v) for v in costs],
                "total": money(sum(costs, ZERO)),
                "convierte": cost.serie is None,
            }
        )
    return {"meses": _plan_months(plan), "filas": rows}


# ------------------------------------------------------------------------------------ importar


def _amount(raw: str) -> tuple[Decimal | None, str | None]:
    """Importe escrito en español a `Decimal`. Devuelve (valor, error)."""
    text = raw.strip().replace(NBSP, "").replace(" ", "").replace("€", "")
    if not AMOUNT.fullmatch(text):
        return None, "no es un importe válido. Escribe, por ejemplo, 1.234,56."
    value = Decimal(text.replace(".", "").replace(",", "."))
    if abs(value) >= MAX_MAGNITUDE:
        return None, "es demasiado grande."
    return value, None


def _identifier(prefix: str, name: str, taken: set[str]) -> str:
    base = re.sub(r"[^a-z0-9]+", "_", _plain(name)).strip("_")
    base = f"{prefix}_{base}"[:36]
    candidate, n = base, 2
    while candidate in taken:
        candidate, n = f"{base}_{n}", n + 1
    taken.add(candidate)
    return candidate


def _blank(cell: str | None) -> bool:
    return cell is None or cell.strip() == ""


def _error(row: int | None, column: int | None, month: str | None, message: str) -> dict[str, Any]:
    return {
        "fila": row,
        "columna": column,
        "celda": f"{_letter(column)}{row}" if row and column else None,
        "mes": month,
        "mensaje": message,
    }


def importar(plan: Plan, filas: list[list[str | None]]) -> dict[str, Any]:
    """Valida una tabla subida o pegada y, sin errores, devuelve el plan con ella aplicada."""
    months = _plan_months(plan)
    horizon = plan.horizonte
    errors: list[dict[str, Any]] = []
    if len(filas) > MAX_ROWS or any(len(r) > MAX_COLUMNS for r in filas):
        errors.append(
            _error(None, None, None, f"La tabla es demasiado grande: como máximo {MAX_ROWS} filas.")
        )
        return _outcome(errors, [], None, months)
    numbered = [(i + 1, row) for i, row in enumerate(filas) if any(not _blank(c) for c in row)]
    if not numbered:
        errors.append(_error(None, None, None, "La tabla está vacía: no hay ninguna fila."))
        return _outcome(errors, [], None, months)

    # Cabecera: Tipo, Concepto y un mes por columna, en el orden del plan.
    head_row, head = numbered[0]
    head = [*head, *([None] * 2)]
    if _plain(head[0] or "") != "tipo" or _plain(head[1] or "") not in ("concepto", "nombre"):
        errors.append(
            _error(
                head_row, 1, None,
                f"La fila {head_row} tiene que ser la de los títulos: «Tipo», «Concepto» y un mes "
                "por columna.",
            )
        )  # fmt: skip
        return _outcome(errors, [], None, months)
    month_cells = head[2:]
    while month_cells and _blank(month_cells[-1]):
        month_cells.pop()
    if len(month_cells) != horizon:
        errors.append(
            _error(
                head_row, None, None,
                f"La tabla tiene {len(month_cells)} meses y el plan dura {horizon}.",
            )
        )  # fmt: skip
        return _outcome(errors, [], None, months)
    for j, cell in enumerate(month_cells):
        parsed = _parse_month(cell or "")
        column = 3 + j
        if parsed is None:
            errors.append(
                _error(
                    head_row, column, None,
                    f"La columna {_letter(column)} («{(cell or '').strip()}») no es un mes: "
                    f"pon, por ejemplo, «{month_text(months[j])}».",
                )
            )  # fmt: skip
        elif parsed != months[j]:
            errors.append(
                _error(
                    head_row, column, None,
                    f"La columna {_letter(column)} es «{month_text(parsed)}» y tendría que ser "
                    f"«{month_text(months[j])}».",
                )
            )  # fmt: skip
    if errors:
        return _outcome(errors, [], None, months)

    current = {(r["tipo"], _plain(r["nombre"])): r for r in tabla_de(plan)["filas"]}
    seen: dict[tuple[str, str], int] = {}
    parsed_rows: list[dict[str, Any]] = []
    for n, row in numbered[1:]:
        cells = [*row, *([None] * (2 + horizon))]
        kind = TYPES.get(_plain(cells[0] or ""))
        name = " ".join((cells[1] or "").split())
        problems = len(errors)
        if kind is None:
            errors.append(
                _error(
                    n, 1, None,
                    f"Fila {n}: el tipo «{(cells[0] or '').strip()}» no existe. Usa «Ventas» o "
                    "«Gasto fijo».",
                )
            )  # fmt: skip
        if not name:
            errors.append(
                _error(
                    n, 2, None, f"Fila {n}: falta el concepto (el nombre de la línea o del gasto)."
                )
            )
        elif len(name) > 80:
            errors.append(
                _error(n, 2, None, f"Fila {n}: el concepto es demasiado largo (máximo 80).")
            )
        if kind is not None and name:
            key = (kind, _plain(name))
            if key in seen:
                errors.append(
                    _error(
                        n, 2, None,
                        f"Fila {n}: «{name}» aparece dos veces (ya estaba en la fila {seen[key]}).",
                    )
                )  # fmt: skip
            else:
                seen[key] = n
        if any(not _blank(c) for c in cells[2 + horizon :]):
            errors.append(
                _error(
                    n, 3 + horizon, None,
                    f"Fila {n}: tiene más importes que los {horizon} meses del plan.",
                )
            )  # fmt: skip
        values: list[Decimal] = []
        for j in range(horizon):
            raw, column = cells[2 + j], 3 + j
            if _blank(raw):
                errors.append(
                    _error(
                        n, column, months[j],
                        f"Fila {n}, {month_text(months[j])}: está vacía. "
                        "Escribe 0 si no hay importe.",
                    )
                )  # fmt: skip
                continue
            value, problem = _amount(raw or "")
            if problem:
                errors.append(
                    _error(
                        n, column, months[j],
                        f"Fila {n}, {month_text(months[j])}: «{(raw or '').strip()}» {problem}",
                    )
                )  # fmt: skip
            elif value is not None:
                values.append(value)
        if len(errors) == problems and kind is not None:
            parsed_rows.append({"fila": n, "tipo": kind, "nombre": name, "valores": values})
    if errors:
        return _outcome(errors, [], None, months)
    return _apply(plan, parsed_rows, current, months)


def _apply(
    plan: Plan,
    rows: list[dict[str, Any]],
    current: dict[tuple[str, str], dict[str, Any]],
    months: list[str],
) -> dict[str, Any]:
    data = plan.model_dump(mode="json", exclude_none=True)
    errors: list[dict[str, Any]] = []
    summary: list[dict[str, Any]] = []
    taken = {item["id"] for item in [*data["ventas"], *data["gastos_fijos"]]}
    for item in rows:
        kind, name, values, n = item["tipo"], item["nombre"], item["valores"], item["fila"]
        texts = [money(v) for v in values]
        existing = current.get((kind, _plain(name)))
        entry = {
            "fila": n,
            "tipo": kind,
            "nombre": name,
            "total": money(sum(values, ZERO)),
            "nota": None,
        }
        if existing is not None and existing["valores"] == texts:
            summary.append({**entry, "accion": "sin_cambios", "convierte": False})
            continue
        block = data["ventas"] if kind == "ventas" else data["gastos_fijos"]
        if existing is None:
            new_id = _identifier("v" if kind == "ventas" else "g", name, taken)
            if kind == "ventas":
                block.append({"id": new_id, "nombre": name, "metodo": "serie", "serie": texts})
            else:
                block.append({"id": new_id, "nombre": name, "serie": texts})
            summary.append({**entry, "accion": "crea", "convierte": False})
            continue
        target = next(b for b in block if b["id"] == existing["id"])
        note = None
        if kind == "ventas":
            if existing["convierte"]:
                note = (
                    "Esta línea pasa a «mes a mes»: deja de depender de unidades y de crecimiento."
                )
            if "coste_unitario" in target:
                price = Decimal(target.get("precio", "0"))
                if price <= 0:
                    errors.append(
                        _error(
                            n, None, None,
                            f"Fila {n}: «{name}» tiene coste por unidad pero no precio, y así no "
                            "se puede pasar a «mes a mes».",
                        )
                    )  # fmt: skip
                    continue
                pct = (Decimal(target["coste_unitario"]) / price * 100).quantize(FOUR)
                target["coste_pct"] = str(pct)
                note = (
                    note or ""
                ) + " Su coste por unidad se convierte en un porcentaje del precio."
            for key in ("importe_mensual", "unidades_mes", "precio", "coste_unitario"):
                target.pop(key, None)
            target["metodo"] = "serie"
            target["serie"] = texts
            target["crecimiento_mensual_pct"] = "0"
        else:
            if existing["convierte"]:
                note = "Este gasto pasa a «mes a mes»: su importe fijo deja de aplicarse."
            target.pop("importe_mensual", None)
            target["serie"] = texts
        summary.append(
            {
                **entry,
                "accion": "actualiza",
                "convierte": existing["convierte"],
                "nota": note.strip() if note else None,
            }
        )
    if errors:
        return _outcome(errors, [], None, months)
    try:
        updated = Plan.model_validate(data)
    except ValidationError as error:
        message = str(error.errors()[0]["msg"]).removeprefix("Value error, ")
        return _outcome([_error(None, None, None, message)], [], None, months)
    return _outcome([], summary, updated.model_dump(mode="json", exclude_none=True), months)


def _outcome(
    errors: list[dict[str, Any]],
    rows: list[dict[str, Any]],
    plan: dict[str, Any] | None,
    months: list[str],
) -> dict[str, Any]:
    changed = any(r["accion"] != "sin_cambios" for r in rows)
    return {
        "meses": months,
        "errores": errors,
        "filas": rows,
        "aplicable": not errors and changed,
        "plan": plan if not errors else None,
        "sin_cambios": not errors and not changed,
    }


# ------------------------------------------------------------------------------------ repartir


def repartir(total: Decimal, count: int, pesos: list[Decimal] | None = None) -> list[str]:
    """Reparte `total` en `count` partes en céntimos exactos: la suma es exactamente `total`.

    Sin pesos, a partes iguales. Con pesos (por ejemplo, las ventas reales de cada mes del año
    pasado), cada parte es proporcional. Los céntimos que sobran van a los meses con más resto."""
    if not 1 <= count <= 36:
        raise ValueError("El reparto es de 1 a 36 meses.")
    if total != total.quantize(Decimal("0.01")) or abs(total) >= MAX_MAGNITUDE:
        raise ValueError("El total tiene que tener como mucho dos decimales.")
    weights = pesos if pesos is not None else [Decimal(1)] * count
    if len(weights) != count:
        raise ValueError(f"Hay {len(weights)} pesos y {count} meses.")
    if any(w < 0 for w in weights) or sum(weights, ZERO) <= 0:
        raise ValueError("Los pesos no pueden ser negativos y tienen que sumar algo.")
    cents_total = int(abs(total) * 100)
    weight_sum = sum(weights, ZERO)
    shares = [Decimal(cents_total) * w / weight_sum for w in weights]
    floors = [int(s) for s in shares]
    order = sorted(range(count), key=lambda i: (-(shares[i] - floors[i]), i))
    for i in order[: cents_total - sum(floors)]:
        floors[i] += 1
    sign = -1 if total < 0 else 1
    try:
        return [money(Decimal(sign * c) / 100) for c in floors]
    except InvalidOperation as error:  # pragma: no cover - lo impide MAX_MAGNITUDE
        raise ValueError("El total es demasiado grande.") from error


__all__ = ["importar", "month_text", "repartir", "tabla_de"]
