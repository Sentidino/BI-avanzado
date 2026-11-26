"""Control del impuesto sobre sociedades de Sentidiño BI+ (05b-10): F08, contra el modelo 200.

Reconstruye, por empresa y ejercicio, el puente del resultado contable a la base imponible y al
importe a ingresar (`sociedades.bridge`) y lo compara con lo declarado en la versión eficaz del
modelo 200 anual. Tres comparaciones, cada una solo si el cliente ha indicado sus casillas:

- **resultado contable:** el del libro frente al que declara el modelo;
- **base imponible:** resultado del libro más los ajustes con soporte, frente a la declarada. Si la
  diferencia no la explican ajustes con soporte, el hallazgo lo dice: es el impuesto deducido sin
  ajustes justificados;
- **importe a ingresar:** solo con un tipo verificado o un ajuste del cliente; sin él, no se evalúa.

Residuo = reconstruido - declarado. Una coincidencia aritmética es una pista, no una causa. Sin
declaración, sin casillas indicadas, sin territorio fiscal o sin resultado contable el control queda
«no probado»: nunca se supone lo declarado. En régimen foral no aplica. Queda fuera la comparación
con los pagos fraccionados presentados (modelo 202) y con el pago efectivo.
"""

from collections import defaultdict
from datetime import date
from decimal import Decimal
from typing import Any

from sqlalchemy import text
from sqlalchemy.orm import Session

from engine.bi_plus import declaraciones, sociedades
from engine.bi_plus.fiscal import FORAL, TERRITORIES, effective, profiles
from engine.bi_plus.rules import ZERO, Group, Outcome, Rule, _impact, _plural
from engine.bi_plus.rules_pb import _money, threshold

CONCEPTS = ("resultado_contable", "base_imponible", "a_ingresar")
TOLERANCE = Decimal("0.005")  # medio céntimo: por debajo, no hay diferencia
TITLES = {
    "resultado_contable": "El resultado contable del libro difiere {amount} € del declarado",
    "base_imponible": "La base imponible reconstruida difiere {amount} € de la declarada",
    "a_ingresar": "El importe a ingresar simulado difiere {amount} € del declarado",
}


def f08(db: Session, tenant: Any, today: date) -> Outcome:
    periods = db.execute(
        text(
            "SELECT DISTINCT empresa_id, ejercicio FROM tax_declarations "
            "WHERE tenant_id = :t AND modelo = '200' AND periodo = '0A' AND anulado IS NULL "
            "ORDER BY empresa_id, ejercicio"
        ),
        {"t": tenant},
    ).all()
    if not periods:
        return Outcome(
            0,
            0,
            motivo="No hay declaraciones anuales del modelo 200 cargadas: no se concilia el puente"
            " fiscal con lo declarado.",
            forzado="NOT_TESTED",
        )
    maps = {c: declaraciones.box_map(db, tenant, "200", c) for c in CONCEPTS}
    mapped = [c for c in CONCEPTS if maps[c]]
    if not mapped:
        return Outcome(
            len(periods),
            0,
            motivo="Falta indicar qué casillas del modelo 200 corresponden al resultado contable, a"
            " la base imponible o al importe a ingresar (en Declaraciones presentadas).",
            forzado="NOT_TESTED",
        )
    limit = threshold(db, tenant)
    history = profiles(db, tenant)
    population = len(periods) * len(mapped)
    groups: list[Group] = []
    evaluated = 0
    below = 0
    skipped: dict[str, int] = defaultdict(int)
    for company, year in periods:
        end = date(int(year), 12, 31)
        profile = effective(history.get(int(company), []), end)
        if profile is None or profile["territorio"] is None:
            skipped["de una empresa sin territorio fiscal en ese ejercicio"] += len(mapped)
            continue
        if profile["territorio"] in FORAL:
            name = TERRITORIES[profile["territorio"]]
            skipped[f"en {name}, donde no aplica el impuesto estatal"] += len(mapped)
            continue
        built = sociedades.bridge(db, tenant, today, int(company), int(year))
        bridge = built["puente"]
        if bridge is None:
            skipped["sin resultado contable publicado en el ejercicio"] += len(mapped)
            continue
        version = declaraciones.effective(db, tenant, int(company), "200", int(year), "0A")
        if version is None:
            skipped["con todas sus declaraciones anuladas"] += len(mapped)
            continue
        amounts = {c["casilla"]: Decimal(c["importe"]) for c in version["casillas"]}
        rebuilt = {
            "resultado_contable": bridge["resultado_contable"],
            "base_imponible": bridge["base_imponible"],
            "a_ingresar": bridge["a_ingresar"],
        }
        for concept in mapped:
            mapping = declaraciones.map_at(maps[concept], end)
            if mapping is None:
                skipped[f"anteriores a la correspondencia de {concept.replace('_', ' ')}"] += 1
                continue
            missing = [b for b in mapping["casillas"] if b not in amounts]
            if missing:
                skipped[f"sin las casillas {', '.join(missing)} en la declaración"] += 1
                continue
            if rebuilt[concept] is None:
                skipped["sin tipo de gravamen verificado, para el importe a ingresar"] += 1
                continue
            declared = sum((amounts[b] for b in mapping["casillas"]), ZERO)
            residual = Decimal(rebuilt[concept]) - declared
            evaluated += 1
            if abs(residual) < TOLERANCE:
                continue
            if abs(residual) < limit:
                below += 1
                continue
            groups.append(
                _group(
                    int(company), int(year), concept, residual, declared, mapping["casillas"],
                    version, bridge,
                )
            )  # fmt: skip
    notes = [
        f"{_plural(count, 'comparación', 'comparaciones')} no evaluada(s), {why}."
        for why, count in sorted(skipped.items())
    ]
    if below:
        notes.append(
            f"{_plural(below, 'comparación', 'comparaciones')} con una diferencia inferior a la"
            " materialidad, sin hallazgo."
        )
    reason = " ".join(notes) or None
    if evaluated == 0:
        outside = bool(skipped) and all("donde no aplica" in why for why in skipped)
        return Outcome(
            population,
            0,
            motivo=reason,
            forzado="NOT_APPLICABLE" if outside else "NOT_TESTED",
        )
    # Con comparaciones sin evaluar la población no está cubierta entera: no puede salir «conforme».
    return Outcome(population, evaluated, groups, motivo=reason)


def _group(
    company: int,
    year: int,
    concept: str,
    residual: Decimal,
    declared: Decimal,
    boxes: list[str],
    version: dict[str, Any],
    bridge: dict[str, Any],
) -> Group:
    amount = _money(abs(residual))
    direction = "más" if residual > 0 else "menos"
    hechos = [
        f"Puente fiscal del ejercicio {year}: resultado contable {bridge['resultado_contable']} €,"
        f" ajustes con soporte {bridge['total_ajustes']} €, base imponible"
        f" {bridge['base_imponible']} €.",
        f"Declarado en las casillas {', '.join(boxes)} del modelo 200, {version['tipo']} presentada"
        f" el {version['fecha_presentacion']}: {_money(declared)} €.",
        f"Diferencia pendiente de revisar: {_money(residual)} €: lo reconstruido es {amount} €"
        f" {direction} que lo declarado.",
    ]
    if concept == "base_imponible":
        gap = declared - Decimal(bridge["resultado_contable"])
        explained = Decimal(bridge["total_ajustes"])
        hechos.append(
            f"La base declarada se aparta {_money(gap)} € del resultado contable; los ajustes con"
            f" soporte registrados suman {_money(explained)} €, así que {_money(gap - explained)} €"
            " no tienen soporte registrado."
        )
    if concept == "a_ingresar":
        rate = bridge["tipo"]
        hechos.append(
            f"Cuota simulada {bridge['cuota']} € al {rate['valor']} % ({rate['origen']}), menos"
            f" {bridge['total_pagos']} € de pagos a cuenta con soporte."
        )
    return Group(
        regla="F08",
        clave=f"200|{year}|{concept}",
        empresa_id=company,
        titulo=TITLES[concept].format(amount=amount),
        naturaleza="anomalia",
        severidad="media" if concept == "resultado_contable" else "alta",
        confianza="media",
        estado_regla="FAIL",
        importe_observado=abs(residual),
        hechos=hechos,
        hipotesis=[
            "Un ajuste fiscal (gasto no deducible, reducción, deducción) que la declaración"
            " aplica y que no está registrado con su soporte.",
            "Un pago a cuenta o una retención que no se registró, o que se registró dos veces.",
            "Una declaración sustitutiva o complementaria posterior que no se ha cargado.",
            "Una casilla indicada que no es la que corresponde al concepto.",
        ],
        falta_evidencia=[
            "Papel de trabajo de la liquidación del impuesto, con cada ajuste y su documentación.",
            "Justificante de presentación y, si existe, de sus correcciones.",
            "Pagos fraccionados y retenciones acreditados del ejercicio.",
        ],
        impacto=_impact(
            resultado=(None, "No evaluable sin conocer la causa de la diferencia."),
            impuestos=(
                abs(residual) if concept == "a_ingresar" else None,
                "Posible diferencia en la liquidación del impuesto."
                if concept == "a_ingresar"
                else "El efecto en la cuota depende del tipo y de los ajustes que falten.",
            ),
        ),
        propuesta=(
            "Registrar en el puente los ajustes y pagos a cuenta que falten, cada uno con su"
            " soporte, y volver a ejecutar. Si la diferencia persiste, valorar con la asesoría si"
            " procede una declaración sustitutiva o complementaria. La aplicación no presenta ni"
            " corrige declaraciones."
        ),
        prueba_cierre=(
            "Al volver a ejecutar F08 lo reconstruido coincide con lo declarado, o la diferencia"
            " está explicada con ajustes con soporte y el hallazgo descartado con su motivo."
        ),
    )


RULES: dict[str, Rule] = {
    "F08": Rule(
        "F08",
        1,
        "Puente fiscal del impuesto sobre sociedades contra el modelo 200",
        f08,
        needs_reconciled=True,
    ),
}
