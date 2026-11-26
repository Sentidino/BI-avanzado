"""
Controles de IVA de Sentidiño BI+ (05b-8): F04, libro contra el modelo 303, y F10,
rectificativas.

- **F04** compara, por empresa y periodo, la cuota de IVA repercutida que sale del libro
  (cuentas 477 de las facturas de cliente publicadas) con la declarada en la versión eficaz del
  modelo 303. Residuo = reconstruido - declarado - explicado. Todavía no se registran desfases
  explicados, así que el explicado es siempre 0,00. Una coincidencia aritmética con una factura
  es una pista, no una causa. Qué casillas del 303 forman la cuota devengada lo indica el
  cliente (`tax_box_map`): depende del formulario y no se escribe de memoria. Sin declaración,
  sin esa correspondencia o sin perfil fiscal de la empresa, el control queda «no probado»:
  nunca se supone lo declarado.
- **F10** busca facturas rectificativas cuyo IVA no se trató de forma coherente: una
  rectificativa de venta debe reducir la cuota repercutida (debe en la 477) y una de compra, el
  soportado (haber en la 472). Una rectificativa sin enlace a su factura de origen es una mejora
  de trazabilidad.

Los dos solo evalúan empresas con territorio de IVA estatal en la fecha del documento: en
régimen foral, Canarias, Ceuta y Melilla el impuesto es otro.
"""

from collections import defaultdict
from datetime import date, timedelta
from decimal import Decimal
from typing import Any

from sqlalchemy import text
from sqlalchemy.orm import Session

from engine.bi_plus import declaraciones
from engine.bi_plus.declaraciones import period_bounds
from engine.bi_plus.fiscal import TERRITORIES, effective, profiles
from engine.bi_plus.rules import ZERO, Case, Group, Outcome, Rule, _impact, _plural, _top
from engine.bi_plus.rules_pb import _money, threshold

WINDOW_DAYS = 365
STATE_TERRITORY = "peninsula_baleares"
TOLERANCE = Decimal("0.005")  # medio céntimo: por debajo, no hay diferencia


def _quota_by_invoice(
    db: Session, tenant: Any, company: int, start: date, end: date
) -> list[tuple[int, str, date, Decimal]]:
    rows = db.execute(
        text(
            "SELECT m.odoo_id, m.name, m.date, -sum(l.balance) "
            "  FROM raw.account_move_line l "
            "  JOIN raw.account_move m ON m.tenant_id = l.tenant_id AND m.odoo_id = l.move_id "
            "  JOIN raw.account_account a ON a.tenant_id = l.tenant_id "
            "   AND a.odoo_id = l.account_id "
            " WHERE l.tenant_id = :t AND l.parent_state = 'posted' AND m.state = 'posted' "
            "   AND m.move_type IN ('out_invoice', 'out_refund') AND a.code LIKE '477%' "
            "   AND l.company_id = :c AND m.date BETWEEN :a AND :b "
            " GROUP BY m.odoo_id, m.name, m.date"
        ),
        {"t": tenant, "c": company, "a": start, "b": end},
    ).all()
    return [(int(r[0]), r[1], r[2], Decimal(r[3])) for r in rows]


def f04(db: Session, tenant: Any, today: date) -> Outcome:
    declared_periods = db.execute(
        text(
            "SELECT DISTINCT empresa_id, ejercicio, periodo FROM tax_declarations "
            "WHERE tenant_id = :t AND modelo = '303' AND anulado IS NULL "
            "ORDER BY empresa_id, ejercicio, periodo"
        ),
        {"t": tenant},
    ).all()
    if not declared_periods:
        return Outcome(
            0,
            0,
            motivo="No hay declaraciones del modelo 303 cargadas: no se concilia el libro con"
            " lo declarado.",
            forzado="NOT_TESTED",
        )
    boxes_history = declaraciones.box_map(db, tenant, "303", "cuota_devengada")
    if not boxes_history:
        return Outcome(
            len(declared_periods),
            0,
            motivo="Falta indicar qué casillas del modelo 303 forman la cuota devengada (en"
            " Declaraciones presentadas): sin ello no se puede comparar con el libro.",
            forzado="NOT_TESTED",
        )
    limit = threshold(db, tenant)
    history = profiles(db, tenant)
    groups: list[Group] = []
    evaluated = 0
    below = 0
    skipped: dict[str, int] = defaultdict(int)
    for company, year, period in declared_periods:
        bounds = period_bounds(int(year), period)
        if bounds is None:
            skipped["con un periodo que este control no concilia (solo trimestres y meses)"] += 1
            continue
        start, end = bounds
        profile = effective(history.get(int(company), []), end)
        if profile is None or profile["territorio"] is None:
            skipped["de una empresa sin territorio fiscal en ese periodo"] += 1
            continue
        if profile["territorio"] != STATE_TERRITORY:
            skipped[f"en {TERRITORIES[profile['territorio']]}, donde no aplica el IVA estatal"] += 1
            continue
        boxes = declaraciones.boxes_at(boxes_history, end)
        if boxes is None:
            skipped["anteriores a la correspondencia de casillas indicada"] += 1
            continue
        version = declaraciones.effective(db, tenant, int(company), "303", int(year), period)
        if version is None:
            skipped["con todas sus declaraciones anuladas"] += 1
            continue
        amounts = {c["casilla"]: Decimal(c["importe"]) for c in version["casillas"]}
        missing = [b for b in boxes if b not in amounts]
        if missing:
            skipped[f"sin las casillas {', '.join(missing)} en la declaración"] += 1
            continue
        declared = sum((amounts[b] for b in boxes), ZERO)
        invoices = _quota_by_invoice(db, tenant, int(company), start, end)
        rebuilt = sum((quota for _, _, _, quota in invoices), ZERO)
        evaluated += 1
        residual = rebuilt - declared
        if abs(residual) < TOLERANCE:
            continue
        if abs(residual) < limit:
            below += 1
            continue
        hint = [
            Case("account.move", move, name, day, quota)
            for move, name, day, quota in invoices
            if residual > 0 and abs(quota - residual) < TOLERANCE
        ]
        groups.append(
            _f04_group(
                int(company), int(year), period, rebuilt, declared, residual, boxes, version, hint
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
        # Si lo único que quedó fuera es un régimen sin IVA estatal, el control no aplica.
        outside = bool(skipped) and all("donde no aplica" in why for why in skipped)
        return Outcome(
            len(declared_periods),
            0,
            motivo=reason,
            forzado="NOT_APPLICABLE" if outside else "NOT_TESTED",
        )
    # Con periodos sin evaluar la población no está cubierta entera: no puede salir «conforme».
    return Outcome(len(declared_periods), evaluated, groups, motivo=reason)


def _f04_group(
    company: int,
    year: int,
    period: str,
    rebuilt: Decimal,
    declared: Decimal,
    residual: Decimal,
    boxes: list[str],
    version: dict[str, Any],
    hint: list[Case],
) -> Group:
    direction = "más" if residual > 0 else "menos"
    hechos = [
        f"Cuota repercutida reconstruida del libro (cuentas 477): {_money(rebuilt)} €.",
        f"Cuota declarada en las casillas {', '.join(boxes)} del modelo 303 ({period}, {year}),"
        f" {version['tipo']} presentada el {version['fecha_presentacion']}: {_money(declared)} €.",
        "Diferencia explicada con documentación: 0,00 € (todavía no se registran desfases"
        " explicados).",
        f"Diferencia pendiente de revisar: {_money(residual)} €: el libro recoge"
        f" {_money(abs(residual))} € {direction} que la declaración.",
    ]
    if hint:
        names = ", ".join(c.referencia or str(c.registro_id) for c in hint)
        hechos.append(
            f"La diferencia coincide con la cuota de {names}: es una pista aritmética, no una"
            " causa."
        )
    else:
        hechos.append("Ninguna factura del periodo tiene una cuota igual a la diferencia.")
    return Group(
        regla="F04",
        clave=f"303|{year}-{period}",
        empresa_id=company,
        titulo=(
            f"El libro de IVA difiere {_money(abs(residual))} € de la declaración del 303 de"
            f" {period} de {year}"
        ),
        naturaleza="anomalia",
        severidad="alta",
        confianza="media",
        estado_regla="FAIL",
        importe_observado=abs(residual),
        hechos=hechos,
        hipotesis=[
            "Una entrega de los últimos días del periodo declarada en el siguiente, o al revés.",
            "Una factura rectificativa o un abono que no se reflejó en la declaración.",
            "Una operación contabilizada en 477 que la declaración trata en otra casilla.",
            "Una declaración sustitutiva o complementaria posterior que no se ha cargado.",
        ],
        falta_evidencia=[
            "Albarán o fecha de devengo de la operación que explique la diferencia.",
            "Justificante de presentación de la declaración y, si existe, de sus correcciones.",
            "Confirmar que las casillas indicadas son las que forman la cuota devengada.",
        ],
        impacto=_impact(
            resultado=(None, "No evaluable sin conocer la causa de la diferencia."),
            balance=(
                abs(residual),
                "Saldo de Hacienda Pública, IVA repercutido, distinto de lo declarado.",
            ),
            impuestos=(
                abs(residual),
                "Posible diferencia en la autoliquidación de IVA del periodo.",
            ),
        ),
        propuesta=(
            "Abrir las facturas de la pista (si la hay) y comprobar su fecha de devengo. Si la"
            " diferencia es real, valorar con la asesoría si procede una declaración sustitutiva o"
            " complementaria. La aplicación no presenta ni corrige declaraciones."
        ),
        prueba_cierre=(
            "Al volver a ejecutar F04 la cuota del libro coincide con la declarada, o la diferencia"
            " está explicada y el hallazgo descartado con su motivo."
        ),
        casos=_top(hint),
        total_casos=len(hint),
    )


def f10(db: Session, tenant: Any, today: date) -> Outcome:
    since = today - timedelta(days=WINDOW_DAYS)
    rows = db.execute(
        text(
            "SELECT m.company_id, m.odoo_id, m.name, m.date, m.move_type, m.reversed_entry_id, "
            "       COALESCE(sum(l.balance) FILTER (WHERE a.code LIKE '477%'), 0), "
            "       COALESCE(sum(l.balance) FILTER (WHERE a.code LIKE '472%'), 0) "
            "  FROM raw.account_move m "
            "  LEFT JOIN raw.account_move_line l ON l.tenant_id = m.tenant_id "
            "   AND l.move_id = m.odoo_id AND l.parent_state = 'posted' "
            "  LEFT JOIN raw.account_account a ON a.tenant_id = l.tenant_id "
            "   AND a.odoo_id = l.account_id "
            " WHERE m.tenant_id = :t AND m.state = 'posted' "
            "   AND m.move_type IN ('out_refund', 'in_refund') "
            "   AND m.date > :since AND m.date <= :today "
            " GROUP BY m.company_id, m.odoo_id, m.name, m.date, m.move_type, m.reversed_entry_id"
        ),
        {"t": tenant, "since": since, "today": today},
    ).all()
    if not rows:
        return Outcome(
            0,
            0,
            motivo="No hay facturas rectificativas publicadas en los últimos 12 meses.",
            forzado="NOT_APPLICABLE",
        )
    history = profiles(db, tenant)
    wrong: dict[int | None, list[Case]] = defaultdict(list)
    unlinked: dict[int | None, list[Case]] = defaultdict(list)
    evaluated = 0
    unscoped = 0
    for company, move, name, day, kind, origin, vat_out, vat_in in rows:
        profile = effective(history.get(company, []), day) if company is not None else None
        if profile is None or profile["territorio"] != STATE_TERRITORY:
            unscoped += 1
            continue
        evaluated += 1
        booked = Decimal(vat_out if kind == "out_refund" else vat_in)
        # Venta rectificada: la 477 va al debe (saldo positivo).
        # Compra rectificada: la 472 va al haber (saldo negativo).
        incoherent = booked < 0 if kind == "out_refund" else booked > 0
        if incoherent:
            wrong[company].append(Case("account.move", int(move), name, day, abs(booked)))
        if origin is None:
            unlinked[company].append(Case("account.move", int(move), name, day, None))
    groups = [_f10_wrong(company, cases) for company, cases in wrong.items()]
    groups += [_f10_unlinked(company, cases) for company, cases in unlinked.items()]
    reason = (
        f"{_plural(unscoped, 'rectificativa', 'rectificativas')} de empresas sin IVA estatal en su"
        " fecha, no evaluada(s)."
        if unscoped
        else None
    )
    if evaluated == 0:
        return Outcome(len(rows), 0, motivo=reason, forzado="NOT_APPLICABLE")
    return Outcome(len(rows), evaluated, groups, motivo=reason)


def _f10_wrong(company: int | None, cases: list[Case]) -> Group:
    total = sum((c.importe or ZERO for c in cases), ZERO)
    return Group(
        regla="F10",
        clave="signo_de_la_cuota",
        empresa_id=company,
        titulo=(
            f"{_plural(len(cases), 'rectificativa', 'rectificativas')} con la cuota de IVA en"
            " sentido contrario"
        ),
        naturaleza="error_confirmado",
        severidad="alta",
        confianza="media",
        estado_regla="FAIL",
        importe_observado=total,
        hechos=[
            "Una rectificativa de venta debe reducir la cuota repercutida (debe en la 477) y una de"
            " compra, el IVA soportado (haber en la 472).",
            "En estas rectificativas el IVA se contabilizó en el sentido contrario:"
            f" {_money(total)} € en total.",
        ],
        hipotesis=[
            "La factura se registró como una factura normal con importes negativos.",
            "La cuota se contabilizó a mano en una línea con el sentido invertido.",
        ],
        falta_evidencia=["La factura de origen y la causa de la rectificación."],
        impacto=_impact(
            resultado=(None, "No evaluable."),
            balance=(total, "IVA repercutido o soportado con signo contrario."),
            impuestos=(total * 2, "La autoliquidación puede estar desviada el doble de la cuota."),
        ),
        propuesta="Abrir cada rectificativa en Odoo y corregir el sentido de su línea de IVA.",
        prueba_cierre=(
            "Al volver a ejecutar F10 la cuota de cada rectificativa tiene el sentido correcto."
        ),
        casos=_top(cases),
        total_casos=len(cases),
    )


def _f10_unlinked(company: int | None, cases: list[Case]) -> Group:
    return Group(
        regla="F10",
        clave="sin_factura_de_origen",
        empresa_id=company,
        titulo=(
            f"{_plural(len(cases), 'rectificativa', 'rectificativas')} sin enlace a su factura"
            " de origen"
        ),
        naturaleza="mejora",
        severidad="leve",
        confianza="baja",
        estado_regla="REVIEW",
        importe_observado=None,
        hechos=["La rectificativa no está enlazada con la factura que corrige."],
        hipotesis=[
            "La factura de origen es anterior a Odoo o de otro sistema.",
            "Se creó la rectificativa a mano en lugar de como abono de la factura.",
        ],
        falta_evidencia=["Factura de origen, base y cuota modificadas, y periodos afectados."],
        impacto=_impact(
            resultado=(None, "No evaluable."),
            impuestos=(None, "Sin la factura de origen no se puede comprobar el periodo afectado."),
        ),
        propuesta="Enlazar cada rectificativa con su factura de origen desde Odoo.",
        prueba_cierre="Al volver a ejecutar F10 cada rectificativa tiene su factura de origen.",
        casos=_top(cases),
        total_casos=len(cases),
    )


RULES: dict[str, Rule] = {
    "F04": Rule("F04", 1, "Libro de IVA contra la declaración del 303", f04, needs_reconciled=True),
    "F10": Rule(
        "F10", 1, "Rectificativas con tratamiento coherente del IVA", f10, needs_reconciled=True
    ),
}
