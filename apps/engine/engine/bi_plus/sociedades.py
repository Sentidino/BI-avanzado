"""
Del resultado contable a lo que se ingresa:

    resultado contable antes de impuestos   (del libro, por el catálogo de métricas)
  + ajustes a la base, con soporte          (los registra una persona y su justificación)
  = base imponible reconstruida
  por el tipo de gravamen                   (solo con un valor verificado o un ajuste del cliente)
  = cuota
  - pagos a cuenta con soporte              (pagos fraccionados y retenciones soportadas)
  = importe a ingresar simulado

Es una simulación estatal sin otras reducciones, bases imponibles negativas ni deducciones: lo
que no se ha registrado no se supone. El tipo sale de `parametros.resolve`: un borrador no
calcula, así que sin tipo verificado (o ajuste del cliente) el puente llega hasta la base y la
cuota queda «no evaluable». Ejercicio = año natural (limitación). Importes `Decimal`; en JSON,
cadena.
"""

import uuid
from datetime import date
from decimal import ROUND_HALF_EVEN, Decimal
from typing import Any

from sqlalchemy import text
from sqlalchemy.orm import Session

from engine.bi_plus import fiscal, parametros
from engine.bi_plus.errors import AuditError, NotFound
from engine.metrics.catalog import get_catalog
from engine.metrics.query import PeriodIn, QueryIn, run_query

CENT = Decimal("0.01")
ZERO = Decimal(0)
TYPES = ("ajuste_base", "pago_a_cuenta")
MIN_TEXT = 10
RATE_PARAMETER = "is.tipo_general"


def money(value: Decimal) -> str:
    return format(value.quantize(CENT, rounding=ROUND_HALF_EVEN), "f")


def _row(row: Any) -> dict[str, Any]:
    return {
        "id": int(row[0]),
        "empresa_id": int(row[1]),
        "ejercicio": int(row[2]),
        "tipo": row[3],
        "concepto": row[4],
        "importe": money(Decimal(row[5])),
        "soporte": row[6],
        "creado_por": row[7],
        "creado": row[8].isoformat(),
        "anulado": row[9] is not None,
        "motivo_anulacion": row[10],
    }


COLUMNS = (
    "a.id, a.empresa_id, a.ejercicio, a.tipo, a.concepto, a.importe, a.soporte, u.name, "
    "a.creado, a.anulado, a.motivo_anulacion"
)


def adjustments(
    db: Session, tenant: uuid.UUID, company: int, year: int, *, live_only: bool = False
) -> list[dict[str, Any]]:
    rows = db.execute(
        text(
            f"SELECT {COLUMNS} FROM tax_adjustments a "  # noqa: S608
            "LEFT JOIN users u ON u.id = a.creado_por "
            "WHERE a.tenant_id = :t AND a.empresa_id = :e AND a.ejercicio = :y "
            + ("AND a.anulado IS NULL " if live_only else "")
            + "ORDER BY a.tipo, a.id"
        ),
        {"t": tenant, "e": company, "y": year},
    ).all()
    return [_row(r) for r in rows]


def create_adjustment(
    db: Session,
    tenant: uuid.UUID,
    *,
    company: int,
    year: int,
    kind: str,
    concept: str,
    amount: Decimal,
    support: str,
    actor: uuid.UUID | None,
) -> dict[str, Any]:
    if kind not in TYPES:
        raise AuditError("El tipo de ajuste no es válido.")
    if len(concept.strip()) < 3:
        raise AuditError("Indica el concepto del ajuste.")
    if len(support.strip()) < MIN_TEXT:
        raise AuditError(
            f"Un ajuste necesita su soporte (al menos {MIN_TEXT} caracteres): qué documento o"
            " criterio lo justifica. Sin soporte no hay ajuste."
        )
    if amount == 0:
        raise AuditError("El importe no puede ser cero.")
    if kind == "pago_a_cuenta" and amount < 0:
        raise AuditError("Un pago a cuenta se indica en positivo: es lo que se descuenta.")
    if company not in {c["id"] for c in fiscal.companies(db, tenant)}:
        raise NotFound("Esa empresa no existe.")
    new_id = db.execute(
        text(
            "INSERT INTO tax_adjustments (tenant_id, empresa_id, ejercicio, tipo, concepto, "
            "importe, soporte, creado_por) VALUES (:t, :e, :y, :k, :c, :i, :s, :a) RETURNING id"
        ),
        {
            "t": tenant,
            "e": company,
            "y": year,
            "k": kind,
            "c": concept.strip(),
            "i": amount,
            "s": support.strip(),
            "a": actor,
        },
    ).scalar_one()
    return next(a for a in adjustments(db, tenant, company, year) if a["id"] == int(new_id))


def cancel_adjustment(
    db: Session, tenant: uuid.UUID, adjustment_id: int, reason: str, actor: uuid.UUID | None
) -> None:
    if len(reason.strip()) < MIN_TEXT:
        raise AuditError(f"Explica el motivo de la anulación (al menos {MIN_TEXT} caracteres).")
    done = db.execute(
        text(
            "UPDATE tax_adjustments SET anulado = now(), anulado_por = :a, motivo_anulacion = :m "
            "WHERE tenant_id = :t AND id = :i AND anulado IS NULL"
        ),
        {"t": tenant, "i": adjustment_id, "a": actor, "m": reason.strip()},
    )
    if done.rowcount == 0:  # type: ignore[attr-defined]
        raise NotFound("Ese ajuste no existe o ya está anulado.")


def accounting_result(
    db: Session, tenant: uuid.UUID, company: int, year: int
) -> tuple[Decimal, Decimal] | None:
    """Resultado antes de impuestos e impuesto contabilizado del ejercicio, o None sin datos."""
    posted = db.execute(
        text(
            "SELECT 1 FROM raw.account_move_line WHERE tenant_id = :t AND company_id = :c "
            "AND parent_state = 'posted' AND date BETWEEN :a AND :b LIMIT 1"
        ),
        {"t": tenant, "c": company, "a": date(year, 1, 1), "b": date(year, 12, 31)},
    ).first()
    if posted is None:
        # Sin un solo apunte publicado, un resultado de 0,00 sería un cero inventado.
        return None
    result = run_query(
        db,
        tenant,
        get_catalog(),
        QueryIn(
            metricas=["resultado_antes_impuestos", "impuesto_beneficios"],
            periodo=PeriodIn(desde=date(year, 1, 1), hasta=date(year, 12, 31)),
            filtros={"empresa": [company]},
        ),
    )
    if not result["filas"]:
        return None
    values = result["filas"][0]["valores"]
    before, booked = values.get("resultado_antes_impuestos"), values.get("impuesto_beneficios")
    if before is None:
        return None
    return Decimal(before), Decimal(booked or 0)


def bridge(
    db: Session, tenant: uuid.UUID, today: date, company: int | None, year: int | None
) -> dict[str, Any]:
    available = fiscal.companies(db, tenant)
    chosen = next((c for c in available if c["id"] == company), None) if company else None
    if company and chosen is None:
        raise NotFound("Esa empresa no existe.")
    if chosen is None and available:
        chosen = available[0]
    exercise = year if year is not None else today.year - 1
    base = {"empresas": available, "empresa": chosen, "ejercicio": exercise}
    if chosen is None:
        return {**base, "puente": None, "motivo": "Todavía no hay empresas: sincroniza con Odoo."}
    end = date(exercise, 12, 31)
    territory = fiscal.profile_at(db, tenant, chosen["id"], end)["territorio"]
    if territory is None:
        return {
            **base,
            "puente": None,
            "motivo": "La empresa no tiene territorio fiscal en ese ejercicio.",
        }
    if territory in fiscal.FORAL:
        return {
            **base,
            "puente": None,
            "motivo": "Régimen foral: no se aplica el impuesto sobre sociedades estatal.",
        }
    accounting = accounting_result(db, tenant, chosen["id"], exercise)
    if accounting is None:
        return {
            **base,
            "puente": None,
            "motivo": "No hay resultado contable publicado en ese ejercicio.",
        }
    result, booked = accounting
    entries = adjustments(db, tenant, chosen["id"], exercise, live_only=True)
    base_adjustments = [a for a in entries if a["tipo"] == "ajuste_base"]
    payments = [a for a in entries if a["tipo"] == "pago_a_cuenta"]
    total_adjustments = sum((Decimal(a["importe"]) for a in base_adjustments), ZERO)
    taxable = result + total_adjustments
    rate = parametros.resolve(db, tenant, RATE_PARAMETER, chosen["id"], end)
    quota: Decimal | None = None
    due: Decimal | None = None
    total_payments = sum((Decimal(a["importe"]) for a in payments), ZERO)
    if rate["valor"] is not None:
        quota = taxable * Decimal(rate["valor"]) / Decimal(100)
        due = quota - total_payments
    return {
        **base,
        "motivo": None,
        "puente": {
            "periodo": {"desde": date(exercise, 1, 1).isoformat(), "hasta": end.isoformat()},
            "resultado_contable": money(result),
            "impuesto_contabilizado": money(booked),
            "ajustes": base_adjustments,
            "total_ajustes": money(total_adjustments),
            "base_imponible": money(taxable),
            "tipo": {
                "valor": rate["valor"],
                "origen": rate["origen"],
                "motivo": rate.get("motivo"),
            },
            "cuota": None if quota is None else money(quota),
            "pagos_a_cuenta": payments,
            "total_pagos": money(total_payments),
            "a_ingresar": None if due is None else money(due),
            "notas": [
                "Simulación estatal con un solo tipo, sin otras reducciones, bases imponibles"
                " negativas ni deducciones. Lo que no se ha registrado no se supone.",
                "La cuota solo se calcula con un tipo verificado o un ajuste manual del cliente.",
                "Ejercicio = año natural.",
            ],
        },
    }
