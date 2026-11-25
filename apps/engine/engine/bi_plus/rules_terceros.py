"""Controles de clientes (R), proveedores (A) y caja (C) de Sentidiño BI+.

Mismas reglas del juego que `rules.py` y `rules_pb.py`: solo lectura, población elegible y la
materialidad del cliente. Los datos personales no se guardan en la evidencia: de un tercero solo
se muestra su nombre comercial, nunca el NIF, el correo ni el teléfono.
"""

from collections import defaultdict
from collections.abc import Sequence
from datetime import date, timedelta
from decimal import Decimal
from typing import Any

from sqlalchemy import text
from sqlalchemy.orm import Session

from engine.bi_plus.rules import ZERO, Case, Group, Outcome, Rule, _impact, _plural, _top
from engine.bi_plus.rules_pb import _money, threshold

OLD_DEBT_DAYS = 365
NORM_REF = "regexp_replace(lower(COALESCE({}, '')), '[^a-z0-9]', '', 'g')"


def _by_company(rows: Sequence[Any], build: Any) -> dict[int | None, list[Case]]:
    grouped: dict[int | None, list[Case]] = defaultdict(list)
    for row in rows:
        grouped[row[0]].append(build(row))
    return grouped


# ---------------------------------------------------------------------------------------------
# R04 · Clientes con saldo acreedor y A03 · proveedores con saldo deudor


def _partner_balances(db: Session, tenant: Any, account_type: str) -> list[Any]:
    return list(
        db.execute(
            text(
                "SELECT l.company_id, l.partner_id, p.name, sum(l.balance) "
                "  FROM raw.account_move_line l "
                "  JOIN raw.account_account a ON a.tenant_id = l.tenant_id "
                "   AND a.odoo_id = l.account_id "
                "  LEFT JOIN raw.res_partner p ON p.tenant_id = l.tenant_id "
                "   AND p.odoo_id = l.partner_id "
                " WHERE l.tenant_id = :t AND l.parent_state = 'posted' "
                "   AND a.account_type = :type AND l.partner_id IS NOT NULL "
                " GROUP BY l.company_id, l.partner_id, p.name"
            ),
            {"t": tenant, "type": account_type},
        ).all()
    )


def r04(db: Session, tenant: Any, today: date) -> Outcome:
    limit = threshold(db, tenant)
    rows = _partner_balances(db, tenant, "asset_receivable")
    if not rows:
        return Outcome(0, 0, motivo="No hay saldos de clientes.", forzado="NOT_APPLICABLE")
    cases = _by_company(
        [r for r in rows if Decimal(r[3]) <= -limit],
        lambda r: Case("res.partner", int(r[1]), r[2], None, Decimal(r[3])),
    )
    groups = [
        _balance_group(
            "R04",
            "saldo_acreedor",
            company,
            items,
            "cliente con saldo acreedor",
            "clientes con saldo acreedor",
            "Su cuenta de clientes suma a favor del cliente: cobrado de más o anticipo sin"
            " aplicar.",
            ["Anticipo o abono pendiente de aplicar.", "Cobro asignado al cliente equivocado."],
            "Aplicar el anticipo a su factura o devolver el importe, según el caso.",
        )
        for company, items in cases.items()
    ]
    return Outcome(len(rows), len(rows), groups)


def a03(db: Session, tenant: Any, today: date) -> Outcome:
    limit = threshold(db, tenant)
    rows = _partner_balances(db, tenant, "liability_payable")
    if not rows:
        return Outcome(0, 0, motivo="No hay saldos de proveedores.", forzado="NOT_APPLICABLE")
    cases = _by_company(
        [r for r in rows if Decimal(r[3]) >= limit],
        lambda r: Case("res.partner", int(r[1]), r[2], None, Decimal(r[3])),
    )
    groups = [
        _balance_group(
            "A03",
            "saldo_deudor",
            company,
            items,
            "proveedor con saldo deudor",
            "proveedores con saldo deudor",
            "Su cuenta de proveedores suma a favor nuestro: pagado de más o anticipo sin aplicar.",
            ["Anticipo o pago duplicado pendiente de aplicar.", "Abono del proveedor sin cruzar."],
            "Cruzar el anticipo con su factura o reclamar la devolución al proveedor.",
        )
        for company, items in cases.items()
    ]
    return Outcome(len(rows), len(rows), groups)


def _balance_group(
    rule: str,
    key: str,
    company: int | None,
    cases: list[Case],
    one: str,
    many: str,
    fact: str,
    hypotheses: list[str],
    proposal: str,
) -> Group:
    total = sum((abs(c.importe or ZERO) for c in cases), ZERO)
    return Group(
        regla=rule,
        clave=key,
        empresa_id=company,
        titulo=_plural(len(cases), one, many),
        naturaleza="anomalia",
        severidad="media",
        confianza="media",
        estado_regla="REVIEW",
        importe_observado=total,
        hechos=[fact, f"Importe absoluto acumulado: {_money(total)}."],
        hipotesis=hypotheses,
        falta_evidencia=["Documento del anticipo, abono o cobro de origen."],
        impacto=_impact(
            balance=(total, "Activo y pasivo brutos mal presentados hasta aplicar el saldo."),
            caja=(None, "Sin efecto en caja por sí mismo."),
        ),
        propuesta=proposal,
        prueba_cierre=f"Al volver a ejecutar {rule} el saldo ya no tiene el signo atípico.",
        casos=_top(cases),
        total_casos=len(cases),
    )


# ---------------------------------------------------------------------------------------------
# R06 · Facturas de cliente duplicadas y A01 · facturas de proveedor duplicadas


def _duplicate_invoices(
    db: Session, tenant: Any, move_types: tuple[str, ...], by_amount: bool
) -> list[Any]:
    key = "COALESCE(NULLIF({0}.ref, ''), NULLIF({0}.invoice_origin, ''))"
    norm_a, norm_b = NORM_REF.format(key.format("a")), NORM_REF.format(key.format("b"))
    amount = (
        " AND b.amount_total = a.amount_total"
        " AND b.invoice_date IS NOT DISTINCT FROM a.invoice_date"
        if by_amount
        else ""
    )
    party_a = "COALESCE(NULLIF(pa.vat, ''), COALESCE(a.commercial_partner_id, a.partner_id)::text)"
    party_b = "COALESCE(NULLIF(pb.vat, ''), COALESCE(b.commercial_partner_id, b.partner_id)::text)"
    sql = (
        "SELECT DISTINCT s.company_id, s.odoo_id, s.name, s.invoice_date, s.amount_total "  # noqa: S608
        "  FROM raw.account_move a "
        "  JOIN raw.account_move b ON b.tenant_id = a.tenant_id AND b.odoo_id > a.odoo_id "
        "   AND b.move_type = a.move_type AND b.state = 'posted' "
        "   AND b.company_id IS NOT DISTINCT FROM a.company_id "
        "   AND b.currency_id IS NOT DISTINCT FROM a.currency_id "
        "  LEFT JOIN raw.res_partner pa ON pa.tenant_id = a.tenant_id "
        "   AND pa.odoo_id = COALESCE(a.commercial_partner_id, a.partner_id) "
        "  LEFT JOIN raw.res_partner pb ON pb.tenant_id = b.tenant_id "
        "   AND pb.odoo_id = COALESCE(b.commercial_partner_id, b.partner_id) "
        "  JOIN raw.account_move s ON s.tenant_id = a.tenant_id "
        "   AND s.odoo_id IN (a.odoo_id, b.odoo_id) "
        " WHERE a.tenant_id = :t AND a.state = 'posted' AND a.move_type = ANY(:types) "
        f"   AND {party_a} = {party_b} AND {norm_a} = {norm_b} AND {norm_a} <> ''{amount}"
    )
    return list(db.execute(text(sql), {"t": tenant, "types": list(move_types)}).all())


def _invoice_population(db: Session, tenant: Any, move_types: tuple[str, ...]) -> int:
    return int(
        db.execute(
            text(
                "SELECT count(*) FROM raw.account_move WHERE tenant_id = :t AND state = 'posted' "
                "AND move_type = ANY(:types)"
            ),
            {"t": tenant, "types": list(move_types)},
        ).scalar_one()
    )


def _duplicates_rule(
    db: Session,
    tenant: Any,
    rule: str,
    move_types: tuple[str, ...],
    by_amount: bool,
    label: tuple[str, str],
    fact: str,
) -> Outcome:
    limit = threshold(db, tenant)
    population = _invoice_population(db, tenant, move_types)
    if not population:
        return Outcome(
            0, 0, motivo="No hay facturas publicadas de este tipo.", forzado="NOT_APPLICABLE"
        )
    rows = [
        r
        for r in _duplicate_invoices(db, tenant, move_types, by_amount)
        if abs(Decimal(r[4] or 0)) >= limit
    ]
    cases = _by_company(
        rows, lambda r: Case("account.move", int(r[1]), r[2], r[3], Decimal(r[4] or 0))
    )
    groups = []
    for company, items in cases.items():
        total = sum((abs(c.importe or ZERO) for c in items), ZERO)
        groups.append(
            Group(
                regla=rule,
                clave="duplicadas",
                empresa_id=company,
                titulo=_plural(len(items), label[0], label[1]),
                naturaleza="anomalia",
                severidad="alta",
                confianza="media",
                estado_regla="REVIEW",
                importe_observado=total,
                hechos=[fact, f"Importe de las facturas implicadas: {_money(total)}."],
                hipotesis=[
                    "La misma factura registrada dos veces.",
                    "Dos facturas legítimas con la misma referencia (p. ej. fraccionadas).",
                ],
                falta_evidencia=["Documento original de cada factura."],
                impacto=_impact(
                    resultado=(total / 2, "Gasto o ingreso duplicado si se confirma."),
                    caja=(total / 2, "Pago o cobro doble si ya se liquidó."),
                ),
                propuesta=(
                    "Abrir cada pareja en Odoo, comparar con el documento original y anular o"
                    " abonar la repetida. La app no modifica Odoo."
                ),
                prueba_cierre=(
                    f"Al volver a ejecutar {rule} la pareja ya no aparece o está descartada."
                ),
                casos=_top(items),
                total_casos=len(items),
            )
        )
    return Outcome(population, population, groups)


def r06(db: Session, tenant: Any, today: date) -> Outcome:
    return _duplicates_rule(
        db, tenant, "R06", ("out_invoice", "out_refund"), True,
        ("factura de cliente duplicada", "facturas de cliente duplicadas"),
        "Hay facturas del mismo cliente, importe, fecha y moneda con la misma referencia u origen.",
    )  # fmt: skip


def a01(db: Session, tenant: Any, today: date) -> Outcome:
    return _duplicates_rule(
        db, tenant, "A01", ("in_invoice", "in_refund"), False,
        ("factura de proveedor duplicada", "facturas de proveedor duplicadas"),
        "Hay facturas del mismo proveedor (mismo NIF), tipo y moneda con la misma referencia"
        " normalizada.",
    )  # fmt: skip


# ---------------------------------------------------------------------------------------------
# R01 · Facturas de cliente vencidas hace más de un año con saldo abierto


def r01(db: Session, tenant: Any, today: date) -> Outcome:
    limit = threshold(db, tenant)
    cutoff = today - timedelta(days=OLD_DEBT_DAYS)
    population = int(
        db.execute(
            text(
                "SELECT count(*) FROM raw.account_move WHERE tenant_id = :t AND state = 'posted' "
                "AND move_type = 'out_invoice' AND amount_residual > 0"
            ),
            {"t": tenant},
        ).scalar_one()
    )
    if not population:
        return Outcome(
            0, 0, motivo="No hay facturas de cliente con saldo abierto.", forzado="NOT_APPLICABLE"
        )
    rows = db.execute(
        text(
            "SELECT company_id, odoo_id, name, invoice_date_due, amount_residual "
            "  FROM raw.account_move WHERE tenant_id = :t AND state = 'posted' "
            "   AND move_type = 'out_invoice' AND amount_residual >= :limit "
            "   AND invoice_date_due < :cutoff"
        ),
        {"t": tenant, "limit": limit, "cutoff": cutoff},
    ).all()
    cases = _by_company(rows, lambda r: Case("account.move", int(r[1]), r[2], r[3], Decimal(r[4])))
    groups = []
    for company, items in cases.items():
        total = sum((c.importe or ZERO for c in items), ZERO)
        groups.append(
            Group(
                regla="R01",
                clave="vencidas_antiguas",
                empresa_id=company,
                titulo=_plural(
                    len(items),
                    "factura de cliente vencida hace más de un año",
                    "facturas de cliente vencidas hace más de un año",
                ),
                naturaleza="anomalia",
                severidad="media",
                confianza="alta",
                estado_regla="REVIEW",
                importe_observado=total,
                hechos=[
                    f"Facturas con saldo pendiente y vencimiento anterior al {cutoff.isoformat()}.",
                    f"Saldo pendiente acumulado: {_money(total)}.",
                ],
                hipotesis=[
                    "Deuda incobrable sin deteriorar.",
                    "Cobro realizado pero sin conciliar con la factura.",
                ],
                falta_evidencia=["Gestión de cobro y cobros posteriores."],
                impacto=_impact(
                    resultado=(total, "Deterioro posible si la deuda no es cobrable."),
                    balance=(total, "Clientes sobrevalorados si no se cobrará."),
                    caja=(None, "Sin efecto en caja salvo que se cobre."),
                ),
                propuesta=(
                    "Revisar cada factura: conciliar el cobro si existe, reclamar o evaluar el"
                    " deterioro con el criterio contable del cliente."
                ),
                prueba_cierre="Cada factura queda cobrada, deteriorada o descartada con motivo.",
                casos=_top(items),
                total_casos=len(items),
            )
        )
    return Outcome(population, population, groups)


# ---------------------------------------------------------------------------------------------
# A10 · Proveedores duplicados en el maestro


def a10(db: Session, tenant: Any, today: date) -> Outcome:
    population = int(
        db.execute(
            text(
                "SELECT count(*) FROM raw.res_partner WHERE tenant_id = :t "
                "AND supplier_rank > 0 AND COALESCE(active, true)"
            ),
            {"t": tenant},
        ).scalar_one()
    )
    if not population:
        return Outcome(0, 0, motivo="No hay proveedores.", forzado="NOT_APPLICABLE")
    rows = db.execute(
        text(
            "SELECT DISTINCT p.odoo_id, p.name FROM raw.res_partner p "  # noqa: S608
            " WHERE p.tenant_id = :t AND p.supplier_rank > 0 AND COALESCE(p.active, true) AND ("
            "   (COALESCE(p.vat, '') <> '' AND EXISTS (SELECT 1 FROM raw.res_partner q "
            "      WHERE q.tenant_id = p.tenant_id AND q.odoo_id <> p.odoo_id "
            "        AND q.supplier_rank > 0 AND COALESCE(q.active, true) AND q.vat = p.vat)) "
            "   OR (" + NORM_REF.format("p.name") + " <> '' AND EXISTS ("
            "      SELECT 1 FROM raw.res_partner q WHERE q.tenant_id = p.tenant_id "
            "        AND q.odoo_id <> p.odoo_id AND q.supplier_rank > 0 "
            "        AND COALESCE(q.active, true) "
            "        AND " + NORM_REF.format("q.name") + " = " + NORM_REF.format("p.name") + ")))"
        ),
        {"t": tenant},
    ).all()
    if not rows:
        return Outcome(population, population)
    cases = [Case("res.partner", int(r[0]), r[1], None, None) for r in rows]
    group = Group(
        regla="A10",
        clave="maestro_duplicado",
        empresa_id=None,
        titulo=_plural(
            len(cases), "proveedor duplicado en el maestro", "proveedores duplicados en el maestro"
        ),
        naturaleza="anomalia",
        severidad="media",
        confianza="media",
        estado_regla="REVIEW",
        importe_observado=None,
        hechos=[
            "Hay proveedores activos que comparten NIF o tienen el mismo nombre una vez"
            " normalizado (sin mayúsculas ni signos).",
            "Se muestra solo el nombre; el NIF no se guarda en la evidencia.",
        ],
        hipotesis=[
            "El mismo proveedor dado de alta dos veces (pagos y saldos repartidos).",
            "Sucursales o razones sociales distintas con un nombre parecido.",
        ],
        falta_evidencia=["Confirmación con compras de que son el mismo proveedor."],
        impacto=_impact(caja=(None, "Riesgo de pago duplicado; no evaluable aquí.")),
        propuesta="Fusionar los duplicados en Odoo o dejar constancia de por qué son distintos.",
        prueba_cierre=(
            "Al volver a ejecutar A10 no quedan proveedores duplicados o están descartados."
        ),
        casos=_top(cases),
        total_casos=len(cases),
    )
    return Outcome(population, population, [group])


# ---------------------------------------------------------------------------------------------
# C01 · Caja física negativa en cualquier cierre diario


def c01(db: Session, tenant: Any, today: date) -> Outcome:
    limit = threshold(db, tenant)
    rows = db.execute(
        text(
            "WITH daily AS ("
            " SELECT l.company_id, a.odoo_id AS account_id, a.code, a.name, l.date, "
            "        sum(sum(l.balance)) OVER (PARTITION BY l.company_id, a.odoo_id "
            "                                  ORDER BY l.date) AS running "
            "   FROM raw.account_move_line l "
            "   JOIN raw.account_account a ON a.tenant_id = l.tenant_id "
            "    AND a.odoo_id = l.account_id "
            "  WHERE l.tenant_id = :t AND l.parent_state = 'posted' AND l.date <= :today "
            "    AND a.account_type = 'asset_cash' AND a.code LIKE '570%' "
            "  GROUP BY l.company_id, a.odoo_id, a.code, a.name, l.date) "
            "SELECT DISTINCT ON (company_id, account_id) company_id, account_id, code, name, "
            "       date, running FROM daily ORDER BY company_id, account_id, running"
        ),
        {"t": tenant, "today": today},
    ).all()
    if not rows:
        return Outcome(
            0,
            0,
            motivo="No hay cuentas de caja física (570) con apuntes.",
            forzado="NOT_APPLICABLE",
        )
    by_company = _by_company(
        [r for r in rows if Decimal(r[5]) <= -limit],
        lambda r: Case("account.account", int(r[1]), f"{r[2]} {r[3]}", r[4], Decimal(r[5])),
    )
    groups = []
    for company, items in by_company.items():
        total = sum((abs(c.importe or ZERO) for c in items), ZERO)
        groups.append(
            Group(
                regla="C01",
                clave="caja_negativa",
                empresa_id=company,
                titulo=_plural(
                    len(items),
                    "caja física con saldo negativo en algún día",
                    "cajas físicas con saldo negativo en algún día",
                ),
                naturaleza="anomalia",
                severidad="alta",
                confianza="alta",
                estado_regla="REVIEW",
                importe_observado=total,
                hechos=[
                    "El saldo acumulado de la caja fue negativo al cierre de algún día: se pagó"
                    " más efectivo del que había.",
                    "Se muestra el peor día de cada caja, con su fecha y su saldo.",
                ],
                hipotesis=[
                    "Un ingreso en efectivo contabilizado con fecha posterior a su uso.",
                    "Falta el arqueo o un apunte de aportación.",
                ],
                falta_evidencia=["Arqueo físico de ese día."],
                impacto=_impact(
                    caja=(-total, "Un saldo físico no puede ser negativo."),
                    balance=(total, "Tesorería infravalorada ese día."),
                ),
                propuesta=(
                    "Localizar el apunte que falta o con fecha equivocada y corregirlo en Odoo."
                ),
                prueba_cierre=(
                    "Al volver a ejecutar C01 el saldo diario de la caja nunca es negativo."
                ),
                casos=_top(items),
                total_casos=len(items),
            )
        )
    return Outcome(len(rows), len(rows), groups)


RULES: dict[str, Rule] = {
    rule.id: rule
    for rule in (
        Rule("R01", 1, "Facturas de cliente vencidas hace más de un año", r01),
        Rule("R04", 1, "Clientes con saldo acreedor", r04, needs_reconciled=True),
        Rule("R06", 1, "Facturas de cliente duplicadas", r06),
        Rule("A01", 1, "Facturas de proveedor duplicadas", a01),
        Rule("A03", 1, "Proveedores con saldo deudor", a03, needs_reconciled=True),
        Rule("A10", 1, "Proveedores duplicados en el maestro", a10),
        Rule("C01", 1, "Caja física negativa", c01, needs_reconciled=True),
    )
}
