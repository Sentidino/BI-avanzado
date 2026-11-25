"""Controles de balance, gasto anual y terceros (G05, P09, R03 y R08) de Sentidiño BI+.

Mismas reglas del juego que el resto: solo lectura, población elegible y materialidad del cliente.
"""

from collections import defaultdict
from datetime import date, timedelta
from decimal import Decimal
from typing import Any

from sqlalchemy import text
from sqlalchemy.orm import Session

from engine.bi_plus.rules import ZERO, Case, Group, Outcome, Rule, _impact, _plural, _top
from engine.bi_plus.rules_pb import COST_LINES, WINDOW_DAYS, _money, threshold
from engine.metrics.catalog import get_catalog

ANNUAL_SHARE = Decimal("0.9")  # parte del año en un solo mes para sospechar de un gasto anual
MIN_ACTIVE_MONTHS = 6  # meses con gasto en la empresa para poder hablar de «el resto del año»
CONCENTRATION = Decimal("0.4")  # parte de la cartera de un solo cliente


# ---------------------------------------------------------------------------------------------
# G05 · El balance cuadra: activo = pasivo + patrimonio + resultado


def g05(db: Session, tenant: Any, today: date) -> Outcome:
    limit = threshold(db, tenant)
    groups_of = {line.id: line.grupo for line in get_catalog().lineas.values()}
    rows = db.execute(
        text(
            "SELECT l.company_id, al.linea, sum(l.balance) "
            "  FROM raw.account_move_line l "
            "  LEFT JOIN account_lines al ON al.tenant_id = l.tenant_id "
            "   AND al.cuenta_id = l.account_id "
            " WHERE l.tenant_id = :t AND l.parent_state = 'posted' AND l.date <= :today "
            " GROUP BY l.company_id, al.linea"
        ),
        {"t": tenant, "today": today},
    ).all()
    if not rows:
        return Outcome(0, 0, motivo="No hay apuntes publicados.", forzado="NOT_APPLICABLE")
    by_company: dict[int | None, dict[str, Decimal]] = defaultdict(lambda: defaultdict(Decimal))
    for company, line, balance in rows:
        by_company[company][groups_of.get(line, "sin_asignar")] += Decimal(balance)
    names: dict[int | None, str] = dict(
        db.execute(
            text("SELECT odoo_id, name FROM raw.res_company WHERE tenant_id = :t"), {"t": tenant}
        ).all()
    )
    groups = []
    for company, sums in by_company.items():
        assets = sums["activo"]
        funding = -(sums["pasivo"] + sums["patrimonio"] + sums["resultado"])
        unassigned = sums["sin_asignar"]
        gap = assets - funding
        if abs(gap) < limit:
            continue
        groups.append(
            Group(
                regla="G05",
                clave="balance_descuadrado",
                empresa_id=company,
                titulo="El activo no es igual a pasivo, patrimonio y resultado",
                naturaleza="tecnica",
                severidad="critica",
                confianza="media" if unassigned else "alta",
                estado_regla="FAIL",
                importe_observado=abs(gap),
                hechos=[
                    f"Activo: {_money(assets)}. Pasivo, patrimonio y resultado: {_money(funding)}.",
                    f"Diferencia: {_money(gap)}.",
                    f"Saldo de cuentas sin línea de informe asignada: {_money(unassigned)}."
                    if unassigned
                    else "Todas las cuentas con apuntes tienen línea de informe asignada.",
                ],
                hipotesis=[
                    "Cuentas sin asignar a ninguna línea (Ajustes > Plan de cuentas) que rompen la"
                    " igualdad."
                    if unassigned
                    else "Apuntes incompletos en la copia: revisar la prueba de cuadre.",
                    "Una cuenta asignada a una línea que no le corresponde.",
                ],
                falta_evidencia=["Balance de situación de Odoo al mismo corte."],
                impacto=_impact(balance=(abs(gap), "El balance no cuadra por esta diferencia.")),
                propuesta=(
                    "Asignar las cuentas sin línea y revisar las asignaciones dudosas. Si la"
                    " diferencia persiste, repetir la sincronización y la prueba de cuadre."
                ),
                prueba_cierre="Al volver a ejecutar G05 activo y financiación coinciden.",
                casos=[Case("res.company", int(company or 0), names.get(company), today, abs(gap))],
                total_casos=1,
            )
        )
    return Outcome(len(by_company), len(by_company), groups)


# ---------------------------------------------------------------------------------------------
# P09 · Gasto de un año entero cargado en un solo mes


def p09(db: Session, tenant: Any, today: date) -> Outcome:
    limit = threshold(db, tenant)
    since = today - timedelta(days=WINDOW_DAYS)
    rows = db.execute(
        text(
            "SELECT l.company_id, a.odoo_id, a.code, a.name, date_trunc('month', l.date)::date, "
            "       sum(l.balance) "
            "  FROM raw.account_move_line l "
            "  JOIN raw.account_account a ON a.tenant_id = l.tenant_id "
            "   AND a.odoo_id = l.account_id "
            "  JOIN account_lines al ON al.tenant_id = l.tenant_id "
            "   AND al.cuenta_id = l.account_id AND al.linea = ANY(:lines) "
            " WHERE l.tenant_id = :t AND l.parent_state = 'posted' "
            "   AND l.date > :since AND l.date <= :today "
            "   AND COALESCE(a.code, '') !~ '^(61|71)' "
            " GROUP BY l.company_id, a.odoo_id, a.code, a.name, 5"
        ),
        {"t": tenant, "since": since, "today": today, "lines": list(COST_LINES)},
    ).all()
    if not rows:
        return Outcome(
            0, 0, motivo="No hay gastos en los últimos 12 meses.", forzado="NOT_APPLICABLE"
        )
    months: dict[int | None, set[date]] = defaultdict(set)
    accounts: dict[tuple[int | None, int], list[tuple[date, Decimal]]] = defaultdict(list)
    labels: dict[int, str] = {}
    for company, account, code, name, month, balance in rows:
        months[company].add(month)
        accounts[(company, int(account))].append((month, Decimal(balance)))
        labels[int(account)] = f"{code} {name}"
    by_company: dict[int | None, list[Case]] = defaultdict(list)
    evaluated = 0
    for (company, account), monthly in accounts.items():
        if len(months[company]) < MIN_ACTIVE_MONTHS:
            continue  # sin un año de actividad no se puede hablar de «el resto del año»
        evaluated += 1
        total = sum((abs(v) for _, v in monthly), ZERO)
        peak_month, peak = max(monthly, key=lambda item: abs(item[1]))
        if total >= limit and abs(peak) >= total * ANNUAL_SHARE and len(monthly) == 1:
            by_company[company].append(
                Case("account.account", account, labels[account], peak_month, abs(peak))
            )
    if not evaluated:
        return Outcome(
            len(accounts), 0,
            motivo="Hacen falta al menos 6 meses con gasto para valorar su reparto.",
            forzado="NOT_TESTED",
        )  # fmt: skip
    groups = []
    for company, cases in by_company.items():
        total = sum((c.importe or ZERO for c in cases), ZERO)
        groups.append(
            Group(
                regla="P09",
                clave="gasto_anual_en_un_mes",
                empresa_id=company,
                titulo=_plural(
                    len(cases),
                    "cuenta de gasto concentrada en un solo mes",
                    "cuentas de gasto concentradas en un solo mes",
                ),
                naturaleza="anomalia",
                severidad="leve",
                confianza="baja",
                estado_regla="REVIEW",
                importe_observado=total,
                hechos=[
                    "En los últimos 12 meses todo el gasto de estas cuentas cae en un único mes,"
                    " mientras la empresa tiene gasto en otros meses.",
                    f"Importe concentrado: {_money(total)}.",
                ],
                hipotesis=[
                    "Un gasto anual (seguro, cuota, licencia) que debería periodificarse.",
                    "Un gasto puntual legítimo.",
                ],
                falta_evidencia=["Documento y periodo de devengo de cada gasto."],
                impacto=_impact(
                    resultado=(
                        total,
                        "Resultado del mes peor y de los demás mejor si debe periodificarse.",
                    ),
                    caja=(None, "Sin efecto en caja."),
                ),
                propuesta=(
                    "Comprobar el periodo que cubre cada gasto y periodificarlo si abarca más de"
                    " un mes."
                ),
                prueba_cierre=(
                    "Cada gasto está periodificado o descartado con el motivo de que es puntual."
                ),
                casos=_top(cases),
                total_casos=len(cases),
            )
        )
    return Outcome(evaluated, evaluated, groups)


# ---------------------------------------------------------------------------------------------
# R03 · Apuntes de la cuenta de clientes sin cliente


def r03(db: Session, tenant: Any, today: date) -> Outcome:
    limit = threshold(db, tenant)
    population = int(
        db.execute(
            text(
                "SELECT count(*) FROM raw.account_move_line l "
                "JOIN raw.account_account a ON a.tenant_id = l.tenant_id "
                " AND a.odoo_id = l.account_id "
                "WHERE l.tenant_id = :t AND l.parent_state = 'posted' "
                "  AND a.account_type = 'asset_receivable'"
            ),
            {"t": tenant},
        ).scalar_one()
    )
    if not population:
        return Outcome(
            0, 0, motivo="No hay apuntes en cuentas de clientes.", forzado="NOT_APPLICABLE"
        )
    rows = db.execute(
        text(
            "SELECT l.company_id, l.odoo_id, l.move_name, l.date, l.balance "
            "  FROM raw.account_move_line l "
            "  JOIN raw.account_account a ON a.tenant_id = l.tenant_id "
            "   AND a.odoo_id = l.account_id "
            " WHERE l.tenant_id = :t AND l.parent_state = 'posted' "
            "   AND a.account_type = 'asset_receivable' AND l.partner_id IS NULL "
            "   AND abs(l.balance) >= :limit"
        ),
        {"t": tenant, "limit": limit},
    ).all()
    by_company: dict[int | None, list[Case]] = defaultdict(list)
    for company, line, name, day, balance in rows:
        by_company[company].append(
            Case("account.move.line", int(line), name, day, Decimal(balance))
        )
    groups = []
    for company, cases in by_company.items():
        total = sum((abs(c.importe or ZERO) for c in cases), ZERO)
        groups.append(
            Group(
                regla="R03",
                clave="sin_cliente",
                empresa_id=company,
                titulo=_plural(
                    len(cases),
                    "apunte de clientes sin cliente",
                    "apuntes de clientes sin cliente",
                ),
                naturaleza="anomalia",
                severidad="media",
                confianza="alta",
                estado_regla="REVIEW",
                importe_observado=total,
                hechos=[
                    "Son apuntes de la cuenta de clientes sin cliente asignado: no se pueden"
                    " cruzar con ninguna factura ni cobro de nadie.",
                    f"Importe absoluto acumulado: {_money(total)}.",
                ],
                hipotesis=[
                    "Cobro registrado en la cuenta de clientes sin indicar de quién es.",
                    "Asiento manual sin tercero.",
                ],
                falta_evidencia=["Justificante del cobro o del asiento."],
                impacto=_impact(
                    balance=(total, "Cartera y cobros sin identificar."),
                    caja=(None, "Sin efecto en caja por sí mismo."),
                ),
                propuesta="Asignar cada apunte a su cliente en Odoo y conciliarlo con su factura.",
                prueba_cierre="Al volver a ejecutar R03 no quedan apuntes de clientes sin cliente.",
                casos=_top(cases),
                total_casos=len(cases),
            )
        )
    return Outcome(population, population, groups)


# ---------------------------------------------------------------------------------------------
# R08 · Concentración elevada de la cartera en un cliente


def r08(db: Session, tenant: Any, today: date) -> Outcome:
    limit = threshold(db, tenant)
    rows = db.execute(
        text(
            "SELECT l.company_id, l.partner_id, p.name, sum(l.balance) "
            "  FROM raw.account_move_line l "
            "  JOIN raw.account_account a ON a.tenant_id = l.tenant_id "
            "   AND a.odoo_id = l.account_id "
            "  LEFT JOIN raw.res_partner p ON p.tenant_id = l.tenant_id "
            "   AND p.odoo_id = l.partner_id "
            " WHERE l.tenant_id = :t AND l.parent_state = 'posted' AND l.date <= :today "
            "   AND a.account_type = 'asset_receivable' AND l.partner_id IS NOT NULL "
            " GROUP BY l.company_id, l.partner_id, p.name HAVING sum(l.balance) > 0"
        ),
        {"t": tenant, "today": today},
    ).all()
    if not rows:
        return Outcome(0, 0, motivo="No hay cartera de clientes.", forzado="NOT_APPLICABLE")
    totals: dict[int | None, Decimal] = defaultdict(Decimal)
    for company, _partner, _name, balance in rows:
        totals[company] += Decimal(balance)
    by_company: dict[int | None, list[Case]] = defaultdict(list)
    for company, partner, name, balance in rows:
        share = Decimal(balance) / totals[company]
        if len(rows) > 1 and share >= CONCENTRATION and Decimal(balance) >= limit:
            by_company[company].append(
                Case("res.partner", int(partner), f"{name} ({share:.0%})", None, Decimal(balance))
            )
    groups = []
    for company, cases in by_company.items():
        total = sum((c.importe or ZERO for c in cases), ZERO)
        groups.append(
            Group(
                regla="R08",
                clave="concentracion",
                empresa_id=company,
                titulo=_plural(
                    len(cases),
                    "cliente concentra más del 40 % de la cartera",
                    "clientes concentran más del 40 % de la cartera cada uno",
                ),
                naturaleza="anomalia",
                severidad="leve",
                confianza="alta",
                estado_regla="REVIEW",
                importe_observado=total,
                hechos=[
                    "El saldo pendiente de estos clientes supera el 40 % de toda la cartera"
                    " pendiente de la empresa.",
                    f"Saldo de esos clientes: {_money(total)} de {_money(totals[company])}.",
                ],
                hipotesis=[
                    "Cliente principal del negocio (concentración conocida).",
                    "Facturación o cobros atrasados de un solo cliente.",
                ],
                falta_evidencia=["Calificación de riesgo y condiciones de pago pactadas."],
                impacto=_impact(
                    balance=(total, "Exposición a un único deudor."),
                    caja=(None, "Riesgo de caja si no paga; no evaluable aquí."),
                ),
                propuesta=(
                    "Valorar la exposición al cliente y, si procede, fijar un límite de crédito o"
                    " pedir garantías."
                ),
                prueba_cierre=(
                    "La concentración queda aceptada y documentada, o baja del umbral en la"
                    " siguiente ejecución."
                ),
                casos=_top(cases),
                total_casos=len(cases),
            )
        )
    return Outcome(len(rows), len(rows), groups)


RULES: dict[str, Rule] = {
    rule.id: rule
    for rule in (
        Rule("G05", 1, "El balance cuadra", g05, needs_reconciled=True),
        Rule("P09", 1, "Gasto anual en un solo mes", p09, needs_reconciled=True),
        Rule("R03", 1, "Apuntes de clientes sin cliente", r03),
        Rule("R08", 1, "Concentración de la cartera", r08, needs_reconciled=True),
    )
}
