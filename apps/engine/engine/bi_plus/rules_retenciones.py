"""
Control de retenciones de Sentidiño BI+ (05b-9): F06, contra los modelos 111 y 115.

Compara, por empresa y periodo (trimestre o mes), las retenciones contabilizadas en el libro
con las declaradas en la versión eficaz del modelo. Residuo = contabilizado - declarado -
explicado; todavía no se registran desfases explicados, así que el explicado es 0,00. Una
coincidencia aritmética con un asiento es una pista, no una causa.

Qué cuentas del libro y qué casillas del modelo se comparan lo indica el cliente
(`tax_box_map`): el plan de cuentas no distingue por sí solo qué retenciones van al 111 y
cuáles al 115, y las casillas dependen del formulario. Sin esa correspondencia, sin
declaración o sin territorio fiscal de la empresa, el control queda «no probado»: nunca se
supone lo declarado.

Lo contabilizado es el **haber** de esas cuentas en el periodo (las retenciones
practicadas). El debe mezcla pagos a Hacienda y regularizaciones, y no se cuenta. La
comparación con los pagos y con el modelo 190 anual queda para después: este control no
concluye nada sobre ellos.

Una empresa en régimen foral no recibe esta comparación estatal.
"""

from collections import defaultdict
from datetime import date
from decimal import Decimal
from typing import Any

from sqlalchemy import text
from sqlalchemy.orm import Session

from engine.bi_plus import declaraciones
from engine.bi_plus.declaraciones import period_bounds
from engine.bi_plus.fiscal import FORAL, TERRITORIES, effective, profiles
from engine.bi_plus.rules import ZERO, Case, Group, Outcome, Rule, _impact, _plural, _top
from engine.bi_plus.rules_pb import _money, threshold

MODELS = ("111", "115")
TOLERANCE = Decimal("0.005")  # medio céntimo: por debajo, no hay diferencia
LABELS = {"111": "retenciones de trabajo y profesionales", "115": "retenciones de alquileres"}


def _booked(
    db: Session, tenant: Any, company: int, prefixes: list[str], start: date, end: date
) -> list[tuple[int, str, date, Decimal]]:
    """Retenciones practicadas por asiento: el haber de las cuentas indicadas."""
    rows = db.execute(
        text(
            "SELECT l.move_id, COALESCE(max(l.move_name), '#' || l.move_id::text), min(l.date), "
            "       sum(l.credit) "
            "  FROM raw.account_move_line l "
            "  JOIN raw.account_account a ON a.tenant_id = l.tenant_id "
            "   AND a.odoo_id = l.account_id "
            " WHERE l.tenant_id = :t AND l.parent_state = 'posted' AND l.company_id = :c "
            "   AND l.date BETWEEN :a AND :b AND a.code LIKE ANY (CAST(:p AS text[])) "
            " GROUP BY l.move_id HAVING sum(l.credit) <> 0"
        ),
        {"t": tenant, "c": company, "a": start, "b": end, "p": [f"{x}%" for x in prefixes]},
    ).all()
    return [(int(r[0]), r[1], r[2], Decimal(r[3])) for r in rows]


def f06(db: Session, tenant: Any, today: date) -> Outcome:
    declared_periods = db.execute(
        text(
            "SELECT DISTINCT empresa_id, modelo, ejercicio, periodo FROM tax_declarations "
            "WHERE tenant_id = :t AND modelo = ANY(:m) AND anulado IS NULL "
            "ORDER BY empresa_id, modelo, ejercicio, periodo"
        ),
        {"t": tenant, "m": list(MODELS)},
    ).all()
    if not declared_periods:
        return Outcome(
            0,
            0,
            motivo="No hay declaraciones de los modelos 111 o 115 cargadas: no se concilian las"
            " retenciones con lo declarado.",
            forzado="NOT_TESTED",
        )
    maps = {m: declaraciones.box_map(db, tenant, m, "retenciones") for m in MODELS}
    if not any(maps[m] for m in {row[1] for row in declared_periods}):
        return Outcome(
            len(declared_periods),
            0,
            motivo="Falta indicar qué casillas del modelo y qué cuentas del libro se comparan (en"
            " Declaraciones presentadas): sin ello no se puede conciliar.",
            forzado="NOT_TESTED",
        )
    limit = threshold(db, tenant)
    history = profiles(db, tenant)
    groups: list[Group] = []
    evaluated = 0
    below = 0
    skipped: dict[str, int] = defaultdict(int)
    for company, model, year, period in declared_periods:
        bounds = period_bounds(int(year), period)
        if bounds is None:
            skipped["con un periodo que este control no concilia (solo trimestres y meses)"] += 1
            continue
        start, end = bounds
        profile = effective(history.get(int(company), []), end)
        if profile is None or profile["territorio"] is None:
            skipped["de una empresa sin territorio fiscal en ese periodo"] += 1
            continue
        if profile["territorio"] in FORAL:
            skipped[
                f"en {TERRITORIES[profile['territorio']]}, donde no aplica la hacienda estatal"
            ] += 1
            continue
        mapping = declaraciones.map_at(maps[model], end)
        if mapping is None or not mapping["cuentas"]:
            skipped[f"del modelo {model} anteriores a la correspondencia indicada"] += 1
            continue
        version = declaraciones.effective(db, tenant, int(company), model, int(year), period)
        if version is None:
            skipped["con todas sus declaraciones anuladas"] += 1
            continue
        amounts = {c["casilla"]: Decimal(c["importe"]) for c in version["casillas"]}
        missing = [b for b in mapping["casillas"] if b not in amounts]
        if missing:
            skipped[f"sin las casillas {', '.join(missing)} en la declaración"] += 1
            continue
        declared = sum((amounts[b] for b in mapping["casillas"]), ZERO)
        entries = _booked(db, tenant, int(company), mapping["cuentas"], start, end)
        booked = sum((amount for _, _, _, amount in entries), ZERO)
        evaluated += 1
        residual = booked - declared
        if abs(residual) < TOLERANCE:
            continue
        if abs(residual) < limit:
            below += 1
            continue
        hint = [
            Case("account.move", move, name, day, amount)
            for move, name, day, amount in entries
            if residual > 0 and abs(amount - residual) < TOLERANCE
        ]
        groups.append(
            _group(
                int(company),
                model,
                int(year),
                period,
                booked,
                declared,
                residual,
                mapping,
                version,
                hint,
            )
        )
    notes = [
        f"{_plural(count, 'periodo', 'periodos')} no evaluado(s), {why}."
        for why, count in sorted(skipped.items())
    ]
    if below:
        notes.append(
            f"{_plural(below, 'periodo', 'periodos')} con una diferencia inferior a la"
            " materialidad, sin hallazgo."
        )
    reason = " ".join(notes) or None
    if evaluated == 0:
        outside = bool(skipped) and all("donde no aplica" in why for why in skipped)
        return Outcome(
            len(declared_periods),
            0,
            motivo=reason,
            forzado="NOT_APPLICABLE" if outside else "NOT_TESTED",
        )
    # Con periodos sin evaluar la población no está cubierta entera: no puede salir «conforme».
    return Outcome(len(declared_periods), evaluated, groups, motivo=reason)


def _group(
    company: int,
    model: str,
    year: int,
    period: str,
    booked: Decimal,
    declared: Decimal,
    residual: Decimal,
    mapping: dict[str, Any],
    version: dict[str, Any],
    hint: list[Case],
) -> Group:
    direction = "más" if residual > 0 else "menos"
    hechos = [
        f"Retenciones contabilizadas (haber de las cuentas {', '.join(mapping['cuentas'])}): "
        f"{_money(booked)} €.",
        f"Retenciones declaradas en las casillas {', '.join(mapping['casillas'])} del modelo"
        f" {model} ({period}, {year}), {version['tipo']} presentada el"
        f" {version['fecha_presentacion']}: {_money(declared)} €.",
        "Diferencia explicada con documentación: 0,00 € (todavía no se registran desfases"
        " explicados).",
        f"Diferencia pendiente de revisar: {_money(residual)} €: el libro recoge"
        f" {_money(abs(residual))} € {direction} que la declaración.",
        "Solo se cuenta el haber de las cuentas: los pagos a Hacienda y las regularizaciones"
        " (debe) no entran, y el pago efectivo no se comprueba en este control.",
    ]
    if hint:
        names = ", ".join(c.referencia or str(c.registro_id) for c in hint)
        hechos.append(
            f"La diferencia coincide con el importe de {names}: es una pista aritmética, no una"
            " causa."
        )
    else:
        hechos.append("Ningún asiento del periodo tiene un importe igual a la diferencia.")
    return Group(
        regla="F06",
        clave=f"{model}|{year}-{period}",
        empresa_id=company,
        titulo=(
            f"Las retenciones del libro difieren {_money(abs(residual))} € de la declaración del"
            f" {model} de {period} de {year}"
        ),
        naturaleza="anomalia",
        severidad="alta",
        confianza="media",
        estado_regla="FAIL",
        importe_observado=abs(residual),
        hechos=hechos,
        hipotesis=[
            "Una nómina o factura de profesional contabilizada en un periodo y declarada en otro.",
            "Retenciones de otro modelo contabilizadas en estas cuentas (por ejemplo, alquileres"
            " en las del trabajo).",
            "Una declaración sustitutiva o complementaria posterior que no se ha cargado.",
            "Una cuenta del libro que no está en la correspondencia indicada, o que sobra.",
        ],
        falta_evidencia=[
            f"Relación de perceptores y retenciones del {model} del periodo.",
            "Justificante de presentación de la declaración y, si existe, de sus correcciones.",
            "Confirmar que las cuentas y casillas indicadas son las de este modelo.",
        ],
        impacto=_impact(
            resultado=(None, "No evaluable sin conocer la causa de la diferencia."),
            balance=(abs(residual), "Saldo de Hacienda Pública, acreedora por retenciones."),
            impuestos=(abs(residual), "Posible diferencia en el ingreso de las retenciones."),
        ),
        propuesta=(
            "Abrir los asientos de la pista (si la hay) y comprobar su fecha y su perceptor. Si la"
            " diferencia es real, valorar con la asesoría si procede una declaración sustitutiva o"
            " complementaria. La aplicación no presenta ni corrige declaraciones."
        ),
        prueba_cierre=(
            "Al volver a ejecutar F06 las retenciones del libro coinciden con las declaradas, o la"
            " diferencia está explicada y el hallazgo descartado con su motivo."
        ),
        casos=_top(hint),
        total_casos=len(hint),
    )


RULES: dict[str, Rule] = {
    "F06": Rule(
        "F06",
        1,
        "Retenciones contabilizadas contra los modelos 111 y 115",
        f06,
        needs_reconciled=True,
    ),
}
