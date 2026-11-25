"""Control fiscal de coherencia contable de Sentidiño BI+ (fase 05a): F01, IVA repercutido.

Compara, factura a factura, la cuota de IVA del documento con lo contabilizado en las cuentas
477 (Hacienda Pública, IVA repercutido, según el prefijo del Plan General). Es coherencia
contable interna: no compara con ninguna declaración (modelos 303 o 390), porque no hay
declaraciones cargadas, y sin los impuestos ni las etiquetas fiscales de Odoo no puede comprobar
tipos ni bases.

- Solo se evalúa si el cliente ha indicado su territorio y este es la península y Baleares: un
  cliente foral no recibe reglas estatales, y en Canarias, Ceuta y Melilla el impuesto indirecto
  es otro (IGIC, IPSI).
- Una diferencia de hasta `ROUNDING` por factura es redondeo, no error: se cuenta pero no abre
  hallazgo. Por encima, y de la materialidad del cliente, es una diferencia material.
"""

from collections import defaultdict
from datetime import date, timedelta
from decimal import Decimal
from typing import Any

from sqlalchemy import text
from sqlalchemy.orm import Session

from engine.bi_plus.fiscal import FORAL, TERRITORIES
from engine.bi_plus.rules import ZERO, Case, Group, Outcome, Rule, _impact, _plural, _top
from engine.bi_plus.rules_pb import _money, threshold

ROUNDING = Decimal("0.05")  # céntimos de diferencia por factura que se consideran redondeo
WINDOW_DAYS = 365


def f01(db: Session, tenant: Any, today: date) -> Outcome:
    territory = db.execute(
        text("SELECT territorio FROM tax_settings WHERE tenant_id = :t"), {"t": tenant}
    ).scalar_one_or_none()
    if territory is None:
        return Outcome(
            0,
            0,
            motivo="Falta indicar el territorio fiscal del cliente en Ajustes: no se evalúa nada.",
            forzado="NOT_TESTED",
        )
    if territory in FORAL:
        return Outcome(
            0,
            0,
            motivo=(
                f"{TERRITORIES[territory]}: no se aplica ninguna regla estatal; haría falta una"
                " regla de la Hacienda foral."
            ),
            forzado="NOT_APPLICABLE",
        )
    if territory != "peninsula_baleares":
        return Outcome(
            0,
            0,
            motivo=(
                f"{TERRITORIES[territory]}: el impuesto indirecto es otro (IGIC o IPSI) y esta"
                " regla de IVA no se aplica."
            ),
            forzado="NOT_APPLICABLE",
        )
    limit = threshold(db, tenant)
    since = today - timedelta(days=WINDOW_DAYS)
    rows = db.execute(
        text(
            "SELECT m.company_id, m.odoo_id, m.name, m.date, "
            "       m.amount_tax * CASE WHEN m.move_type = 'out_refund' THEN -1 ELSE 1 END, "
            "       COALESCE(-sum(l.balance) FILTER (WHERE a.code LIKE '477%'), 0) "
            "  FROM raw.account_move m "
            "  LEFT JOIN raw.account_move_line l ON l.tenant_id = m.tenant_id "
            "   AND l.move_id = m.odoo_id AND l.parent_state = 'posted' "
            "  LEFT JOIN raw.account_account a ON a.tenant_id = l.tenant_id "
            "   AND a.odoo_id = l.account_id "
            " WHERE m.tenant_id = :t AND m.state = 'posted' "
            "   AND m.move_type IN ('out_invoice', 'out_refund') "
            "   AND m.date > :since AND m.date <= :today AND m.amount_tax IS NOT NULL "
            " GROUP BY m.company_id, m.odoo_id, m.name, m.date, m.amount_tax, m.move_type"
        ),
        {"t": tenant, "since": since, "today": today},
    ).all()
    if not rows:
        return Outcome(
            0,
            0,
            motivo="No hay facturas de cliente publicadas en los últimos 12 meses.",
            forzado="NOT_APPLICABLE",
        )
    by_company: dict[int | None, list[Case]] = defaultdict(list)
    rounding: dict[int | None, int] = defaultdict(int)
    for company, move, name, day, expected, booked in rows:
        difference = Decimal(booked) - Decimal(expected)
        if abs(difference) < Decimal("0.005"):
            continue
        if abs(difference) <= ROUNDING:
            rounding[company] += 1
            continue
        if abs(difference) >= limit:
            by_company[company].append(Case("account.move", int(move), name, day, difference))
    groups = []
    for company, cases in by_company.items():
        total = sum((abs(c.importe or ZERO) for c in cases), ZERO)
        groups.append(
            Group(
                regla="F01",
                clave="iva_repercutido",
                empresa_id=company,
                titulo=_plural(
                    len(cases),
                    "factura con IVA repercutido que no cuadra con la cuenta 477",
                    "facturas con IVA repercutido que no cuadran con la cuenta 477",
                ),
                naturaleza="anomalia",
                severidad="alta",
                confianza="media",
                estado_regla="FAIL",
                importe_observado=total,
                hechos=[
                    "La cuota de IVA del documento no coincide con lo contabilizado en las cuentas"
                    " 477 de la misma factura, por más de un redondeo.",
                    f"Diferencia absoluta acumulada: {_money(total)}.",
                    f"Facturas con una diferencia de redondeo (hasta {ROUNDING} €), sin incidencia:"
                    f" {rounding[company]}.",
                ],
                hipotesis=[
                    "Una línea de IVA contabilizada en otra cuenta, o sin contabilizar.",
                    "Cuota con un tratamiento especial (recargo, inversión del sujeto pasivo,"
                    " exención) que esta comprobación no distingue.",
                ],
                falta_evidencia=[
                    "Impuestos y etiquetas fiscales de Odoo para comprobar tipos y bases.",
                    "Declaración presentada (modelos 303 y 390), si se quiere conciliar con ella.",
                ],
                impacto=_impact(
                    resultado=(None, "No evaluable sin el tratamiento fiscal de cada línea."),
                    balance=(total, "Cuota de IVA mal reflejada en Hacienda Pública."),
                    impuestos=(total, "Posible diferencia en la autoliquidación de IVA."),
                ),
                propuesta=(
                    "Abrir cada factura en Odoo y comprobar sus líneas de IVA. Si hay un"
                    " tratamiento especial, documentarlo y descartar el hallazgo con ese motivo."
                    " La app no presenta ni corrige declaraciones."
                ),
                prueba_cierre=(
                    "Al volver a ejecutar F01 la cuota de cada factura coincide con la cuenta 477,"
                    " o la excepción está descartada con su motivo."
                ),
                casos=_top(cases),
                total_casos=len(cases),
            )
        )
    return Outcome(len(rows), len(rows), groups)


RULES: dict[str, Rule] = {
    "F01": Rule("F01", 1, "IVA repercutido contra la cuenta 477", f01, needs_reconciled=True),
}
