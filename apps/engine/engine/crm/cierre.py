"""Previsión de cierre: tres miradas al cierre del periodo (panel 3 de la primera versión).

- Declarada (techo): lo contratado más lo pendiente de las abiertas con cierre previsto en el
  periodo, sin ponderar. Es lo que diría que cerrará cada comercial si todo sale.
- Odoo: lo pendiente por la probabilidad predictiva de Odoo (la manual si no hay predictiva).
- Histórica: lo pendiente por la tasa real de cierre de su etapa en los últimos 24 meses (celda
  comercial y origen, o comercial, con al menos 20 cerradas; si no, la del equipo).
- Comerciales: lo pendiente por la probabilidad que puso cada comercial.

Lo contratado y lo pendiente siguen la regla de la previsión de contratación: contratado es la base
de los pedidos confirmados del periodo, y el pendiente de una oportunidad descuenta lo ya
contratado de ella. Odoo no guarda por qué etapas pasó cada oportunidad en lo que se sincroniza:
la tasa histórica usa la etapa actual de las cerradas (las perdidas, desde la etapa en que se
perdieron). Optimismo de un comercial = su probabilidad frente a la histórica, por su importe
abierto frente al ganado.
"""

import uuid
from calendar import monthrange
from collections import defaultdict
from datetime import date, timedelta
from decimal import Decimal
from typing import Any

from sqlalchemy import text
from sqlalchemy.orm import Session

from engine.crm.activity import CONFIRMED, _lead_url, _odoo_base, _person, _ratio, _text
from engine.crm.forecast import COMPANY, _targets
from engine.crm.leads import NO_SOURCE, ZERO, box_stats, money_median
from engine.crm.period_reports import _base, col, table
from engine.db import limit_statement_time

MIN_SAMPLE = 20
HISTORY_DAYS = 730
LIMIT = 100
HUNDRED = Decimal(100)


class Rates:
    """Tasa real de cierre por etapa alcanzada, con celdas cada vez más generales."""

    def __init__(self, closed: list[dict[str, Any]], stages: int) -> None:
        self.cells: dict[tuple[Any, ...], list[int]] = defaultdict(lambda: [0, 0])
        for lead in closed:
            for rank in range(lead["rank"] + 1):
                won = 1 if lead["ganada"] else 0
                for key in (
                    (rank,),
                    (rank, lead["comercial_id"]),
                    (rank, lead["comercial_id"], lead["origen"]),
                ):
                    cell = self.cells[key]
                    cell[0] += 1
                    cell[1] += won
        self.stages = stages

    def rate_for(self, rank: int, person: Any, source: str) -> tuple[Decimal, str, int]:
        for key, level in (
            ((rank, person, source), "comercial y origen"),
            ((rank, person), "comercial"),
        ):
            cell = self.cells.get(key)
            if cell and cell[0] >= MIN_SAMPLE:
                return Decimal(cell[1]) / Decimal(cell[0]), level, cell[0]
        cell = self.cells.get((rank,))
        if cell and cell[0]:
            return Decimal(cell[1]) / Decimal(cell[0]), "equipo", cell[0]
        return ZERO, "equipo", 0

    def team_rate(self, rank: int) -> tuple[Decimal | None, int]:
        cell = self.cells.get((rank,))
        return (Decimal(cell[1]) / Decimal(cell[0]), cell[0]) if cell and cell[0] else (None, 0)


def _probability_box(method: str, ratios: list[Decimal]) -> dict[str, Any]:
    """Cuartiles de una probabilidad (tanto por uno) como cadenas de cuatro decimales."""
    stats = box_stats([float(r) for r in ratios], digits=4)
    return {
        "metodo": method,
        "oportunidades": stats.pop("n"),
        **{key: None if value is None else f"{value:.4f}" for key, value in stats.items()},
    }


def optimism(
    manual: Decimal, historical: Decimal, amount_ratio: Decimal | None
) -> tuple[Decimal | None, str]:
    """Más de 1,15 es optimista, menos de 0,85 prudente. Sin base histórica, sin veredicto."""
    if not historical:
        return None, "Sin base"
    ratio = (manual / historical) * (amount_ratio or Decimal(1))
    label = (
        "Optimista"
        if ratio > Decimal("1.15")
        else "Prudente"
        if ratio < Decimal("0.85")
        else "Ajustado"
    )
    return ratio.quantize(Decimal("0.01")), label


def _target(
    db: Session, tenant: uuid.UUID, start: date, end: date, comercial: int | None
) -> Decimal | None:
    """Objetivo de contratación del periodo. Solo con meses enteros y objetivo en cada mes."""
    last_day = monthrange(end.year, end.month)[1]
    if start.day != 1 or end.day != last_day:
        return None
    months = (end.year - start.year) * 12 + end.month - start.month + 1
    targets = _targets(db, tenant, start, end)
    scope: dict[date, Decimal] = {}
    if comercial is not None:
        scope = {m: v for (p, m), v in targets.items() if p == comercial}
    else:
        company = {m: v for (p, m), v in targets.items() if p == COMPANY}
        if company:
            scope = company
        else:
            for (p, m), v in targets.items():
                if p != COMPANY:
                    scope[m] = scope.get(m, ZERO) + v
    return sum(scope.values(), ZERO) if len(scope) == months else None


def cierre(
    db: Session, tenant: uuid.UUID, today: date, start: date, end: date, comercial: int | None
) -> dict[str, Any]:
    limit_statement_time(db)
    params = {"t": tenant, "c": comercial, "a": start, "b": end}
    stage_rows = db.execute(
        text(
            "SELECT odoo_id, name FROM raw.crm_stage "
            "WHERE tenant_id = :t ORDER BY sequence, odoo_id"
        ),
        params,
    ).all()
    stages_from_odoo = bool(stage_rows)
    if not stages_from_odoo:
        # Sin etapas sincronizadas, las que usan las oportunidades, por identificador.
        stage_rows = db.execute(
            text(
                "SELECT DISTINCT o.etapa_id, COALESCE(o.etapa, 'Sin etapa') "
                "  FROM mart.fact_oportunidades o "
                " WHERE o.tenant_id = :t AND o.etapa_id IS NOT NULL ORDER BY 1"
            ),
            params,
        ).all()
    rank_of = {int(r[0]): i for i, r in enumerate(stage_rows)}
    stage_names = {int(r[0]): r[1] for r in stage_rows}

    # Cerradas de los últimos 24 meses de TODO el equipo: la tasa no se calcula con la cartera
    # de una sola persona.
    closed = [
        {
            "ganada": r[0] == "ganada",
            "comercial_id": r[1],
            "origen": r[2],
            "rank": len(rank_of) if r[0] == "ganada" else rank_of.get(r[3], 0),
        }
        for r in db.execute(
            text(
                "SELECT o.estado, o.comercial_id, COALESCE(o.origen, :sin), o.etapa_id "
                "  FROM mart.fact_oportunidades o WHERE o.tenant_id = :t "
                "   AND o.estado IN ('ganada', 'perdida') AND o.fecha_cierre >= :desde"
            ),
            {**params, "sin": NO_SOURCE, "desde": today - timedelta(days=HISTORY_DAYS)},
        )
    ]
    rates = Rates(closed, len(rank_of))

    open_rows = db.execute(
        text(
            "SELECT o.oportunidad_id, o.nombre, o.comercial_id, o.comercial, o.etapa_id, o.etapa, "
            "       o.ingreso_esperado, o.probabilidad, o.probabilidad_automatica, "
            "       o.fecha_prevista, COALESCE(o.origen, :sin), COALESCE(v.contratado, 0) "
            "  FROM mart.fact_oportunidades o "
            "  LEFT JOIN (SELECT oportunidad_id, sum(base_empresa) AS contratado "
            "               FROM mart.fact_ventas WHERE tenant_id = :t "
            f"                AND estado IN {CONFIRMED} AND oportunidad_id IS NOT NULL "
            "              GROUP BY oportunidad_id) v ON v.oportunidad_id = o.oportunidad_id "
            " WHERE o.tenant_id = :t AND o.estado = 'abierta' AND o.activa"
            + _person("o.comercial_id", comercial)
        ),
        {**params, "sin": NO_SOURCE},
    ).all()
    opportunities = []
    for r in open_rows:
        expected = Decimal(r[6] or 0)
        pending = max(ZERO, expected - Decimal(r[11]))
        manual_p = Decimal(r[7] or 0)
        odoo_p = Decimal(r[8]) if r[8] is not None else manual_p
        rank = rank_of.get(int(r[4]), 0) if r[4] is not None else 0
        rate, level, sample = rates.rate_for(rank, r[2], r[10])
        opportunities.append(
            {
                "id": int(r[0]),
                "nombre": r[1],
                "comercial_id": r[2],
                "comercial": r[3] or "Sin comercial",
                "etapa": r[5] or "Sin etapa",
                "importe": expected,
                "pendiente": pending,
                "fecha_prevista": r[9],
                "prob_comercial": manual_p,
                "prob_odoo": odoo_p,
                "tasa": rate,
                "nivel": level,
                "muestra": sample,
                "declarada": pending,
                "comerciales": pending * manual_p / HUNDRED,
                "odoo": pending * odoo_p / HUNDRED,
                "historica": pending * rate,
            }
        )
    # Con cierre previsto en el periodo; las vencidas sin cerrar también.
    in_period = [o for o in opportunities if o["fecha_prevista"] and o["fecha_prevista"] <= end]
    in_period.sort(key=lambda o: -o["declarada"])

    contracted_rows = db.execute(
        text(
            "SELECT comercial_id, COALESCE(sum(base_empresa), 0) FROM mart.fact_ventas "
            f"WHERE tenant_id = :t AND estado IN {CONFIRMED} AND fecha BETWEEN :a AND :b"
            + _person("comercial_id", comercial)
            + " GROUP BY comercial_id"
        ),
        params,
    ).all()
    contracted_by = {r[0]: Decimal(r[1]) for r in contracted_rows}
    contracted = sum(contracted_by.values(), ZERO)

    def total(kind: str, items: list[dict[str, Any]], base: Decimal) -> Decimal:
        return base + sum((o[kind] for o in items), ZERO)

    target = _target(db, tenant, start, end, comercial)
    methods = [
        ("Histórica", "historica", "Tasa real de cierre de cada etapa en los últimos 24 meses."),
        ("Odoo", "odoo", "Probabilidad predictiva de Odoo (la manual si no hay predictiva)."),
        ("Comerciales", "comerciales", "Importes por la probabilidad que puso cada comercial."),
        (
            "Declarada (techo)",
            "declarada",
            "Todo lo que tiene cierre previsto en el periodo, sin ponderar.",
        ),
    ]
    forecast_rows = []
    for label, key, note in methods:
        amount = total(key, in_period, contracted)
        forecast_rows.append(
            {
                "metodo": label,
                "prevision": _text(amount),
                "contratado": _text(contracted),
                "pendiente": _text(amount - contracted),
                "objetivo": _text(target),
                "cobertura": _ratio(amount, target) if target else None,
                "nota": note,
            }
        )

    # Por comercial: el optimismo mira TODA la cartera abierta de la persona, no solo el periodo.
    won_expected: dict[Any, list[Decimal]] = defaultdict(list)
    for r in db.execute(
        text(
            "SELECT comercial_id, ingreso_esperado FROM mart.fact_oportunidades "
            "WHERE tenant_id = :t AND estado = 'ganada' AND ingreso_esperado > 0 "
            "AND fecha_cierre >= :desde"
        ),
        {"t": tenant, "desde": today - timedelta(days=HISTORY_DAYS)},
    ):
        won_expected[r[0]].append(Decimal(r[1]))
    people: dict[Any, str] = {}
    for o in opportunities:
        people[o["comercial_id"]] = o["comercial"]
    names = {
        p["id"]: p["nombre"]
        for p in _base("cierre", "", "", today, start, end, comercial, db, tenant)["comerciales"]
    }
    for person_id in contracted_by:
        people.setdefault(person_id, names.get(person_id, f"Comercial n.º {person_id}"))
    person_rows: list[dict[str, Any]] = []
    declared_of: dict[str, Decimal] = {}
    for person_id, name in people.items():
        mine_all = [o for o in opportunities if o["comercial_id"] == person_id]
        mine = [o for o in in_period if o["comercial_id"] == person_id]
        base = contracted_by.get(person_id, ZERO)
        amount_ratio = None
        wins = won_expected.get(person_id, [])
        median_open = money_median([o["importe"] for o in mine_all if o["importe"] > 0])
        median_won = money_median(wins)
        if len(wins) >= 5 and median_open and median_won:
            amount_ratio = median_open / median_won
        ratio, label = optimism(
            sum((o["comerciales"] for o in mine_all), ZERO),
            sum((o["historica"] for o in mine_all), ZERO),
            amount_ratio,
        )
        if not mine_all and not base:
            continue
        person_rows.append(
            {
                "comercial": name,
                "contratado": _text(base),
                "prevision_historica": _text(total("historica", mine, base)),
                "prevision_odoo": _text(total("odoo", mine, base)),
                "prevision_declarada": _text(total("declarada", mine, base)),
                "optimismo": label
                if ratio is None
                else f"{label} ({str(ratio).replace('.', ',')}x)",
            }
        )
        declared_of[name] = total("declarada", mine, base)
    person_rows.sort(key=lambda r: declared_of[str(r["comercial"])], reverse=True)

    # Tasas del equipo por etapa abierta (las del orden de Odoo).
    stage_rate_rows = []
    for stage_id, rank in sorted(rank_of.items(), key=lambda item: item[1]):
        team_rate, team_sample = rates.team_rate(rank)
        stage_rate_rows.append(
            {
                "etapa": stage_names.get(stage_id, f"Etapa {stage_id}"),
                "tasa": _ratio(team_rate, 1) if team_rate is not None else None,
                "cerradas": team_sample,
            }
        )

    odoo = _odoo_base(db, tenant)
    listing = [
        {
            "oportunidad_id": o["id"],
            "oportunidad": o["nombre"],
            "comercial": o["comercial"],
            "etapa": o["etapa"],
            "fecha_prevista": o["fecha_prevista"].isoformat(),
            "importe": _text(o["importe"]),
            "probabilidad_comercial": _ratio(o["prob_comercial"], HUNDRED),
            "probabilidad_odoo": _ratio(o["prob_odoo"], HUNDRED),
            "probabilidad_historica": _ratio(o["tasa"], 1),
            "nivel_historico": f"{o['nivel']} (n = {o['muestra']})",
            "prevision_historica": _text(o["historica"]),
            "odoo": {"text": "Abrir", "href": _lead_url(odoo, o["id"])} if odoo else None,
        }
        for o in in_period[:LIMIT]
    ]
    fallback = sum(1 for o in in_period if o["nivel"] == "equipo")

    report = _base(
        "cierre",
        "Previsión de cierre",
        "¿Cuánto se cerrará en el periodo según el histórico, según Odoo y según los comerciales?",
        today,
        start,
        end,
        comercial,
        db,
        tenant,
    )
    report["evaluable"] = bool(in_period) or contracted > 0
    report["tablas"] = [
        table(
            "previsiones",
            "Las cuatro miradas al cierre del periodo",
            "Previsión = contratado del periodo + lo pendiente de las abiertas con cierre"
            " previsto en"
            " él, por la probabilidad de cada método. La declarada es el techo.",
            [
                col("metodo", "Método", "text"),
                col("prevision", "Previsión", "money"),
                col("contratado", "Contratado", "money"),
                col("pendiente", "Pendiente ponderado", "money"),
                col("objetivo", "Objetivo", "money", "Sin objetivo"),
                col("cobertura", "Cobertura del objetivo", "percent", "No evaluable"),
                col("nota", "Cómo se calcula", "text"),
            ],
            forecast_rows,
        ),
        table(
            "por_comercial",
            "Por comercial",
            "Optimismo = probabilidad propia frente a la histórica, por el importe medio abierto"
            " frente al ganado (con al menos 5 ganadas). Más de 1,15 es optimista; menos de 0,85,"
            " prudente.",
            [
                col("comercial", "Comercial", "text"),
                col("contratado", "Contratado", "money"),
                col("prevision_historica", "Previsión histórica", "money"),
                col("prevision_odoo", "Previsión de Odoo", "money"),
                col("prevision_declarada", "Previsión declarada", "money"),
                col("optimismo", "Optimismo", "text"),
            ],
            person_rows,
        ),
        table(
            "probabilidades",
            "Probabilidad de cierre por método",
            "Distribución de la probabilidad que asigna cada método a las oportunidades con cierre"
            " previsto en el periodo (no solo a las listadas). Una caja alta y estrecha es un"
            " método más optimista y más seguro de sí.",
            [
                col("metodo", "Método", "text"),
                col("oportunidades", "Oportunidades", "int"),
                col("minimo", "Mínimo", "percent", "No evaluable"),
                col("q1", "Primer cuartil", "percent", "No evaluable"),
                col("mediana", "Mediana", "percent", "No evaluable"),
                col("q3", "Tercer cuartil", "percent", "No evaluable"),
                col("maximo", "Máximo", "percent", "No evaluable"),
            ],
            [
                _probability_box("Comerciales", [o["prob_comercial"] / HUNDRED for o in in_period]),
                _probability_box("Odoo", [o["prob_odoo"] / HUNDRED for o in in_period]),
                _probability_box("Histórica", [o["tasa"] for o in in_period]),
            ],
        ),
        table(
            "tasas_etapa",
            "Tasa real de cierre por etapa alcanzada",
            "Del equipo, sobre las cerradas de los últimos 24 meses: de las que llegaron a la"
            " etapa,"
            " qué parte se ganó.",
            [
                col("etapa", "Etapa", "text"),
                col("tasa", "Tasa de cierre", "percent", "Sin cerradas"),
                col("cerradas", "Cerradas", "int"),
            ],
            stage_rate_rows,
        ),
        table(
            "oportunidades",
            "Oportunidades con cierre previsto en el periodo",
            f"Las {LIMIT} de más importe pendiente, también las vencidas sin cerrar.",
            [
                col("oportunidad", "Oportunidad", "text"),
                col("comercial", "Comercial", "text"),
                col("etapa", "Etapa", "text"),
                col("fecha_prevista", "Cierre previsto", "date"),
                col("importe", "Importe", "money"),
                col("probabilidad_comercial", "Probabilidad del comercial", "percent"),
                col("probabilidad_odoo", "Probabilidad de Odoo", "percent"),
                col("probabilidad_historica", "Probabilidad histórica", "percent"),
                col("nivel_historico", "Base de la histórica", "text", oculta=True),
                col("prevision_historica", "Previsión histórica", "money"),
                col("odoo", "Odoo", "link"),
            ],
            listing,
        ),
    ]
    report["limitaciones"] = [
        "La tasa histórica usa la etapa actual de las cerradas: Odoo no guarda por qué etapas pasó"
        " cada oportunidad en lo que se sincroniza. Las perdidas cuentan desde la etapa en que se"
        " perdieron.",
        f"Tasa histórica: celda comercial y origen, o comercial, con al menos {MIN_SAMPLE}"
        " cerradas;"
        f" si no, la del equipo ({fallback} de {len(in_period)} oportunidades del periodo usan la"
        " del equipo).",
        "El pendiente de cada oportunidad descuenta lo ya contratado de ella, para no contarlo dos"
        " veces: por eso estas cifras no son «ganado más importe esperado» de Odoo.",
    ]
    if not stages_from_odoo:
        report["limitaciones"].append(
            "No hay etapas sincronizadas de Odoo: su orden se toma por identificador, y puede"
            " no ser el del embudo."
        )
    if target is None:
        report["limitaciones"].append(
            "Sin objetivo: se compara solo con un periodo de meses enteros y con el objetivo"
            " aprobado en cada mes (Ajustes > Objetivos)."
        )
    return report
