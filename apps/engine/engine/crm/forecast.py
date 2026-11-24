"""Previsión de contratación por comercial: objetivo, contratado, cartera ponderada y cobertura.

Reglas (documento de CRM, apartado 3.1):

- Contratado: base imponible de los pedidos de venta confirmados, por fecha de confirmación.
- Cartera ponderada: para cada oportunidad abierta con cierre previsto en la ventana, importe
  pendiente de contratar por su probabilidad (la de Odoo). El pendiente descuenta los pedidos
  confirmados que ya cuelgan de esa oportunidad.
- Previsión total = contratado + cartera ponderada. Cobertura = previsión / objetivo.
  Déficit = máximo entre 0 y objetivo - previsión; si es negativo, excedente.
- Sin objetivo, o con ventanas que parten meses sin reparto aprobado, la cobertura y el
  déficit son «No evaluable» (None): nunca se inventa un objetivo prorrateado.
- Las oportunidades sin fecha, con fecha vencida o sin importe no se mueven a ninguna ventana:
  se cuentan aparte con su importe conocido.
"""

import uuid
from dataclasses import dataclass
from datetime import date, timedelta
from decimal import Decimal
from typing import Any

from sqlalchemy import text
from sqlalchemy.orm import Session

from engine.db import limit_statement_time

ZERO = Decimal(0)
CENT = Decimal("0.01")
COMPANY = 0  # objetivo de toda la empresa en sales_targets
CONFIRMED = "('sale', 'done')"


@dataclass(frozen=True)
class Window:
    id: str
    nombre: str
    start: date
    end: date
    # Solo las ventanas de meses enteros tienen objetivo comparable.
    whole_months: bool


def _month_end(day: date) -> date:
    following = date(day.year + day.month // 12, day.month % 12 + 1, 1)
    return following - timedelta(days=1)


def windows(today: date) -> list[Window]:
    """Mes y trimestre en curso, y 90 y 180 días desde mañana (la segunda incluye la primera)."""
    month_start = today.replace(day=1)
    quarter_start = date(today.year, (today.month - 1) // 3 * 3 + 1, 1)
    quarter_end = _month_end(date(quarter_start.year, quarter_start.month + 2, 1))
    tomorrow = today + timedelta(days=1)
    return [
        Window("mes", "Este mes", month_start, _month_end(today), True),
        Window("trimestre", "Este trimestre", quarter_start, quarter_end, True),
        Window("90d", "Próximos 90 días", tomorrow, tomorrow + timedelta(days=89), False),
        Window("180d", "Próximos 180 días", tomorrow, tomorrow + timedelta(days=179), False),
    ]


def _months(window: Window) -> list[date]:
    months, current = [], window.start.replace(day=1)
    while current <= window.end:
        months.append(current)
        current = _month_end(current) + timedelta(days=1)
    return months


def _text(value: Decimal | None) -> str | None:
    return None if value is None else format(value.quantize(CENT), "f")


def _ratio(numerator: Decimal, denominator: Decimal | None) -> str | None:
    if denominator is None or denominator == 0:
        return None
    return format((numerator / denominator).quantize(Decimal("0.0001")), "f")


def _targets(
    db: Session, tenant: uuid.UUID, start: date, end: date
) -> dict[tuple[int, date], Decimal]:
    rows = db.execute(
        text(
            "SELECT comercial_id, mes, importe FROM sales_targets "
            "WHERE tenant_id = :t AND mes BETWEEN :a AND :b"
        ),
        {"t": tenant, "a": start.replace(day=1), "b": end},
    ).all()
    return {(int(row[0]), row[1]): Decimal(row[2]) for row in rows}


def _contracted(
    db: Session, tenant: uuid.UUID, start: date, end: date
) -> dict[int | None, tuple[Decimal, Decimal]]:
    """Contratado por comercial: total y la parte sin oportunidad asociada."""
    rows = db.execute(
        text(
            f"SELECT comercial_id, COALESCE(sum(base_empresa), 0), "
            f"       COALESCE(sum(base_empresa) FILTER (WHERE oportunidad_id IS NULL), 0) "
            f"  FROM mart.fact_ventas "
            f" WHERE tenant_id = :t AND estado IN {CONFIRMED} AND fecha BETWEEN :a AND :b "
            f" GROUP BY comercial_id"
        ),
        {"t": tenant, "a": start, "b": end},
    ).all()
    return {row[0]: (Decimal(row[1]), Decimal(row[2])) for row in rows}


def _open_opportunities(db: Session, tenant: uuid.UUID) -> list[dict[str, Any]]:
    """Abiertas, con lo ya contratado de cada una descontado de su importe."""
    rows = db.execute(
        text(
            f"""
            SELECT o.oportunidad_id, o.nombre, o.comercial_id, o.comercial, o.etapa,
                   o.ingreso_esperado, o.probabilidad, o.fecha_prevista,
                   COALESCE(v.contratado, 0)
              FROM mart.fact_oportunidades o
              LEFT JOIN (
                    SELECT oportunidad_id, sum(base_empresa) AS contratado
                      FROM mart.fact_ventas
                     WHERE tenant_id = :t AND estado IN {CONFIRMED} AND oportunidad_id IS NOT NULL
                     GROUP BY oportunidad_id
                   ) v ON v.oportunidad_id = o.oportunidad_id
             WHERE o.tenant_id = :t AND o.estado = 'abierta' AND o.activa
            """
        ),
        {"t": tenant},
    ).all()
    result = []
    for row in rows:
        expected = Decimal(row[5] or 0)
        pending = max(ZERO, expected - Decimal(row[8]))
        result.append(
            {
                "id": int(row[0]),
                "nombre": row[1],
                "comercial_id": row[2],
                "comercial": row[3],
                "etapa": row[4],
                "importe": expected,
                "pendiente": pending,
                "probabilidad": Decimal(row[6] or 0) / 100,
                "fecha_prevista": row[7],
            }
        )
    return result


def people_names(db: Session, tenant: uuid.UUID) -> dict[int, str]:
    """Nombre de cada comercial según su registro más reciente (si se renombra, manda el actual)."""
    rows = db.execute(
        text(
            "SELECT DISTINCT ON (comercial_id) comercial_id, comercial FROM ("
            "  SELECT comercial_id, comercial, fecha_creacion::date AS fecha"
            "    FROM mart.fact_oportunidades WHERE tenant_id = :t"
            "  UNION ALL SELECT comercial_id, comercial, fecha"
            "    FROM mart.fact_ventas WHERE tenant_id = :t"
            ") x WHERE comercial_id IS NOT NULL"
            " ORDER BY comercial_id, comercial IS NULL, fecha DESC NULLS LAST"
        ),
        {"t": tenant},
    ).all()
    return {int(row[0]): str(row[1] or f"Comercial n.º {row[0]}") for row in rows}


def _summary(
    objective: Decimal | None, contracted: Decimal, weighted: Decimal
) -> dict[str, str | None]:
    forecast = contracted + weighted
    balance = None if objective is None else objective - forecast
    return {
        "objetivo": _text(objective),
        "contratado": _text(contracted),
        "cumplimiento": _ratio(contracted, objective),
        "ponderado": _text(weighted),
        "prevision": _text(forecast),
        "cobertura": _ratio(forecast, objective),
        "deficit": None if balance is None else _text(max(ZERO, balance)),
        "excedente": None if balance is None else _text(max(ZERO, -balance)),
    }


def forecast(
    db: Session, tenant: uuid.UUID, today: date, comercial: int | None = None
) -> dict[str, Any]:
    """Previsión por ventana y por comercial. Con `comercial`, solo esa persona."""
    limit_statement_time(db)
    spans = windows(today)
    people = people_names(db, tenant)
    if comercial is not None:
        people = {comercial: people.get(comercial, f"Comercial n.º {comercial}")}
    targets = _targets(db, tenant, min(w.start for w in spans), max(w.end for w in spans))
    opportunities = [
        o
        for o in _open_opportunities(db, tenant)
        if comercial is None or o["comercial_id"] == comercial
    ]

    result_windows = []
    for window in spans:
        # Lo contratado solo puede estar entre el inicio de la ventana y hoy.
        contracted = (
            _contracted(db, tenant, window.start, min(window.end, today))
            if window.start <= today
            else {}
        )
        # Cartera: cierre previsto desde hoy (lo anterior está vencido) hasta el fin.
        pipeline_start = max(window.start, today)
        in_window = [
            o
            for o in opportunities
            if o["fecha_prevista"] is not None
            and pipeline_start <= o["fecha_prevista"] <= window.end
            and o["pendiente"] > 0
        ]

        def weighted_of(person: int | None, chosen: list[dict[str, Any]] = in_window) -> Decimal:
            return sum(
                (
                    o["pendiente"] * o["probabilidad"]
                    for o in chosen
                    if person is None or o["comercial_id"] == person
                ),
                ZERO,
            )

        def objective_of(person: int, window: Window = window) -> Decimal | None:
            if not window.whole_months:
                return None
            values = [targets.get((person, month)) for month in _months(window)]
            return (
                None
                if any(v is None for v in values)
                else sum((v for v in values if v is not None), ZERO)
            )

        rows = []
        for person, name in sorted(people.items(), key=lambda item: item[1]):
            done = contracted.get(person, (ZERO, ZERO))[0]
            rows.append(
                {
                    "comercial_id": person,
                    "comercial": name,
                    **_summary(objective_of(person), done, weighted_of(person)),
                }
            )

        total: dict[str, Any]
        if comercial is None:
            total_contracted = sum((value[0] for value in contracted.values()), ZERO)
            total = _summary(objective_of(COMPANY), total_contracted, weighted_of(None))
            without = sum((value[1] for value in contracted.values()), ZERO)
        else:
            total = rows[0] if rows else _summary(None, ZERO, ZERO)
            without = contracted.get(comercial, (ZERO, ZERO))[1]

        ranked = sorted(in_window, key=lambda o: o["pendiente"] * o["probabilidad"], reverse=True)
        top = ranked[:3]
        weighted_total = weighted_of(None)
        result_windows.append(
            {
                "id": window.id,
                "nombre": window.nombre,
                "desde": window.start.isoformat(),
                "hasta": window.end.isoformat(),
                "objetivo_comparable": window.whole_months,
                "total": {
                    key: value
                    for key, value in total.items()
                    if key not in ("comercial_id", "comercial")
                },
                "comerciales": rows if comercial is None else [],
                "contratado_sin_oportunidad": _text(without),
                "oportunidades": len(in_window),
                "concentracion": {
                    "operaciones": [
                        {
                            "id": o["id"],
                            "nombre": o["nombre"],
                            "comercial": o["comercial"],
                            "fecha_prevista": o["fecha_prevista"].isoformat(),
                            "ponderado": _text(o["pendiente"] * o["probabilidad"]),
                        }
                        for o in top
                    ],
                    "peso": _ratio(
                        sum((o["pendiente"] * o["probabilidad"] for o in top), ZERO), weighted_total
                    ),
                },
            }
        )

    def bucket(chosen: list[dict[str, Any]]) -> dict[str, Any]:
        return {
            "oportunidades": len(chosen),
            "importe": _text(sum((o["importe"] for o in chosen), ZERO)),
        }

    return {
        "corte": today.isoformat(),
        "metodo_probabilidad": "probabilidad de cada oportunidad en Odoo",
        "ventanas": result_windows,
        "fuera_de_prevision": {
            "sin_fecha": bucket(
                [o for o in opportunities if o["fecha_prevista"] is None and o["importe"] > 0]
            ),
            "fecha_vencida": bucket(
                [
                    o
                    for o in opportunities
                    if o["fecha_prevista"] is not None
                    and o["fecha_prevista"] < today
                    and o["importe"] > 0
                ]
            ),
            "sin_importe": bucket([o for o in opportunities if o["importe"] <= 0]),
        },
    }
