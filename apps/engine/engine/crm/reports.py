"""Informes comerciales con Claude: los datos.

El motor calcula y entrega las tablas de cada informe. Claude, si se le pide, solo las interpreta
(resumen, destacados, acciones y decisión). Las tablas se enseñan siempre, con o sin Claude.

Formato común de una tabla: id, titulo, descripcion, columnas (id, label, kind) y filas con esos
ids. Importes como texto con dos decimales; tantos por uno como texto con cuatro decimales.

- Informe 1 · Dirección comercial: previsión por comercial, equipo y total en las cuatro
  ventanas, contratado del periodo anterior a igual día, fuera de previsión y concentración.
- Informe 9 · Qué ha cambiado en la previsión: dos instantáneas semanales y una ventana fija de
  cierre (mes o trimestre). Cada oportunidad aporta su variación neta una sola vez.
"""

import uuid
from collections import defaultdict
from datetime import date, timedelta
from decimal import Decimal
from typing import Any

from sqlalchemy import text
from sqlalchemy.orm import Session

from engine.crm.forecast import (
    _contracted,
    _month_end,
    _ratio,
    _summary,
    _text,
    forecast,
    people_names,
)
from engine.db import limit_statement_time

ZERO = Decimal(0)
MONTHS = ("ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sept", "oct", "nov", "dic")
MONTH_NAMES = (
    "enero",
    "febrero",
    "marzo",
    "abril",
    "mayo",
    "junio",
    "julio",
    "agosto",
    "septiembre",
    "octubre",
    "noviembre",
    "diciembre",
)


def _es(day: date) -> str:
    """Fecha para leer, como la interfaz: «25 nov 2026». Los datos siguen en ISO."""
    return f"{day.day} {MONTHS[day.month - 1]} {day.year}"


SUMMARY_COLUMNS = [
    {"id": "objetivo", "label": "Objetivo", "kind": "money"},
    {"id": "contratado", "label": "Contratado", "kind": "money"},
    {"id": "cumplimiento", "label": "Cumplimiento", "kind": "percent"},
    {"id": "ponderado", "label": "Cartera ponderada", "kind": "money"},
    {"id": "prevision", "label": "Previsión total", "kind": "money"},
    {"id": "cobertura", "label": "Cobertura", "kind": "percent"},
    {"id": "deficit", "label": "Déficit", "kind": "money"},
]


def _dec(value: str | None) -> Decimal | None:
    return None if value is None else Decimal(value)


def _teams(db: Session, tenant: uuid.UUID) -> dict[int, str]:
    """Equipo de cada comercial según su oportunidad más reciente."""
    rows = db.execute(
        text(
            "SELECT DISTINCT ON (comercial_id) comercial_id, equipo FROM mart.fact_oportunidades "
            " WHERE tenant_id = :t AND comercial_id IS NOT NULL "
            " ORDER BY comercial_id, equipo IS NULL, fecha_creacion DESC NULLS LAST"
        ),
        {"t": tenant},
    ).all()
    return {int(r[0]): r[1] or "Sin equipo" for r in rows}


def _previous_same_day(window_id: str, today: date) -> tuple[date, date] | None:
    """Periodo anterior comparable, hasta el mismo día transcurrido: mes y trimestre."""
    if window_id == "mes":
        start = (today.replace(day=1) - timedelta(days=1)).replace(day=1)
        end = min(_month_end(start), start + timedelta(days=today.day - 1))
        return start, end
    if window_id == "trimestre":
        quarter_start = date(today.year, (today.month - 1) // 3 * 3 + 1, 1)
        prev_start = (
            date(quarter_start.year - 1, 10, 1)
            if quarter_start.month == 1
            else date(quarter_start.year, quarter_start.month - 3, 1)
        )
        elapsed = (today - quarter_start).days
        return prev_start, min(quarter_start - timedelta(days=1), prev_start + timedelta(elapsed))
    return None


def direction(db: Session, tenant: uuid.UUID, today: date) -> dict[str, Any]:
    """Informe 1. Solo para la administración: compara personas."""
    limit_statement_time(db)
    data = forecast(db, tenant, today)
    teams = _teams(db, tenant)
    tables: list[dict[str, Any]] = []
    previous: list[dict[str, Any]] = []
    for window in data["ventanas"]:
        rows: list[dict[str, Any]] = []
        by_team: dict[str, list[dict[str, Any]]] = defaultdict(list)
        for row in window["comerciales"]:
            team = teams.get(row["comercial_id"], "Sin equipo")
            by_team[team].append(row)
            rows.append(
                {
                    "nivel": "Comercial",
                    "nombre": row["comercial"],
                    "equipo": team,
                    "comercial_id": row["comercial_id"],
                    **{c["id"]: row[c["id"]] for c in SUMMARY_COLUMNS},
                }
            )
        for team, members in sorted(by_team.items()):
            # Se agregan importes y después se calculan los porcentajes. Sin objetivo de alguno
            # de sus miembros, el del equipo es No evaluable.
            objectives = [_dec(m["objetivo"]) for m in members]
            objective = (
                None
                if any(o is None for o in objectives)
                else sum((o for o in objectives if o is not None), ZERO)
            )
            summary = _summary(
                objective,
                sum((Decimal(m["contratado"]) for m in members), ZERO),
                sum((Decimal(m["ponderado"]) for m in members), ZERO),
            )
            rows.append(
                {
                    "nivel": "Equipo",
                    "nombre": team,
                    "equipo": team,
                    "comercial_id": None,
                    **{c["id"]: summary[c["id"]] for c in SUMMARY_COLUMNS},
                }
            )
        total = window["total"]
        tables.append(
            {
                "id": f"prevision-{window['id']}",
                "titulo": f"{window['nombre']} (del {_es(date.fromisoformat(window['desde']))} al"
                f" {_es(date.fromisoformat(window['hasta']))})",
                "descripcion": (
                    "Objetivo aprobado de meses enteros."
                    if window["objetivo_comparable"]
                    else "Ventana que parte meses: sin objetivo comparable, cobertura y déficit"
                    " No evaluable."
                ),
                "columnas": [
                    {"id": "nombre", "label": "Comercial o equipo", "kind": "text"},
                    {"id": "nivel", "label": "Nivel", "kind": "text"},
                    *SUMMARY_COLUMNS,
                ],
                "filas": rows,
                "pie": {
                    "nombre": "Total empresa",
                    "nivel": "Empresa",
                    **{c["id"]: total[c["id"]] for c in SUMMARY_COLUMNS},
                },
            }
        )
        span = _previous_same_day(window["id"], today)
        if span:
            done = _contracted(db, tenant, span[0], span[1])
            before = sum((value[0] for value in done.values()), ZERO)
            now = Decimal(total["contratado"])
            previous.append(
                {
                    "ventana": window["nombre"],
                    "periodo_anterior": f"Del {_es(span[0])} al {_es(span[1])}",
                    "contratado_anterior": _text(before),
                    "contratado": total["contratado"],
                    "variacion": _text(now - before),
                    "variacion_pct": _ratio(now - before, before),
                }
            )
    tables.append(
        {
            "id": "periodo-anterior",
            "titulo": "Contratado frente al periodo anterior, a igual día",
            "descripcion": "Solo contratado: la previsión pasada no se puede reconstruir sin"
            " instantánea de aquel corte.",
            "columnas": [
                {"id": "ventana", "label": "Ventana", "kind": "text"},
                {"id": "periodo_anterior", "label": "Periodo anterior", "kind": "text"},
                {"id": "contratado_anterior", "label": "Contratado entonces", "kind": "money"},
                {"id": "contratado", "label": "Contratado ahora", "kind": "money"},
                {"id": "variacion", "label": "Variación", "kind": "money"},
                {"id": "variacion_pct", "label": "Variación %", "kind": "percent"},
            ],
            "filas": previous,
        }
    )
    concentration = []
    for window in data["ventanas"]:
        for op in window["concentracion"]["operaciones"]:
            concentration.append(
                {
                    "ventana": window["nombre"],
                    "oportunidad_id": op["id"],
                    "oportunidad": op["nombre"],
                    "comercial": op["comercial"],
                    "cierre_previsto": op["fecha_prevista"],
                    "ponderado": op["ponderado"],
                    "peso_ventana": window["concentracion"]["peso"],
                }
            )
    tables.append(
        {
            "id": "concentracion",
            "titulo": "Operaciones que concentran la previsión",
            "descripcion": "Las tres mayores por cartera ponderada en cada ventana y el peso de"
            " las tres juntas.",
            "columnas": [
                {"id": "ventana", "label": "Ventana", "kind": "text"},
                {"id": "oportunidad", "label": "Oportunidad", "kind": "text"},
                {"id": "comercial", "label": "Comercial", "kind": "text"},
                {"id": "cierre_previsto", "label": "Cierre previsto", "kind": "date"},
                {"id": "ponderado", "label": "Ponderado", "kind": "money"},
                {"id": "peso_ventana", "label": "Peso de las tres", "kind": "percent"},
            ],
            "filas": concentration,
        }
    )
    out = data["fuera_de_prevision"]
    labels = {
        "sin_fecha": "Sin fecha de cierre",
        "fecha_vencida": "Fecha de cierre pasada",
        "sin_importe": "Sin importe",
    }
    tables.append(
        {
            "id": "fuera-de-prevision",
            "titulo": "Fuera de la previsión fechada",
            "descripcion": "No se mueven a ninguna ventana: se cuentan aparte.",
            "columnas": [
                {"id": "motivo", "label": "Motivo", "kind": "text"},
                {"id": "oportunidades", "label": "Oportunidades", "kind": "int"},
                {"id": "importe", "label": "Importe conocido", "kind": "money"},
            ],
            "filas": [
                {"motivo": labels[k], "oportunidades": v["oportunidades"], "importe": v["importe"]}
                for k, v in out.items()
            ],
        }
    )
    limitations = [
        f"Probabilidad: {data['metodo_probabilidad']}.",
        "Objetivos por equipo: suma de los de sus comerciales; si a alguno le falta, No evaluable.",
    ]
    if not any(t["filas"] for t in tables if t["id"].startswith("prevision-")):
        limitations.append("No hay comerciales con oportunidades ni pedidos.")
    return {
        "informe": "direccion",
        "titulo": "Dirección comercial y previsión por comercial",
        "pregunta": "¿Quién tiene cobertura suficiente y qué decisión necesita dirección esta"
        " semana?",
        "corte": today.isoformat(),
        "alcance": "Toda la empresa, por comercial y por equipo.",
        "tablas": tables,
        "comerciales": [
            {"id": person, "nombre": name}
            for person, name in sorted(people_names(db, tenant).items())
        ],
        "limitaciones": limitations,
    }


# ---------------------------------------------------------------------------------------------
# Informe 9


def _window_of(kind: str, week: date) -> tuple[date, date, str]:
    """Ventana fija de cierre: mes o trimestre que contiene el lunes del corte posterior."""
    if kind == "trimestre":
        start = date(week.year, (week.month - 1) // 3 * 3 + 1, 1)
        end = _month_end(date(start.year, start.month + 2, 1))
        return start, end, f"el {(start.month - 1) // 3 + 1}.º trimestre de {start.year}"
    start = week.replace(day=1)
    return start, _month_end(start), f"{MONTH_NAMES[start.month - 1]} de {start.year}"


def snapshot_weeks(db: Session, tenant: uuid.UUID) -> list[date]:
    rows = db.execute(
        text(
            "SELECT DISTINCT semana FROM pipeline_snapshots WHERE tenant_id = :t "
            "ORDER BY semana DESC LIMIT 60"
        ),
        {"t": tenant},
    ).all()
    return [r[0] for r in rows]


def _snapshot(db: Session, tenant: uuid.UUID, week: date) -> dict[int, dict[str, Any]]:
    rows = db.execute(
        text(
            "SELECT oportunidad_id, nombre, comercial_id, comercial, etapa, importe, "
            "       probabilidad, fecha_prevista, estado "
            "  FROM pipeline_snapshots WHERE tenant_id = :t AND semana = :w"
        ),
        {"t": tenant, "w": week},
    ).all()
    return {
        int(r[0]): {
            "nombre": r[1],
            "comercial_id": int(r[2]) if r[2] is not None else None,
            "comercial": r[3],
            "etapa": r[4],
            "importe": Decimal(r[5]),
            "probabilidad": Decimal(r[6]),
            "fecha": r[7],
            "estado": r[8],
        }
        for r in rows
    }


def _date_moves(db: Session, tenant: uuid.UUID, until: date, ids: list[int]) -> dict[int, int]:
    """Cuántas veces ha cambiado la fecha prevista de cada oportunidad en las instantáneas."""
    if not ids:
        return {}
    rows = db.execute(
        text(
            "SELECT oportunidad_id, count(DISTINCT fecha_prevista) FROM pipeline_snapshots "
            " WHERE tenant_id = :t AND semana <= :w AND oportunidad_id = ANY(:ids) "
            "   AND fecha_prevista IS NOT NULL GROUP BY oportunidad_id"
        ),
        {"t": tenant, "w": until, "ids": ids},
    ).all()
    return {int(r[0]): max(0, int(r[1]) - 1) for r in rows}


CATEGORY_LABELS = {
    "alta": "Altas",
    "entrada_fecha": "Entradas por fecha",
    "salida_fecha": "Salidas por cambio de fecha",
    "ganada": "Ganadas",
    "perdida": "Perdidas",
    "importe": "Cambios de importe",
    "perimetro": "Fuera del perímetro (ya no consta)",
}


def changes(
    db: Session,
    tenant: uuid.UUID,
    today: date,
    kind: str = "mes",
    week_a: date | None = None,
    week_b: date | None = None,
) -> dict[str, Any]:
    """Informe 9. Variación de la cartera abierta con cierre en la ventana entre dos cortes."""
    limit_statement_time(db)
    weeks = snapshot_weeks(db, tenant)
    week_b = week_b or (weeks[0] if weeks else None)
    if week_a is None and week_b is not None:
        earlier = [w for w in weeks if w < week_b]
        week_a = earlier[0] if earlier else None
    base: dict[str, Any] = {
        "informe": "cambios",
        "titulo": "Qué ha cambiado en la previsión",
        "pregunta": "¿Qué cambió en la previsión del periodo entre los dos cortes y qué decisión"
        " toma la reunión semanal?",
        "corte": today.isoformat(),
        "semanas": [w.isoformat() for w in weeks],
        "semana_a": week_a.isoformat() if week_a else None,
        "semana_b": week_b.isoformat() if week_b else None,
        "ventana": kind,
        "comerciales": [
            {"id": person, "nombre": name}
            for person, name in sorted(people_names(db, tenant).items())
        ],
    }
    if week_b is None or week_a is None or week_a not in weeks or week_b not in weeks:
        return {
            **base,
            "alcance": "Sin dos instantáneas comparables.",
            "evaluable": False,
            "tablas": [],
            "limitaciones": [
                "Comparación No evaluable: hace falta una instantánea de cada corte. Se guardan"
                " una por semana desde que se activó la previsión."
            ],
        }
    start, end, label = _window_of(kind, week_b)
    a, b = _snapshot(db, tenant, week_a), _snapshot(db, tenant, week_b)

    def in_window(row: dict[str, Any] | None) -> bool:
        return bool(
            row and row["estado"] == "abierta" and row["fecha"] and start <= row["fecha"] <= end
        )

    moves: list[dict[str, Any]] = []
    totals = {key: ZERO for key in CATEGORY_LABELS}
    weighted = {key: ZERO for key in CATEGORY_LABELS}
    probability_effect = ZERO
    opening = sum((r["importe"] for r in a.values() if in_window(r)), ZERO)
    closing = sum((r["importe"] for r in b.values() if in_window(r)), ZERO)
    opening_w = sum((r["importe"] * r["probabilidad"] for r in a.values() if in_window(r)), ZERO)
    closing_w = sum((r["importe"] * r["probabilidad"] for r in b.values() if in_window(r)), ZERO)
    for op_id in sorted(set(a) | set(b)):
        classified = _classify(a.get(op_id), b.get(op_id), in_window)
        if classified is None:
            continue
        category, delta, amount_w, prob_w, shown = classified
        totals[category] += delta
        weighted[category] += amount_w
        probability_effect += prob_w
        before, after = a.get(op_id), b.get(op_id)
        was, now = in_window(before), in_window(after)
        ref = after or before or {}
        moves.append(
            {
                "oportunidad_id": op_id,
                "oportunidad": ref.get("nombre"),
                "comercial_id": ref.get("comercial_id"),
                "comercial": ref.get("comercial"),
                "categoria": shown,
                "importe_antes": _text(before["importe"]) if was and before else None,
                "importe_despues": _text(after["importe"]) if now and after else None,
                "variacion": _text(delta),
                "impacto_ponderado": _text(amount_w + prob_w),
                "fecha_antes": _iso(before),
                "fecha_despues": _iso(after),
                "etapa_antes": before["etapa"] if before else None,
                "etapa_despues": after["etapa"] if after else None,
                "probabilidad_antes": _text4(before["probabilidad"]) if before else None,
                "probabilidad_despues": _text4(after["probabilidad"]) if after else None,
            }
        )
    displaced = _date_moves(db, tenant, week_b, [m["oportunidad_id"] for m in moves])
    for row in moves:
        row["cambios_de_fecha"] = displaced.get(row["oportunidad_id"], 0)
    moves.sort(key=lambda m: abs(Decimal(m["variacion"])), reverse=True)

    bridge = [
        {
            "concepto": "Cartera abierta al primer corte",
            "importe": _text(opening),
            "ponderado": _text(opening_w),
        }
    ]
    for key, label_text in CATEGORY_LABELS.items():
        bridge.append(
            {
                "concepto": label_text,
                "importe": _text(totals[key]),
                "ponderado": _text(weighted[key]),
            }
        )
    bridge.append(
        {
            "concepto": "Cambios de probabilidad",
            "importe": _text(ZERO),
            "ponderado": _text(probability_effect),
        }
    )
    bridge.append(
        {
            "concepto": "Cartera abierta al segundo corte",
            "importe": _text(closing),
            "ponderado": _text(closing_w),
        }
    )
    # Cuadre: el puente tiene que llevar del saldo inicial al final sin diferencias.
    if opening + sum(totals.values(), ZERO) != closing or (
        opening_w + sum(weighted.values(), ZERO) + probability_effect != closing_w
    ):
        raise RuntimeError("El puente de la previsión no cuadra.")

    repeated = [m for m in moves if m["cambios_de_fecha"] >= 2]
    limitations = [
        "Importe de cada instantánea: el esperado de la oportunidad; los pedidos parciales no se"
        " descuentan.",
        "La causa de cada cambio es la registrada en Odoo (fecha, etapa, importe o estado); el"
        " motivo de fondo es desconocido.",
    ]
    return {
        **base,
        "alcance": f"Oportunidades con cierre previsto en {label} (del {_es(start)} al"
        f" {_es(end)}). Cortes de las semanas del {_es(week_a)} y del {_es(week_b)}.",
        "evaluable": True,
        "tablas": [
            {
                "id": "puente",
                "titulo": "Del primer corte al segundo",
                "descripcion": "Cada oportunidad aporta su variación neta una sola vez.",
                "columnas": [
                    {"id": "concepto", "label": "Concepto", "kind": "text"},
                    {"id": "importe", "label": "Cartera", "kind": "money"},
                    {"id": "ponderado", "label": "Ponderado", "kind": "money"},
                ],
                "filas": bridge,
            },
            {
                "id": "movimientos",
                "titulo": "Oportunidades que han cambiado",
                "descripcion": "De mayor a menor variación. «Cambios de fecha»: veces que se ha"
                " movido el cierre en las instantáneas guardadas.",
                "columnas": [
                    {"id": "oportunidad", "label": "Oportunidad", "kind": "text"},
                    {"id": "comercial", "label": "Comercial", "kind": "text"},
                    {"id": "categoria", "label": "Qué ha pasado", "kind": "text"},
                    {
                        "id": "importe_antes",
                        "label": "Antes",
                        "kind": "money",
                        "vacio": "Fuera del periodo",
                    },
                    {
                        "id": "importe_despues",
                        "label": "Después",
                        "kind": "money",
                        "vacio": "Fuera del periodo",
                    },
                    {"id": "variacion", "label": "Variación", "kind": "money"},
                    {"id": "impacto_ponderado", "label": "Impacto ponderado", "kind": "money"},
                    {"id": "fecha_antes", "label": "Cierre antes", "kind": "date"},
                    {"id": "fecha_despues", "label": "Cierre después", "kind": "date"},
                    {"id": "cambios_de_fecha", "label": "Cambios de fecha", "kind": "int"},
                ],
                "filas": moves,
            },
        ],
        "desplazadas_repetidamente": [m["oportunidad_id"] for m in repeated],
        "limitaciones": limitations,
    }


Row = dict[str, Any]


def _iso(row: Row | None) -> str | None:
    return row["fecha"].isoformat() if row and row["fecha"] else None


def _classify(
    before: Row | None, after: Row | None, in_window: Any
) -> tuple[str, Decimal, Decimal, Decimal, str] | None:
    """Categoría, variación de cartera, efecto ponderado por importe, efecto por probabilidad y
    texto para la tabla. None si la oportunidad no toca la ventana o no ha cambiado."""
    was, now = in_window(before), in_window(after)
    if was and now and before and after:
        delta = after["importe"] - before["importe"]
        p_a, p_b = before["probabilidad"], after["probabilidad"]
        unchanged = (before["etapa"], before["fecha"]) == (after["etapa"], after["fecha"])
        if delta == 0 and p_a == p_b and unchanged:
            return None
        shown = CATEGORY_LABELS["importe"]
        if delta == 0:
            shown = "Cambio de probabilidad" if p_a != p_b else "Cambio de etapa o de fecha"
        return "importe", delta, delta * p_a, after["importe"] * (p_b - p_a), shown
    if was and before:
        if after is None:
            category = "perimetro"
        elif after["estado"] in ("ganada", "perdida"):
            category = str(after["estado"])
        else:
            category = "salida_fecha"
        lost = -before["importe"]
        return category, lost, lost * before["probabilidad"], ZERO, CATEGORY_LABELS[category]
    if now and after:
        category = "entrada_fecha" if before is not None else "alta"
        gained = after["importe"]
        return category, gained, gained * after["probabilidad"], ZERO, CATEGORY_LABELS[category]
    return None


def _text4(value: Decimal) -> str:
    return format(value.quantize(Decimal("0.0001")), "f")
