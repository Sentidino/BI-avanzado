"""Controles de integridad contable (documento 03 de Sentidiño BI+, familia G).

Cada regla es una función de solo lectura sobre la copia de Odoo en PostgreSQL. Devuelve la
población elegible, cuántos casos evaluó y los grupos de excepciones; la ejecución las guarda.
Nada escribe en Odoo ni propone un asiento de cuadre: la propuesta de cada hallazgo es una
explicación y una prueba de cierre, no una acción automática.

Un control solo puede dar PASS si se evaluó toda su población: sin población no hay conformidad,
sino «no aplica».
"""

import hashlib
from collections import defaultdict
from collections.abc import Callable
from dataclasses import dataclass, field
from datetime import date
from decimal import Decimal
from typing import Any, Literal

from sqlalchemy import text
from sqlalchemy.orm import Session

ZERO = Decimal(0)
TOLERANCE = Decimal("0.005")  # por debajo de medio céntimo no hay descuadre
MAX_CASES = 200  # casos que se guardan como evidencia por hallazgo
RULES_VERSION = "2026-11-27.3"

Nature = Literal["error_confirmado", "anomalia", "mejora", "tecnica"]
Severity = Literal["critica", "alta", "media", "leve"]
Confidence = Literal["alta", "media", "baja"]


@dataclass(frozen=True)
class Case:
    modelo: str
    registro_id: int
    referencia: str | None
    fecha: date | None
    importe: Decimal | None


@dataclass
class Group:
    """Las excepciones de una regla que van juntas en un hallazgo."""

    clave: str
    empresa_id: int | None
    titulo: str
    naturaleza: Nature
    severidad: Severity
    confianza: Confidence
    estado_regla: Literal["FAIL", "REVIEW"]
    importe_observado: Decimal | None
    hechos: list[str]
    hipotesis: list[str]
    falta_evidencia: list[str]
    impacto: list[dict[str, Any]]
    propuesta: str
    prueba_cierre: str
    casos: list[Case] = field(default_factory=list)
    total_casos: int = 0  # los que hay; en `casos` solo se guardan los de más importe

    @property
    def huella(self) -> str:
        return "|".join((self.regla, str(self.empresa_id or 0), self.clave))

    regla: str = ""


@dataclass
class Outcome:
    poblacion: int
    evaluados: int
    grupos: list[Group] = field(default_factory=list)
    motivo: str | None = None
    # NOT_TESTED / NOT_APPLICABLE forzado por la regla (sin datos que probar).
    forzado: Literal["NOT_TESTED", "NOT_APPLICABLE"] | None = None


@dataclass(frozen=True)
class Rule:
    id: str
    version: int
    nombre: str
    run: Callable[[Session, Any, date], Outcome]
    # Si el último cuadre con Odoo tiene diferencias, no se concluye nada con esta regla.
    needs_reconciled: bool = False


def evidence_hash(cases: list[Case]) -> str:
    """Huella del conjunto de casos: cambia si aparecen o desaparecen registros."""
    keys = sorted(f"{c.modelo}:{c.registro_id}" for c in cases)
    return hashlib.sha256("\n".join(keys).encode()).hexdigest()


def _impact(**notes: tuple[Decimal | None, str]) -> list[dict[str, Any]]:
    labels = {
        "resultado": "Resultado",
        "balance": "Balance",
        "caja": "Caja",
        "impuestos": "Impuestos",
    }
    return [
        {
            "dimension": label,
            "importe": None if notes.get(key, (None, ""))[0] is None else str(notes[key][0]),
            "nota": notes.get(key, (None, "No evaluado."))[1] or "No evaluado.",
        }
        for key, label in labels.items()
    ]


def _top(cases: list[Case]) -> list[Case]:
    """Los casos de más importe (y, a igualdad, los de menor identificador): orden estable."""
    ordered = sorted(cases, key=lambda c: (-abs(c.importe or ZERO), c.registro_id))
    return ordered[:MAX_CASES]


def _plural(n: int, one: str, many: str) -> str:
    return f"{n} {one if n == 1 else many}"


def _title(n: int, one: str, many: str, rest: str = "") -> str:
    return f"{_plural(n, one, many)} {rest}".strip()


# ---------------------------------------------------------------------------------------------
# G01 · Integridad de asientos


def g01(db: Session, tenant: Any, today: date) -> Outcome:
    rows = db.execute(
        text(
            "SELECT l.company_id, l.move_id, max(l.move_name), max(l.date), sum(l.balance) "
            "  FROM raw.account_move_line l "
            " WHERE l.tenant_id = :t AND l.parent_state = 'posted' "
            " GROUP BY l.company_id, l.move_id"
        ),
        {"t": tenant},
    ).all()
    if not rows:
        return Outcome(0, 0, motivo="No hay asientos publicados.", forzado="NOT_APPLICABLE")
    by_company: dict[int | None, list[Case]] = defaultdict(list)
    for company, move, name, day, balance in rows:
        difference = Decimal(balance or 0)
        if abs(difference) >= TOLERANCE:
            by_company[company].append(Case("account.move", int(move), name, day, difference))
    groups = []
    for company, cases in by_company.items():
        total = sum((abs(c.importe or ZERO) for c in cases), ZERO)
        groups.append(
            Group(
                regla="G01",
                clave="descuadre",
                empresa_id=company,
                titulo=_title(
                    len(cases),
                    "asiento publicado descuadrado",
                    "asientos publicados descuadrados",
                    "",
                ),
                naturaleza="tecnica",
                severidad="critica",
                confianza="alta",
                estado_regla="FAIL",
                importe_observado=total,
                hechos=[
                    "La suma de debe y haber de estos asientos publicados no es cero.",
                    f"Diferencia absoluta acumulada: {total} (cada asiento se muestra con su"
                    " diferencia firmada).",
                ],
                hipotesis=[
                    "La copia de apuntes está incompleta (paginación o permisos del usuario de la"
                    " conexión).",
                    "Una moneda extranjera con un redondeo distinto en origen.",
                ],
                falta_evidencia=["Comprobación del asiento en Odoo."],
                impacto=_impact(
                    balance=(total, "Diferencia sin cuadrar. No se crea ningún asiento de cuadre."),
                    caja=(None, "Sin efecto en caja por sí mismo."),
                ),
                propuesta=(
                    "Comprobar en Odoo si el asiento está completo y revisar la extracción antes de"
                    " concluir nada con estas cifras. Escalar el descuadre real a soporte contable."
                ),
                prueba_cierre=(
                    "Al volver a ejecutar G01 ninguno de estos asientos aparece descuadrado."
                ),
                casos=_top(cases),
                total_casos=len(cases),
            )
        )
    return Outcome(len(rows), len(rows), groups)


# ---------------------------------------------------------------------------------------------
# G03 · Apuntes huérfanos


def g03(db: Session, tenant: Any, today: date) -> Outcome:
    population = int(
        db.execute(
            text("SELECT count(*) FROM raw.account_move_line WHERE tenant_id = :t"), {"t": tenant}
        ).scalar_one()
    )
    if not population:
        return Outcome(0, 0, motivo="No hay apuntes.", forzado="NOT_APPLICABLE")
    rows = db.execute(
        text(
            "SELECT l.company_id, l.odoo_id, l.move_name, l.date, l.balance, "
            "       (m.odoo_id IS NULL), (a.odoo_id IS NULL), "
            "       (l.journal_id IS NOT NULL AND j.odoo_id IS NULL) "
            "  FROM raw.account_move_line l "
            "  LEFT JOIN raw.account_move m ON m.tenant_id = l.tenant_id AND m.odoo_id = l.move_id "
            "  LEFT JOIN raw.account_account a "
            "       ON a.tenant_id = l.tenant_id AND a.odoo_id = l.account_id "
            "  LEFT JOIN raw.account_journal j "
            "       ON j.tenant_id = l.tenant_id AND j.odoo_id = l.journal_id "
            " WHERE l.tenant_id = :t AND (m.odoo_id IS NULL OR a.odoo_id IS NULL "
            "       OR (l.journal_id IS NOT NULL AND j.odoo_id IS NULL))"
        ),
        {"t": tenant},
    ).all()
    by_company: dict[int | None, list[tuple[Case, bool, bool, bool]]] = defaultdict(list)
    for company, line, name, day, balance, no_move, no_account, no_journal in rows:
        case = Case("account.move.line", int(line), name, day, Decimal(balance or 0))
        by_company[company].append((case, bool(no_move), bool(no_account), bool(no_journal)))
    groups = []
    for company, items in by_company.items():
        cases = [i[0] for i in items]
        total = sum((abs(c.importe or ZERO) for c in cases), ZERO)
        parts = [
            (sum(1 for i in items if i[1]), "sin asiento"),
            (sum(1 for i in items if i[2]), "sin cuenta"),
            (sum(1 for i in items if i[3]), "sin diario"),
        ]
        detail = ", ".join(f"{n} {label}" for n, label in parts if n)
        groups.append(
            Group(
                regla="G03",
                clave="huerfanos",
                empresa_id=company,
                titulo=f"{_plural(len(cases), 'apunte huérfano', 'apuntes huérfanos')} ({detail})",
                naturaleza="tecnica",
                severidad="alta",
                confianza="media",
                estado_regla="FAIL",
                importe_observado=total,
                hechos=[
                    "Estos apuntes apuntan a un asiento, una cuenta o un diario que no está en la"
                    " copia de Odoo.",
                    f"Desglose: {detail}.",
                ],
                hipotesis=[
                    "El usuario de la conexión no tiene permiso de lectura sobre ese registro"
                    " (distinguir permisos de integridad).",
                    "La sincronización de ese modelo está incompleta o falló.",
                ],
                falta_evidencia=[
                    "Permisos del usuario de la conexión sobre cuentas, diarios y asientos."
                ],
                impacto=_impact(
                    balance=(total, "Importe de los apuntes afectados; no es una pérdida.")
                ),
                propuesta=(
                    "Revisar los permisos de lectura de la conexión y repetir la sincronización. Si"
                    " persisten, recuperar los registros que faltan en Odoo."
                ),
                prueba_cierre=(
                    "Al volver a ejecutar G03 y sincronizar, no queda ningún apunte huérfano."
                ),
                casos=_top(cases),
                total_casos=len(cases),
            )
        )
    return Outcome(population, population, groups)


# ---------------------------------------------------------------------------------------------
# G04 · Cuadre con Odoo


def g04(db: Session, tenant: Any, today: date) -> Outcome:
    rows = db.execute(
        text(
            "SELECT company_id, period, ok, odoo_debit, odoo_credit, mart_debit, mart_credit "
            "  FROM reconciliations WHERE tenant_id = :t "
            "   AND run_id = (SELECT max(run_id) FROM reconciliations WHERE tenant_id = :t)"
        ),
        {"t": tenant},
    ).all()
    if not rows:
        return Outcome(0, 0, motivo="No hay una prueba de cuadre guardada.", forzado="NOT_TESTED")
    by_company: dict[int, list[Case]] = defaultdict(list)
    for company, period, ok, odoo_debit, odoo_credit, mart_debit, mart_credit in rows:
        if ok:
            continue
        difference = abs(Decimal(odoo_debit) - Decimal(mart_debit)) + abs(
            Decimal(odoo_credit) - Decimal(mart_credit)
        )
        by_company[int(company)].append(
            Case(
                "reconciliacion",
                int(period.strftime("%Y%m")),
                period.strftime("%Y-%m"),
                period,
                difference,
            )
        )
    groups = []
    for company, cases in by_company.items():
        total = sum((c.importe or ZERO for c in cases), ZERO)
        groups.append(
            Group(
                regla="G04",
                clave="cuadre",
                empresa_id=company,
                titulo=f"El cuadre con Odoo falla en {_plural(len(cases), 'mes', 'meses')}",
                naturaleza="tecnica",
                severidad="critica",
                confianza="alta",
                estado_regla="FAIL",
                importe_observado=total,
                hechos=[
                    "Para esos meses, el debe y el haber de la copia no coinciden con los que"
                    " responde Odoo, cuenta a cuenta.",
                    f"Diferencia absoluta acumulada: {total}.",
                ],
                hipotesis=[
                    "Se modificaron asientos en Odoo después de la última sincronización.",
                    "Filtros, apertura, moneda o estado publicado distintos en la comparación.",
                ],
                falta_evidencia=[],
                impacto=_impact(
                    balance=(total, "Hasta resolverlo, las cifras de esos meses no son fiables.")
                ),
                propuesta=(
                    "Volver a sincronizar y, si la diferencia persiste, conciliar por cuenta qué"
                    " asientos cambiaron. Hasta entonces no concluir con esos meses."
                ),
                prueba_cierre=(
                    "La prueba de cuadre de la siguiente sincronización da correcto en esos meses."
                ),
                casos=_top(cases),
                total_casos=len(cases),
            )
        )
    return Outcome(len(rows), len(rows), groups)


# ---------------------------------------------------------------------------------------------
# G07 · Cuentas sin clasificación


def g07(db: Session, tenant: Any, today: date) -> Outcome:
    rows = db.execute(
        text(
            "SELECT l.company_id, a.odoo_id, a.code, a.name, sum(abs(l.balance)) "
            "  FROM raw.account_move_line l "
            "  JOIN raw.account_account a ON a.tenant_id = l.tenant_id AND a.odoo_id ="
            " l.account_id "
            "  LEFT JOIN account_lines al ON al.tenant_id = l.tenant_id AND al.cuenta_id ="
            " l.account_id "
            " WHERE l.tenant_id = :t AND l.parent_state = 'posted' AND al.linea IS NULL "
            " GROUP BY l.company_id, a.odoo_id, a.code, a.name"
        ),
        {"t": tenant},
    ).all()
    population = int(
        db.execute(
            text(
                # Cuentas distintas con apuntes publicados, saltando de una a la siguiente por el
                # índice por cuenta en vez de recorrer todos los apuntes (5 s con 5 millones).
                "WITH RECURSIVE a AS ("
                "  (SELECT account_id FROM raw.account_move_line"
                "    WHERE tenant_id = :t AND parent_state = 'posted'"
                "    ORDER BY account_id LIMIT 1)"
                "  UNION ALL"
                "  SELECT (SELECT account_id FROM raw.account_move_line"
                "           WHERE tenant_id = :t AND parent_state = 'posted'"
                "             AND account_id > a.account_id ORDER BY account_id LIMIT 1)"
                "    FROM a WHERE a.account_id IS NOT NULL) "
                "SELECT count(account_id) FROM a"
            ),
            {"t": tenant},
        ).scalar_one()
    )
    if not population:
        return Outcome(0, 0, motivo="No hay cuentas con movimientos.", forzado="NOT_APPLICABLE")
    by_company: dict[int | None, list[Case]] = defaultdict(list)
    for company, account, code, name, amount in rows:
        by_company[company].append(
            Case("account.account", int(account), f"{code} {name}", None, Decimal(amount or 0))
        )
    groups = []
    for company, cases in by_company.items():
        total = sum((c.importe or ZERO for c in cases), ZERO)
        groups.append(
            Group(
                regla="G07",
                clave="sin_clasificar",
                empresa_id=company,
                titulo=_title(
                    len(cases),
                    "cuenta con movimientos",
                    "cuentas con movimientos",
                    "sin línea de informe",
                ),
                naturaleza="anomalia",
                severidad="media",
                confianza="media",
                estado_regla="REVIEW",
                importe_observado=total,
                hechos=[
                    "Estas cuentas tienen movimientos publicados y no están asignadas a ninguna"
                    " línea de la cuenta de resultados ni del balance.",
                    "Sus importes no entran en las cifras de los dashboards.",
                ],
                hipotesis=[
                    "Cuentas de un plan contable que no sigue el PGC por prefijo.",
                    "Cuentas nuevas creadas después de la última asignación.",
                ],
                falta_evidencia=[
                    "Decisión del responsable contable sobre la línea de cada cuenta."
                ],
                impacto=_impact(
                    resultado=(None, "Pueden estar fuera del resultado de los informes."),
                    balance=(total, "Movimiento absoluto de las cuentas sin clasificar."),
                ),
                propuesta=(
                    "Asignar cada cuenta en Ajustes > Plan de cuentas. La app propone, no cambia"
                    " la clasificación por su cuenta."
                ),
                prueba_cierre=(
                    "Al volver a ejecutar G07 todas las cuentas con movimientos tienen línea."
                ),
                casos=_top(cases),
                total_casos=len(cases),
            )
        )
    return Outcome(population, population, groups)


# ---------------------------------------------------------------------------------------------
# G11 · Reversiones


def g11(db: Session, tenant: Any, today: date) -> Outcome:
    rows = db.execute(
        text(
            "SELECT m.company_id, m.odoo_id, m.name, m.date, m.amount_total, (o.odoo_id IS NULL), "
            "       (SELECT count(*) FROM raw.account_move r WHERE r.tenant_id = m.tenant_id "
            "          AND r.reversed_entry_id = m.reversed_entry_id AND r.state = 'posted') "
            "  FROM raw.account_move m "
            "  LEFT JOIN raw.account_move o ON o.tenant_id = m.tenant_id "
            "       AND o.odoo_id = m.reversed_entry_id "
            " WHERE m.tenant_id = :t AND m.reversed_entry_id IS NOT NULL AND m.state = 'posted'"
        ),
        {"t": tenant},
    ).all()
    if not rows:
        return Outcome(0, 0, motivo="No hay reversiones publicadas.", forzado="NOT_APPLICABLE")
    missing: dict[int | None, list[Case]] = defaultdict(list)
    repeated: dict[int | None, list[Case]] = defaultdict(list)
    for company, move, name, day, amount, no_original, times in rows:
        case = Case("account.move", int(move), name, day, Decimal(amount or 0))
        if no_original:
            missing[company].append(case)
        elif int(times) > 1:
            repeated[company].append(case)
    groups = []
    for company, cases in missing.items():
        total = sum((abs(c.importe or ZERO) for c in cases), ZERO)
        groups.append(
            Group(
                regla="G11",
                clave="sin_original",
                empresa_id=company,
                titulo=_title(len(cases), "reversión", "reversiones", "sin original identificable"),
                naturaleza="tecnica",
                severidad="alta",
                confianza="media",
                estado_regla="FAIL",
                importe_observado=total,
                hechos=[
                    "Estos asientos dicen revertir otro asiento que no está en la copia de Odoo."
                ],
                hipotesis=[
                    "El asiento original está fuera del periodo sincronizado o sin permiso de"
                    " lectura.",
                    "El original se eliminó o se archivó en Odoo.",
                ],
                falta_evidencia=["Comprobación del asiento original en Odoo."],
                impacto=_impact(resultado=(None, "El efecto neto depende del original que falta.")),
                propuesta=(
                    "Localizar el asiento original en Odoo antes de dar por buena la reversión."
                ),
                prueba_cierre=(
                    "Al volver a ejecutar G11 estas reversiones tienen su original en la copia."
                ),
                casos=_top(cases),
                total_casos=len(cases),
            )
        )
    for company, cases in repeated.items():
        total = sum((abs(c.importe or ZERO) for c in cases), ZERO)
        groups.append(
            Group(
                regla="G11",
                clave="repetida",
                empresa_id=company,
                titulo=_title(
                    len(cases), "reversión", "reversiones", "de un original revertido varias veces"
                ),
                naturaleza="anomalia",
                severidad="media",
                confianza="media",
                estado_regla="REVIEW",
                importe_observado=total,
                hechos=["Un mismo asiento original tiene más de una reversión publicada."],
                hipotesis=[
                    "Abonos parciales legítimos de una misma factura.",
                    "Una reversión duplicada por error.",
                ],
                falta_evidencia=["Documento y efecto neto de cada reversión."],
                impacto=_impact(resultado=(None, "Efecto neto por comprobar con cada documento.")),
                propuesta=(
                    "Comprobar el efecto neto: si suman más que el original, corregir"
                    " la duplicidad."
                ),
                prueba_cierre=(
                    "Las reversiones del original no superan su importe, o quedan justificadas."
                ),
                casos=_top(cases),
                total_casos=len(cases),
            )
        )
    return Outcome(len(rows), len(rows), groups)


# ---------------------------------------------------------------------------------------------
# G14 · Apuntes de fecha futura publicados


def g14(db: Session, tenant: Any, today: date) -> Outcome:
    population = int(
        db.execute(
            text(
                "SELECT count(DISTINCT move_id) FROM raw.account_move_line "
                "WHERE tenant_id = :t AND parent_state = 'posted'"
            ),
            {"t": tenant},
        ).scalar_one()
    )
    if not population:
        return Outcome(0, 0, motivo="No hay asientos publicados.", forzado="NOT_APPLICABLE")
    rows = db.execute(
        text(
            "SELECT l.company_id, l.move_id, max(l.move_name), max(l.date), sum(l.debit) "
            "  FROM raw.account_move_line l "
            " WHERE l.tenant_id = :t AND l.parent_state = 'posted' AND l.date > :hoy "
            " GROUP BY l.company_id, l.move_id"
        ),
        {"t": tenant, "hoy": today},
    ).all()
    by_company: dict[int | None, list[Case]] = defaultdict(list)
    for company, move, name, day, debit in rows:
        by_company[company].append(Case("account.move", int(move), name, day, Decimal(debit or 0)))
    groups = []
    for company, cases in by_company.items():
        total = sum((c.importe or ZERO for c in cases), ZERO)
        groups.append(
            Group(
                regla="G14",
                clave="fecha_futura",
                empresa_id=company,
                titulo=_title(
                    len(cases), "asiento publicado", "asientos publicados", "con fecha futura"
                ),
                naturaleza="anomalia",
                severidad="media",
                confianza="media",
                estado_regla="REVIEW",
                importe_observado=total,
                hechos=[f"Asientos publicados con fecha posterior al corte ({today.isoformat()})."],
                hipotesis=[
                    "Anticipos o periodificaciones registrados a su fecha de efecto.",
                    "Un error al teclear la fecha.",
                ],
                falta_evidencia=["Documento que justifica la fecha."],
                impacto=_impact(resultado=(None, "Quedan fuera de los periodos hasta su fecha.")),
                propuesta=(
                    "Verificar la fecha de cada asiento; excluir del corte los que no correspondan."
                ),
                prueba_cierre=(
                    "Al volver a ejecutar G14 no quedan asientos publicados con fecha futura."
                ),
                casos=_top(cases),
                total_casos=len(cases),
            )
        )
    return Outcome(population, population, groups)


RULES: dict[str, Rule] = {
    rule.id: rule
    for rule in (
        Rule("G01", 1, "Integridad de asientos", g01),
        Rule("G03", 1, "Apuntes huérfanos", g03),
        Rule("G04", 1, "Cuadre con Odoo", g04),
        Rule("G07", 1, "Cuentas sin clasificación", g07),
        Rule("G11", 1, "Reversiones", g11),
        Rule("G14", 1, "Apuntes de fecha futura", g14),
    )
}

# Las reglas de pérdidas y ganancias y de bancos viven aparte; se registran aquí para que haya un
# único registro. Va al final porque ese módulo importa de este los tipos que ya están definidos.
from engine.bi_plus import (  # noqa: E402
    rules_balance,
    rules_fiscal,
    rules_iva,
    rules_pb,
    rules_retenciones,
    rules_sociedades,
    rules_terceros,
)

RULES.update(rules_pb.RULES)
RULES.update(rules_terceros.RULES)
RULES.update(rules_balance.RULES)
RULES.update(rules_fiscal.RULES)
RULES.update(rules_iva.RULES)
RULES.update(rules_retenciones.RULES)
RULES.update(rules_sociedades.RULES)
