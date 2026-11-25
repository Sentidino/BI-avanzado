"""Informe 15 · Cuánto podemos confiar en el forecast.

Cada instantánea semanal es un corte congelado: lo que se sabía ese día. Cuando vence el
horizonte (90 o 180 días después), lo previsto en el corte se compara con lo contratado de
verdad en esa ventana.

- Previsto en el corte: para cada oportunidad abierta con cierre previsto dentro de la ventana,
  importe pendiente de contratar por su probabilidad (la de Odoo, la misma regla que la
  previsión en vivo). El pendiente descuenta los pedidos confirmados hasta el día del corte.
- Real: base imponible de los pedidos confirmados dentro de la ventana. Se separa lo que viene
  de oportunidades conocidas al corte de lo que no era visible ese día (oportunidades creadas
  después o pedidos sin oportunidad).
- Error firmado = previsto - real. Se reparte entre sus causas sin dejar resto: fechas
  desplazadas, pérdidas, diferencia entre lo ponderado y lo contratado, contratación de
  operaciones sin fecha en la ventana y contratación no visible al corte.
- Calibración: por banda de probabilidad, qué proporción se contrató a tiempo. Solo entran las
  oportunidades abiertas conocidas al corte.

Sin instantáneas maduras, la vista sale «pendiente de maduración»: no se reconstruye el pasado
con datos de hoy.
"""

import uuid
from collections import defaultdict
from datetime import date, timedelta
from decimal import Decimal
from typing import Any

from sqlalchemy import text
from sqlalchemy.orm import Session

from engine.crm.activity import CONFIRMED, _ratio, _text
from engine.crm.period_reports import _base, _es, col, table
from engine.db import limit_statement_time

ZERO = Decimal(0)
HORIZONS = (90, 180)
MIN_WINDOWS = 4
TOLERANCE = Decimal("0.15")
SHOWN = 26
BANDS = (
    ("0 a 25 %", Decimal("0.25")),
    ("25 a 50 %", Decimal("0.50")),
    ("50 a 75 %", Decimal("0.75")),
    ("75 a 100 %", Decimal("1.01")),
)
CAUSES = {
    "desplazada": "Fechas desplazadas: seguía abierta al vencer la ventana",
    "perdida": "Pérdidas dentro de la ventana",
    "ganada_sin_pedido": "Ganada en Odoo sin pedido confirmado en la ventana",
    "sin_rastro": "Ya no figura en Odoo",
    "importe": "Contratadas a tiempo: diferencia entre lo ponderado y lo contratado",
    "fuera_fecha": "Contratado de operaciones sin fecha de cierre en la ventana",
    "no_visible": "Contratación no visible al corte",
}


def _band(probability: Decimal) -> str:
    return next(label for label, top in BANDS if probability < top)


def _load(
    db: Session, tenant: uuid.UUID, comercial: int | None
) -> tuple[
    dict[date, list[dict[str, Any]]],
    dict[int, list[tuple[date, Decimal]]],
    list[tuple[date, Decimal, int | None, int]],
    dict[int, tuple[str, date | None]],
]:
    """Cortes (abiertas de cada instantánea), pedidos por oportunidad, pedidos sin oportunidad
    conocida y estado actual de cada oportunidad."""
    params = {"t": tenant, "c": comercial}
    cuts: dict[date, list[dict[str, Any]]] = defaultdict(list)
    for row in db.execute(
        text(
            "SELECT (max(captured_at) OVER (PARTITION BY semana) AT TIME ZONE 'Europe/Madrid')"
            "           ::date, oportunidad_id, importe, probabilidad, fecha_prevista "
            "  FROM pipeline_snapshots "
            " WHERE tenant_id = :t AND estado = 'abierta' "
            "   AND (CAST(:c AS bigint) IS NULL OR comercial_id = :c)"
        ),
        params,
    ):
        cuts[row[0]].append(
            {
                "id": int(row[1]),
                "importe": Decimal(row[2]),
                "probabilidad": Decimal(row[3]),
                "fecha": row[4],
            }
        )
    by_opportunity: dict[int, list[tuple[date, Decimal]]] = defaultdict(list)
    orders: list[tuple[date, Decimal, int | None, int]] = []
    for row in db.execute(
        text(
            f"SELECT pedido_id, oportunidad_id, fecha, comercial_id, sum(base_empresa) "
            f"  FROM mart.fact_ventas WHERE tenant_id = :t AND estado IN {CONFIRMED} "
            f" GROUP BY pedido_id, oportunidad_id, fecha, comercial_id"
        ),
        params,
    ):
        amount = Decimal(row[4] or 0)
        if row[1] is not None:
            by_opportunity[int(row[1])].append((row[2], amount))
        if comercial is None or row[3] == comercial:
            orders.append((row[2], amount, row[1], int(row[0])))
    states = {
        int(row[0]): (str(row[1]), row[2])
        for row in db.execute(
            text(
                "SELECT oportunidad_id, estado, fecha_cierre FROM mart.fact_oportunidades "
                " WHERE tenant_id = :t"
            ),
            params,
        )
    }
    return cuts, by_opportunity, orders, states


def _evaluate(
    cut: date,
    horizon: int,
    known: list[dict[str, Any]],
    by_opportunity: dict[int, list[tuple[date, Decimal]]],
    orders: list[tuple[date, Decimal, int | None, int]],
    states: dict[int, tuple[str, date | None]],
) -> dict[str, Any]:
    """Una ventana madura: previsto en el corte, real y reparto del error por causa."""
    end = cut + timedelta(days=horizon)
    effect = {cause: ZERO for cause in CAUSES}
    count = {cause: 0 for cause in CAUSES}
    bands: dict[str, list[tuple[Decimal, bool]]] = defaultdict(list)
    forecast = real_known = ZERO
    ids = {row["id"] for row in known}
    for row in known:
        lines = by_opportunity.get(row["id"], [])
        before = sum((amount for day, amount in lines if day <= cut), ZERO)
        real = sum((amount for day, amount in lines if cut < day <= end), ZERO)
        pending = max(ZERO, row["importe"] - before)
        in_window = row["fecha"] is not None and cut < row["fecha"] <= end
        real_known += real
        if not in_window:
            if real:
                effect["fuera_fecha"] -= real
                count["fuera_fecha"] += 1
            continue
        weighted = pending * row["probabilidad"]
        forecast += weighted
        if pending > 0:
            bands[_band(row["probabilidad"])].append((row["probabilidad"], real > 0))
        state, closed = states.get(row["id"], ("sin_rastro", None))
        if real:
            cause, amount = "importe", weighted - real
        elif state == "sin_rastro":
            cause, amount = "sin_rastro", weighted
        elif state == "perdida" and closed is not None and closed <= end:
            cause, amount = "perdida", weighted
        elif state == "ganada" and closed is not None and closed <= end:
            cause, amount = "ganada_sin_pedido", weighted
        else:
            cause, amount = "desplazada", weighted
        effect[cause] += amount
        count[cause] += 1
    hidden = [o for o in orders if cut < o[0] <= end and o[2] not in ids]
    real_hidden = sum((o[1] for o in hidden), ZERO)
    effect["no_visible"] -= real_hidden
    count["no_visible"] += len({o[3] for o in hidden})
    total = real_known + real_hidden
    return {
        "corte": cut,
        "hasta": end,
        "previsto": forecast,
        "real_conocidas": real_known,
        "real_no_visible": real_hidden,
        "real": total,
        "error": forecast - total,
        "efecto": effect,
        "casos": count,
        "bandas": bands,
    }


def _verdict(windows: list[dict[str, Any]], effect: dict[str, Decimal]) -> tuple[str, str]:
    if len(windows) < MIN_WINDOWS:
        return (
            "Seguir observando",
            f"{len(windows)} ventanas evaluables; el criterio pide al menos {MIN_WINDOWS}.",
        )
    real = sum((w["real"] for w in windows), ZERO)
    error = sum((w["error"] for w in windows), ZERO)
    if real == 0:
        return "Seguir observando", "No hubo contratación en las ventanas evaluadas."
    if abs(error / real) <= TOLERANCE:
        return "Conservar", "La desviación acumulada no supera el 15 % de lo contratado."
    main = max(effect, key=lambda cause: abs(effect[cause]))
    direction = "previó de más" if error > 0 else "previó de menos"
    return "Revisar", f"El método {direction}. Causa con más peso: {CAUSES[main].lower()}."


def reliability(
    db: Session, tenant: uuid.UUID, today: date, comercial: int | None = None
) -> dict[str, Any]:
    limit_statement_time(db)
    cuts, by_opportunity, orders, states = _load(db, tenant, comercial)
    report = _base(
        "fiabilidad",
        "Cuánto podemos confiar en el forecast",
        "¿Cuánto se pareció lo previsto en cada corte a lo que se contrató después, y de dónde"
        " viene la diferencia?",
        today,
        today,
        today,
        comercial,
        db,
        tenant,
    )
    report["alcance"] = (
        report["alcance"].split(",")[0]
        + f", instantáneas semanales cuyo horizonte ha vencido a {_es(today)}."
    )
    first = min(cuts) if cuts else None
    summary, maturity, window_rows, cause_rows, band_rows = [], [], [], [], []
    advice: list[dict[str, Any]] = []
    for horizon in HORIZONS:
        label = f"{horizon} días"
        mature = sorted(c for c in cuts if c + timedelta(days=horizon) < today)
        windows = [
            _evaluate(cut, horizon, cuts[cut], by_opportunity, orders, states) for cut in mature
        ]
        ready = first + timedelta(days=horizon + 1) if first else None
        maturity.append(
            {
                "horizonte": label,
                "primera_instantanea": first.isoformat() if first else None,
                "evaluable_desde": ready.isoformat() if ready else None,
                "ventanas": len(windows),
                "estado": "Evaluable"
                if windows
                else ("Pendiente de maduración" if first else "Sin instantáneas"),
            }
        )
        if not windows:
            continue
        effect = {c: sum((w["efecto"][c] for w in windows), ZERO) for c in CAUSES}
        count = {c: sum(w["casos"][c] for w in windows) for c in CAUSES}
        real = sum((w["real"] for w in windows), ZERO)
        error = sum((w["error"] for w in windows), ZERO)
        last = windows[-1]
        verdict, reason = _verdict(windows, effect)
        summary.append(
            {
                "horizonte": label,
                "ventanas": len(windows),
                "ultimo_corte": last["corte"].isoformat(),
                "previsto": _text(last["previsto"]),
                "real": _text(last["real"]),
                "error": _text(last["error"]),
                "error_absoluto_medio": _text(
                    sum((abs(w["error"]) for w in windows), ZERO) / len(windows)
                ),
                "desviacion": _ratio(error, real),
            }
        )
        advice.append({"horizonte": label, "recomendacion": verdict, "motivo": reason})
        for w in reversed(windows[-SHOWN:]):
            window_rows.append(
                {
                    "horizonte": label,
                    "corte": w["corte"].isoformat(),
                    "hasta": w["hasta"].isoformat(),
                    "previsto": _text(w["previsto"]),
                    "real_conocidas": _text(w["real_conocidas"]),
                    "real_no_visible": _text(w["real_no_visible"]),
                    "real": _text(w["real"]),
                    "error": _text(w["error"]),
                }
            )
        main = max(effect, key=lambda cause: abs(effect[cause]))
        for cause, text_label in CAUSES.items():
            if count[cause] or effect[cause]:
                cause_rows.append(
                    {
                        "horizonte": label,
                        "causa": text_label,
                        "casos": count[cause],
                        "efecto": _text(effect[cause]),
                        "principal": "Sí" if cause == main and effect[cause] else None,
                    }
                )
        for band, _top in BANDS:
            cases = [case for w in windows for case in w["bandas"].get(band, [])]
            if cases:
                hits = sum(1 for _p, hit in cases if hit)
                band_rows.append(
                    {
                        "horizonte": label,
                        "banda": band,
                        "n": len(cases),
                        "probabilidad_media": _ratio(
                            sum((p for p, _hit in cases), ZERO), Decimal(len(cases))
                        ),
                        "contratada_a_tiempo": _ratio(Decimal(hits), Decimal(len(cases))),
                    }
                )
    report["evaluable"] = bool(summary)
    report["tablas"] = [
        table(
            "maduracion",
            "Qué se puede evaluar ya",
            "Una ventana se evalúa cuando ha vencido su horizonte desde el día del corte.",
            [
                col("horizonte", "Horizonte", "text"),
                col("primera_instantanea", "Primera instantánea", "date", "Ninguna"),
                col("evaluable_desde", "Evaluable desde", "date", "—"),
                col("ventanas", "Ventanas evaluables", "int"),
                col("estado", "Estado", "text"),
            ],
            maturity,
        ),
        table(
            "resumen",
            "Previsto frente a real",
            "Importes del último corte maduro; el error absoluto medio y la desviación, de"
            " todas las ventanas evaluables. Error firmado: previsto menos real.",
            [
                col("horizonte", "Horizonte", "text"),
                col("ventanas", "Ventanas evaluables", "int"),
                col("ultimo_corte", "Último corte maduro", "date"),
                col("previsto", "Previsto", "money"),
                col("real", "Real", "money"),
                col("error", "Error firmado", "money"),
                col("error_absoluto_medio", "Error absoluto medio", "money"),
                col("desviacion", "Desviación acumulada", "percent", "No evaluable"),
            ],
            summary,
        ),
        table(
            "recomendacion",
            "Qué hacer con el método",
            "Conservar, revisar o seguir observando, con un criterio fijo.",
            [
                col("horizonte", "Horizonte", "text"),
                col("recomendacion", "Recomendación", "text"),
                col("motivo", "Motivo", "text"),
            ],
            advice,
        ),
        table(
            "causas",
            "De dónde viene el error",
            "Reparto del error firmado de todas las ventanas. Positivo: se previó y no llegó."
            " Negativo: llegó y no estaba previsto. La suma es el error total.",
            [
                col("horizonte", "Horizonte", "text"),
                col("causa", "Causa", "text"),
                col("casos", "Casos", "int"),
                col("efecto", "Efecto en el error", "money"),
                col("principal", "Causa principal", "text", "—"),
            ],
            cause_rows,
        ),
        table(
            "bandas",
            "Calibración de la probabilidad",
            "Oportunidades abiertas en el corte con cierre previsto en la ventana. Una misma"
            " oportunidad cuenta una vez por cada corte en el que aparece.",
            [
                col("horizonte", "Horizonte", "text"),
                col("banda", "Banda de probabilidad", "text"),
                col("n", "Casos", "int"),
                col("probabilidad_media", "Probabilidad media asignada", "percent"),
                col("contratada_a_tiempo", "Contratada a tiempo", "percent"),
            ],
            band_rows,
        ),
        table(
            "ventanas",
            "Ventanas evaluadas",
            f"Las {SHOWN} más recientes de cada horizonte.",
            [
                col("horizonte", "Horizonte", "text"),
                col("corte", "Corte", "date"),
                col("hasta", "Hasta", "date"),
                col("previsto", "Previsto", "money"),
                col("real_conocidas", "Real de conocidas al corte", "money"),
                col("real_no_visible", "Real no visible al corte", "money"),
                col("real", "Real total", "money"),
                col("error", "Error firmado", "money"),
            ],
            window_rows,
        ),
    ]
    report["limitaciones"] = [
        "Un solo método evaluable: importe pendiente por la probabilidad de Odoo. No se guarda"
        " una previsión del comercial ni una referencia histórica, así que no hay comparación"
        " entre métodos.",
        "Las ventanas semanales se solapan: no son muestras independientes.",
        f"Criterio de la recomendación (estándar del producto): al menos {MIN_WINDOWS} ventanas"
        " y desviación acumulada de hasta el 15 % para conservar.",
        "El resultado de cada oportunidad se lee de Odoo hoy; si una oportunidad se reabrió"
        " después de cerrarse, cuenta con su estado actual.",
    ]
    if not summary:
        report["limitaciones"].insert(
            0,
            "Pendiente de maduración: ninguna instantánea tiene aún 90 días. Las instantáneas"
            " empiezan el día que se activó la previsión."
            if first
            else "No evaluable: todavía no hay instantáneas semanales.",
        )
    return report
