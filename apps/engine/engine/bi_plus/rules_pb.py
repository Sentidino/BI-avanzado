"""Controles de pérdidas y ganancias (P) y de bancos (B) de Sentidiño BI+.

Mismas reglas del juego que `rules.py`: solo lectura sobre la copia de Odoo, una población
elegible y un resultado que no es «conforme» salvo que se haya evaluado toda ella. Aquí además
cuenta la **materialidad** de cada cliente (Ajustes): por debajo de ese importe no se abre
hallazgo. Son reglas de juicio (`REVIEW`) siempre que la causa pueda ser legítima.
"""

from collections import defaultdict
from datetime import date, timedelta
from decimal import Decimal
from typing import Any

from sqlalchemy import text
from sqlalchemy.orm import Session

from engine.bi_plus.rules import (
    TOLERANCE,
    ZERO,
    Case,
    Group,
    Outcome,
    Rule,
    _impact,
    _plural,
    _top,
)

INCOME_LINES = ("ingresos", "otros_ingresos")
COST_LINES = ("coste_ventas", "personal", "otros_gastos_explotacion", "amortizaciones")
RESULT_LINES = (
    "ingresos",
    "otros_ingresos",
    "coste_ventas",
    "personal",
    "otros_gastos_explotacion",
    "amortizaciones",
    "financieros",
    "otros_resultados",
    "impuestos",
)
WINDOW_DAYS = 365


def threshold(db: Session, tenant: Any) -> Decimal:
    """Importe mínimo de un hallazgo: la materialidad del cliente o, sin ella, medio céntimo."""
    value = db.execute(
        text("SELECT materialidad FROM audit_settings WHERE tenant_id = :t"), {"t": tenant}
    ).scalar_one_or_none()
    return max(Decimal(value or 0), TOLERANCE)


def _money(value: Decimal) -> str:
    return f"{value:.2f}"


# ---------------------------------------------------------------------------------------------
# P01 · Ventas en cuentas ajenas a la línea de ingresos


def p01(db: Session, tenant: Any, today: date) -> Outcome:
    limit = threshold(db, tenant)
    population = int(
        db.execute(
            text(
                "SELECT count(DISTINCT (l.company_id, l.account_id)) FROM raw.account_move_line l "
                "JOIN raw.account_account a ON a.tenant_id = l.tenant_id "
                " AND a.odoo_id = l.account_id "
                "WHERE l.tenant_id = :t AND l.parent_state = 'posted' "
                "  AND (a.account_type = 'income' OR a.code LIKE '70%')"
            ),
            {"t": tenant},
        ).scalar_one()
    )
    if not population:
        return Outcome(
            0, 0, motivo="No hay cuentas de ventas con apuntes.", forzado="NOT_APPLICABLE"
        )
    rows = db.execute(
        text(
            "SELECT l.company_id, a.odoo_id, a.code, a.name, al.linea, sum(l.balance) "
            "  FROM raw.account_move_line l "
            "  JOIN raw.account_account a ON a.tenant_id = l.tenant_id "
            "   AND a.odoo_id = l.account_id "
            "  LEFT JOIN account_lines al ON al.tenant_id = l.tenant_id "
            "   AND al.cuenta_id = l.account_id "
            " WHERE l.tenant_id = :t AND l.parent_state = 'posted' "
            "   AND (a.account_type = 'income' OR a.code LIKE '70%') "
            "   AND COALESCE(al.linea, '') <> 'ingresos' "
            " GROUP BY l.company_id, a.odoo_id, a.code, a.name, al.linea "
            "HAVING abs(sum(l.balance)) >= :limit"
        ),
        {"t": tenant, "limit": limit},
    ).all()
    by_company: dict[int | None, list[Case]] = defaultdict(list)
    where: dict[int, str] = {}
    for company, account, code, name, line, balance in rows:
        by_company[company].append(
            Case("account.account", int(account), f"{code} {name}", None, abs(Decimal(balance)))
        )
        where[int(account)] = line or "sin asignar"
    groups = []
    for company, cases in by_company.items():
        total = sum((c.importe or ZERO for c in cases), ZERO)
        groups.append(
            Group(
                regla="P01",
                clave="ventas_fuera_de_ingresos",
                empresa_id=company,
                titulo=_plural(
                    len(cases),
                    "cuenta de ventas fuera de la línea de ingresos",
                    "cuentas de ventas fuera de la línea de ingresos",
                ),
                naturaleza="anomalia",
                severidad="alta",
                confianza="media",
                estado_regla="REVIEW",
                importe_observado=total,
                hechos=[
                    "Son cuentas de ventas (tipo «Ingreso» de Odoo o código 70) con apuntes"
                    " publicados que no están asignadas a la línea de ingresos.",
                    f"Importe acumulado de esas cuentas: {_money(total)}.",
                    "Asignación actual: "
                    + "; ".join(f"{c.referencia} → {where[c.registro_id]}" for c in cases[:5])
                    + (" …" if len(cases) > 5 else "."),
                ],
                hipotesis=[
                    "La cuenta está asignada a otra línea a propósito (p. ej. venta financiera)."
                    " Entonces el hallazgo se descarta con ese motivo.",
                    "La asignación por defecto del plan de cuentas no encaja con esta cuenta.",
                ],
                falta_evidencia=["Criterio contable del cliente para esa cuenta."],
                impacto=_impact(
                    resultado=(total, "Ingresos que no suman en la cuenta de resultados."),
                    caja=(None, "Sin efecto en caja."),
                ),
                propuesta=(
                    "Revisar en Ajustes > Plan de cuentas la línea de cada cuenta y corregirla si"
                    " procede. La app no modifica Odoo."
                ),
                prueba_cierre=(
                    "Al volver a ejecutar P01 ninguna cuenta de ventas queda fuera de ingresos,"
                    " o el motivo de cada excepción está documentado."
                ),
                casos=_top(cases),
                total_casos=len(cases),
            )
        )
    return Outcome(population, population, groups)


# ---------------------------------------------------------------------------------------------
# P02 · Signo atípico en ingresos y gastos


def p02(db: Session, tenant: Any, today: date) -> Outcome:
    limit = threshold(db, tenant)
    since = today - timedelta(days=WINDOW_DAYS)
    rows = db.execute(
        text(
            "SELECT l.company_id, a.odoo_id, a.code, a.name, al.linea, sum(l.balance) "
            "  FROM raw.account_move_line l "
            "  JOIN raw.account_account a ON a.tenant_id = l.tenant_id "
            "   AND a.odoo_id = l.account_id "
            "  JOIN account_lines al ON al.tenant_id = l.tenant_id "
            "   AND al.cuenta_id = l.account_id "
            " WHERE l.tenant_id = :t AND l.parent_state = 'posted' "
            "   AND l.date > :since AND l.date <= :today "
            "   AND al.linea = ANY(:lines) "
            # Variación de existencias (61 y 71): su saldo cambia de signo de forma legítima.
            "   AND COALESCE(a.code, '') !~ '^(61|71)' "
            " GROUP BY l.company_id, a.odoo_id, a.code, a.name, al.linea"
        ),
        {"t": tenant, "since": since, "today": today, "lines": [*INCOME_LINES, *COST_LINES]},
    ).all()
    if not rows:
        return Outcome(
            0,
            0,
            motivo="No hay movimientos de ingresos o gastos en los últimos 12 meses.",
            forzado="NOT_APPLICABLE",
        )
    by_company: dict[int | None, list[Case]] = defaultdict(list)
    for company, account, code, name, line, balance in rows:
        net = Decimal(balance)
        # Ingresos con saldo deudor neto, o gastos con saldo acreedor neto.
        wrong = (line in INCOME_LINES and net >= limit) or (line in COST_LINES and net <= -limit)
        if wrong:
            by_company[company].append(
                Case("account.account", int(account), f"{code} {name}", None, net)
            )
    groups = []
    for company, cases in by_company.items():
        total = sum((abs(c.importe or ZERO) for c in cases), ZERO)
        groups.append(
            Group(
                regla="P02",
                clave="signo_atipico",
                empresa_id=company,
                titulo=_plural(
                    len(cases),
                    "cuenta con signo atípico en 12 meses",
                    "cuentas con signo atípico en 12 meses",
                ),
                naturaleza="anomalia",
                severidad="media",
                confianza="media",
                estado_regla="REVIEW",
                importe_observado=total,
                hechos=[
                    "En los últimos 12 meses estas cuentas tienen saldo neto contrario a su"
                    " naturaleza: ingresos con saldo deudor o gastos con saldo acreedor.",
                    f"Importe absoluto acumulado: {_money(total)}.",
                ],
                hipotesis=[
                    "Abonos o regularizaciones mayores que la actividad del periodo.",
                    "Cuenta asignada a una línea que no le corresponde.",
                ],
                falta_evidencia=["Documento de los abonos o regularizaciones de más importe."],
                impacto=_impact(
                    resultado=(total, "Efecto sobre el resultado si el signo fuera erróneo."),
                    caja=(None, "No evaluable sin el documento de origen."),
                ),
                propuesta=(
                    "Abrir el mayor de cada cuenta, localizar los apuntes de signo contrario y"
                    " confirmar si son abonos legítimos o un error de cuenta."
                ),
                prueba_cierre=(
                    "Al volver a ejecutar P02 ninguna de estas cuentas tiene saldo neto de signo"
                    " atípico, o cada excepción está descartada con su motivo."
                ),
                casos=_top(cases),
                total_casos=len(cases),
            )
        )
    return Outcome(len(rows), len(rows), groups)


# ---------------------------------------------------------------------------------------------
# P20 · Facturación creciente y resultado decreciente


def p20(db: Session, tenant: Any, today: date) -> Outcome:
    limit = threshold(db, tenant)
    current = today - timedelta(days=WINDOW_DAYS)
    previous = today - timedelta(days=2 * WINDOW_DAYS)
    rows = db.execute(
        text(
            "SELECT l.company_id, c.name, min(l.date), "
            "  -sum(l.balance) FILTER (WHERE al.linea = 'ingresos' AND l.date > :cur), "
            "  -sum(l.balance) FILTER (WHERE al.linea = 'ingresos' AND l.date > :prev "
            "                          AND l.date <= :cur), "
            "  -sum(l.balance) FILTER (WHERE l.date > :cur), "
            "  -sum(l.balance) FILTER (WHERE l.date > :prev AND l.date <= :cur) "
            "  FROM raw.account_move_line l "
            "  JOIN account_lines al ON al.tenant_id = l.tenant_id "
            "   AND al.cuenta_id = l.account_id AND al.linea = ANY(:lines) "
            "  LEFT JOIN raw.res_company c ON c.tenant_id = l.tenant_id "
            "   AND c.odoo_id = l.company_id "
            " WHERE l.tenant_id = :t AND l.parent_state = 'posted' AND l.date <= :today "
            " GROUP BY l.company_id, c.name"
        ),
        {
            "t": tenant,
            "cur": current,
            "prev": previous,
            "today": today,
            "lines": list(RESULT_LINES),
        },
    ).all()
    eligible = [r for r in rows if r[2] is not None and r[2] <= previous and (r[4] or ZERO) > 0]
    if not eligible:
        return Outcome(
            len(rows),
            0,
            motivo="Hacen falta 24 meses de historia y ventas en el año anterior para comparar.",
            forzado="NOT_TESTED",
        )
    groups = []
    for company, name, _first, sales_now, sales_prev, result_now, result_prev in eligible:
        sales_now, sales_prev = Decimal(sales_now or 0), Decimal(sales_prev or 0)
        result_now, result_prev = Decimal(result_now or 0), Decimal(result_prev or 0)
        drop = result_prev - result_now
        if sales_now > sales_prev * Decimal("1.05") and drop >= limit:
            groups.append(
                Group(
                    regla="P20",
                    clave="ventas_suben_resultado_baja",
                    empresa_id=company,
                    titulo="Las ventas suben y el resultado baja frente al año anterior",
                    naturaleza="anomalia",
                    severidad="media",
                    confianza="media",
                    estado_regla="REVIEW",
                    importe_observado=drop,
                    hechos=[
                        f"Ventas de los últimos 12 meses: {_money(sales_now)}"
                        f" (año anterior {_money(sales_prev)}).",
                        f"Resultado de los últimos 12 meses: {_money(result_now)}"
                        f" (año anterior {_money(result_prev)}).",
                        f"Caída del resultado: {_money(drop)}.",
                    ],
                    hipotesis=[
                        "Crecimiento con margen menor o con más estructura (explicación legítima).",
                        "Costes imputados de más o ventas sin su coste en el ejercicio anterior.",
                    ],
                    falta_evidencia=["Desglose de márgenes por cliente o producto."],
                    impacto=_impact(
                        resultado=(-drop, "Variación del resultado frente al año anterior."),
                        caja=(None, "No evaluable con este control."),
                    ),
                    propuesta=(
                        "Comparar el margen bruto y los gastos de explotación de ambos periodos"
                        " para ver qué línea explica la caída."
                    ),
                    prueba_cierre=(
                        "La caída queda explicada y documentada, o desaparece en la siguiente"
                        " ejecución."
                    ),
                    casos=[Case("res.company", int(company or 0), name, None, -drop)],
                    total_casos=1,
                )
            )
    return Outcome(len(eligible), len(eligible), groups)


# ---------------------------------------------------------------------------------------------
# B18 · Saldo bancario negativo


def b18(db: Session, tenant: Any, today: date) -> Outcome:
    limit = threshold(db, tenant)
    rows = db.execute(
        text(
            "SELECT l.company_id, a.odoo_id, a.code, a.name, sum(l.balance) "
            "  FROM raw.account_move_line l "
            "  JOIN raw.account_account a ON a.tenant_id = l.tenant_id "
            "   AND a.odoo_id = l.account_id "
            " WHERE l.tenant_id = :t AND l.parent_state = 'posted' AND l.date <= :today "
            "   AND a.account_type = 'asset_cash' "
            " GROUP BY l.company_id, a.odoo_id, a.code, a.name"
        ),
        {"t": tenant, "today": today},
    ).all()
    if not rows:
        return Outcome(
            0, 0, motivo="No hay cuentas de caja o bancos con apuntes.", forzado="NOT_APPLICABLE"
        )
    by_company: dict[int | None, list[Case]] = defaultdict(list)
    for company, account, code, name, balance in rows:
        if Decimal(balance) <= -limit:
            by_company[company].append(
                Case("account.account", int(account), f"{code} {name}", today, Decimal(balance))
            )
    groups = []
    for company, cases in by_company.items():
        total = sum((abs(c.importe or ZERO) for c in cases), ZERO)
        groups.append(
            Group(
                regla="B18",
                clave="saldo_negativo",
                empresa_id=company,
                titulo=_plural(
                    len(cases),
                    "cuenta bancaria con saldo negativo",
                    "cuentas bancarias con saldo negativo",
                ),
                naturaleza="anomalia",
                severidad="alta",
                confianza="media",
                estado_regla="REVIEW",
                importe_observado=total,
                hechos=[
                    "El saldo contable de estas cuentas de caja o bancos es negativo a hoy.",
                    f"Importe acumulado en descubierto: {_money(total)}.",
                ],
                hipotesis=[
                    "Descubierto o póliza de crédito autorizada contabilizada en la propia cuenta.",
                    "Falta el apunte de apertura, un cobro o una transferencia entre cuentas.",
                ],
                falta_evidencia=["Extracto bancario original al mismo corte."],
                impacto=_impact(
                    balance=(total, "Tesorería infravalorada o deuda no clasificada."),
                    caja=(-total, "Posición de caja inferior a cero."),
                ),
                propuesta=(
                    "Contrastar con el extracto del banco. Si es una póliza, clasificar la deuda"
                    " en su cuenta; si no, buscar el apunte que falta."
                ),
                prueba_cierre=(
                    "Al volver a ejecutar B18 el saldo no es negativo, o la deuda está"
                    " correctamente clasificada."
                ),
                casos=_top(cases),
                total_casos=len(cases),
            )
        )
    return Outcome(len(rows), len(rows), groups)


# ---------------------------------------------------------------------------------------------
# B04 · Duplicado exacto de apunte de extracto y B05 · posible duplicado

NO_STATEMENTS = (
    "No se ha copiado ningún apunte de extracto: el modelo no se ha sincronizado todavía o el"
    " usuario de la conexión no tiene permiso de lectura sobre él."
)


def _statement_population(db: Session, tenant: Any) -> int:
    return int(
        db.execute(
            text("SELECT count(*) FROM raw.account_bank_statement_line WHERE tenant_id = :t"),
            {"t": tenant},
        ).scalar_one()
    )


def b04(db: Session, tenant: Any, today: date) -> Outcome:
    if not _statement_population(db, tenant):
        return Outcome(0, 0, motivo=NO_STATEMENTS, forzado="NOT_TESTED")
    population = int(
        db.execute(
            text(
                "SELECT count(*) FROM raw.account_bank_statement_line "
                "WHERE tenant_id = :t AND unique_import_id IS NOT NULL"
            ),
            {"t": tenant},
        ).scalar_one()
    )
    if not population:
        return Outcome(
            0,
            0,
            motivo="Ningún apunte de extracto trae identificador de importación.",
            forzado="NOT_APPLICABLE",
        )
    rows = db.execute(
        text(
            "SELECT s.company_id, s.odoo_id, s.payment_ref, s.date, s.amount "
            "  FROM raw.account_bank_statement_line s "
            " WHERE s.tenant_id = :t AND s.unique_import_id IS NOT NULL AND EXISTS ("
            "   SELECT 1 FROM raw.account_bank_statement_line o "
            "    WHERE o.tenant_id = s.tenant_id "
            "      AND o.journal_id IS NOT DISTINCT FROM s.journal_id "
            "      AND o.unique_import_id = s.unique_import_id AND o.odoo_id <> s.odoo_id)"
        ),
        {"t": tenant},
    ).all()
    by_company: dict[int | None, list[Case]] = defaultdict(list)
    for company, line, ref, day, amount in rows:
        by_company[company].append(
            Case("account.bank.statement.line", int(line), ref, day, Decimal(amount or 0))
        )
    groups = []
    for company, cases in by_company.items():
        total = sum((abs(c.importe or ZERO) for c in cases), ZERO)
        groups.append(
            Group(
                regla="B04",
                clave="duplicado_exacto",
                empresa_id=company,
                titulo=_plural(
                    len(cases), "apunte de extracto duplicado", "apuntes de extracto duplicados"
                ),
                naturaleza="error_confirmado",
                severidad="alta",
                confianza="alta",
                estado_regla="FAIL",
                importe_observado=total,
                hechos=[
                    "Varios apuntes comparten diario e identificador único de importación: el"
                    " mismo movimiento del banco se importó más de una vez.",
                    f"Importe de los apuntes implicados: {_money(total)}.",
                ],
                hipotesis=["Importación repetida del mismo fichero de extracto."],
                falta_evidencia=[],
                impacto=_impact(
                    balance=(total, "Saldo bancario duplicado hasta eliminar el repetido."),
                    caja=(total, "Caja sobrevalorada por el importe repetido."),
                ),
                propuesta=(
                    "Comprobar en Odoo cuál es el apunte original y anular la importación"
                    " repetida. La app no modifica Odoo."
                ),
                prueba_cierre="Al volver a ejecutar B04 no quedan identificadores repetidos.",
                casos=_top(cases),
                total_casos=len(cases),
            )
        )
    return Outcome(population, population, groups)


def b05(db: Session, tenant: Any, today: date) -> Outcome:
    limit = threshold(db, tenant)
    population = _statement_population(db, tenant)
    if not population:
        return Outcome(0, 0, motivo=NO_STATEMENTS, forzado="NOT_TESTED")
    norm = "regexp_replace(lower(COALESCE({}.payment_ref, '')), '[^a-z0-9]', '', 'g')"
    rows = db.execute(
        text(
            "SELECT DISTINCT s.company_id, s.odoo_id, s.payment_ref, s.date, s.amount "  # noqa: S608
            "  FROM raw.account_bank_statement_line a "
            "  JOIN raw.account_bank_statement_line b ON b.tenant_id = a.tenant_id "
            "   AND b.journal_id IS NOT DISTINCT FROM a.journal_id AND b.odoo_id > a.odoo_id "
            "   AND b.amount = a.amount AND abs(b.date - a.date) <= 3 "
            "   AND (a.unique_import_id IS NULL OR b.unique_import_id IS NULL "
            "        OR a.unique_import_id <> b.unique_import_id) "
            f"   AND {norm.format('a')} = {norm.format('b')} AND {norm.format('a')} <> '' "
            "  JOIN raw.account_bank_statement_line s ON s.tenant_id = a.tenant_id "
            "   AND s.odoo_id IN (a.odoo_id, b.odoo_id) "
            " WHERE a.tenant_id = :t AND abs(a.amount) >= :limit"
        ),
        {"t": tenant, "limit": limit},
    ).all()
    by_company: dict[int | None, list[Case]] = defaultdict(list)
    for company, line, ref, day, amount in rows:
        by_company[company].append(
            Case("account.bank.statement.line", int(line), ref, day, Decimal(amount or 0))
        )
    groups = []
    for company, cases in by_company.items():
        total = sum((abs(c.importe or ZERO) for c in cases), ZERO)
        groups.append(
            Group(
                regla="B05",
                clave="posible_duplicado",
                empresa_id=company,
                titulo=_plural(
                    len(cases),
                    "apunte de extracto con posible duplicado",
                    "apuntes de extracto con posible duplicado",
                ),
                naturaleza="anomalia",
                severidad="media",
                confianza="media",
                estado_regla="REVIEW",
                importe_observado=total,
                hechos=[
                    "Hay apuntes del mismo diario con igual importe, fechas a menos de 3 días y"
                    " la misma referencia (sin signos ni mayúsculas) pero distinto identificador.",
                    f"Importe de los apuntes implicados: {_money(total)}.",
                ],
                hipotesis=[
                    "Dos movimientos legítimos idénticos (cuotas, suscripciones).",
                    "El mismo movimiento importado desde dos ficheros distintos.",
                ],
                falta_evidencia=["Extracto original del banco para esas fechas."],
                impacto=_impact(
                    caja=(total / 2, "Mitad del importe implicado si fueran duplicados."),
                    balance=(total / 2, "Saldo bancario sobrevalorado si son duplicados."),
                ),
                propuesta=(
                    "Contrastar cada pareja con el extracto del banco y descartar las que sean"
                    " movimientos reales repetidos."
                ),
                prueba_cierre=(
                    "Cada pareja queda anulada en Odoo o descartada con su motivo documentado."
                ),
                casos=_top(cases),
                total_casos=len(cases),
            )
        )
    return Outcome(population, population, groups)


RULES: dict[str, Rule] = {
    rule.id: rule
    for rule in (
        Rule("P01", 1, "Ventas fuera de ingresos", p01, needs_reconciled=True),
        Rule("P02", 1, "Signo atípico en ingresos y gastos", p02, needs_reconciled=True),
        Rule("P20", 1, "Ventas suben y resultado baja", p20, needs_reconciled=True),
        Rule("B04", 1, "Duplicado exacto en extracto", b04),
        Rule("B05", 1, "Posible duplicado en extracto", b05),
        Rule("B18", 1, "Saldo bancario negativo", b18, needs_reconciled=True),
    )
}
