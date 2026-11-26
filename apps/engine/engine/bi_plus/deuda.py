"""Deuda tributaria y pagos (05b-12): declarado, pagado, compensado y aplazado.

La deuda de un periodo es lo que su declaración dice a ingresar (la casilla que indica el
cliente, en la versión eficaz de la declaración). Lo que la extingue son eventos con su
referencia y su evidencia, que registra una persona:

    cierre = declarado - pagos acreditados - compensaciones acreditadas + ajustes

- **Un pago pendiente de acreditar no cuenta.** Una orden de domiciliación acredita una
  instrucción, no el cargo efectivo: «pago identificado: 2.000 €, pendiente de acreditar:
  1.200 €».
- **Un aplazamiento cambia el calendario, no extingue la deuda.** Se guarda con su nueva
  fecha.
- **Un evento puede enlazarse a un apunte del extracto bancario**, y entonces se verifica que
  el importe coincide (salida de caja) y que ese apunte no respalda dos eventos. Nunca se
  empareja por importe: el enlace es explícito.
- **No se afirma que una deuda esté vencida:** no hay fechas límite verificadas. Para decirlo
  harían falta la fecha, el estado de la deuda y los posibles acuerdos.
- Un resultado a devolver, a compensar o cero no es deuda a ingresar: sale como «sin deuda a
  ingresar».
- Los eventos no se borran: se anulan con motivo y queda quién y cuándo. Importes `Decimal`.
"""

import uuid
from datetime import date
from decimal import ROUND_HALF_EVEN, Decimal
from typing import Any

from sqlalchemy import text
from sqlalchemy.orm import Session

from engine.bi_plus import declaraciones, fiscal
from engine.bi_plus.errors import AuditError, Conflict, NotFound

CENT = Decimal("0.01")
ZERO = Decimal(0)
KINDS = ("pago", "compensacion", "aplazamiento", "ajuste")
STATES = ("acreditado", "pendiente")
MODELS = ("303", "111", "115", "200")
MIN_TEXT = 10

COLUMNS = (
    "e.id, e.empresa_id, e.modelo, e.ejercicio, e.periodo, e.tipo, e.fecha, e.importe, "
    "e.referencia, e.evidencia, e.estado, e.vence_nuevo, e.apunte_banco_id, u.name, e.creado, "
    "e.anulado, e.motivo_anulacion"
)


def money(value: Decimal) -> str:
    return format(value.quantize(CENT, rounding=ROUND_HALF_EVEN), "f")


def _event(row: Any) -> dict[str, Any]:
    return {
        "id": int(row[0]),
        "empresa_id": int(row[1]),
        "modelo": row[2],
        "ejercicio": int(row[3]),
        "periodo": row[4],
        "tipo": row[5],
        "fecha": row[6].isoformat(),
        "importe": money(Decimal(row[7])),
        "referencia": row[8],
        "evidencia": row[9],
        "estado": row[10],
        "vence_nuevo": row[11].isoformat() if row[11] else None,
        "apunte_banco_id": row[12],
        "registrado_por": row[13],
        "creado": row[14].isoformat(),
        "anulado": row[15] is not None,
        "motivo_anulacion": row[16],
    }


def events(
    db: Session,
    tenant: uuid.UUID,
    company: int,
    model: str,
    year: int,
    period: str,
) -> list[dict[str, Any]]:
    rows = db.execute(
        text(
            f"SELECT {COLUMNS} FROM tax_debt_events e "  # noqa: S608
            "LEFT JOIN users u ON u.id = e.creado_por "
            "WHERE e.tenant_id = :t AND e.empresa_id = :c AND e.modelo = :m AND e.ejercicio = :y "
            "AND e.periodo = :p ORDER BY e.fecha, e.id"
        ),
        {"t": tenant, "c": company, "m": model, "y": year, "p": period},
    ).all()
    return [_event(r) for r in rows]


def declared_debt(
    db: Session, tenant: uuid.UUID, company: int, model: str, year: int, period: str
) -> tuple[Decimal | None, str | None]:
    """Lo que la versión eficaz de la declaración dice a ingresar, o por qué no se sabe."""
    version = declaraciones.effective(db, tenant, company, model, year, period)
    if version is None:
        return None, "No hay declaración vigente de ese periodo."
    history = declaraciones.box_map(db, tenant, model, "a_ingresar")
    end = declaraciones.period_bounds(year, period)
    mapping = declaraciones.map_at(history, end[1] if end else date(year, 12, 31))
    if mapping is None:
        return None, "Falta indicar qué casilla del modelo es el importe a ingresar."
    amounts = {c["casilla"]: Decimal(c["importe"]) for c in version["casillas"]}
    missing = [b for b in mapping["casillas"] if b not in amounts]
    if missing:
        return None, f"La declaración no trae las casillas {', '.join(missing)}."
    return sum((amounts[b] for b in mapping["casillas"]), ZERO), None


def settle(
    declared: Decimal | None, reason: str | None, history: list[dict[str, Any]]
) -> dict[str, Any]:
    """Cierre de una deuda a partir de lo declarado y de sus eventos vigentes."""
    live = [e for e in history if not e["anulado"]]

    def total(kind: str, state: str | None = None) -> Decimal:
        return sum(
            (
                Decimal(e["importe"])
                for e in live
                if e["tipo"] == kind and (state is None or e["estado"] == state)
            ),
            ZERO,
        )

    paid = total("pago", "acreditado")
    offset = total("compensacion", "acreditado")
    awaiting = total("pago", "pendiente") + total("compensacion", "pendiente")
    adjustments = total("ajuste")
    deferrals = [e for e in live if e["tipo"] == "aplazamiento"]
    deferral = max(deferrals, key=lambda e: (e["fecha"], e["id"])) if deferrals else None
    base: dict[str, Any] = {
        "declarado": None if declared is None else money(declared),
        "motivo": reason,
        "pagado": money(paid),
        "compensado": money(offset),
        "pendiente_de_acreditar": money(awaiting),
        "ajustes": money(adjustments),
        "aplazamiento": None
        if deferral is None
        else {"importe": deferral["importe"], "vence_nuevo": deferral["vence_nuevo"]},
        "saldo": None,
        "estado": "sin_declarado",
    }
    if declared is None:
        return base
    if declared <= 0:
        return {**base, "estado": "sin_deuda"}
    balance = declared - paid - offset + adjustments
    state = "saldada" if balance == 0 else "pendiente" if balance > 0 else "exceso"
    return {**base, "saldo": money(balance), "estado": state}


def overview(
    db: Session, tenant: uuid.UUID, today: date, company: int | None, year: int | None
) -> dict[str, Any]:
    available = fiscal.companies(db, tenant)
    chosen = next((c for c in available if c["id"] == company), None) if company else None
    if company and chosen is None:
        raise NotFound("Esa empresa no existe.")
    if chosen is None and available:
        chosen = available[0]
    exercise = year if year is not None else today.year
    base: dict[str, Any] = {"empresas": available, "empresa": chosen, "ejercicio": exercise}
    if chosen is None:
        return {**base, "deudas": []}
    periods = db.execute(
        text(
            "SELECT DISTINCT modelo, periodo FROM tax_declarations WHERE tenant_id = :t "
            "AND empresa_id = :c AND ejercicio = :y AND anulado IS NULL AND modelo = ANY(:m) "
            "UNION SELECT DISTINCT modelo, periodo FROM tax_debt_events WHERE tenant_id = :t "
            "AND empresa_id = :c AND ejercicio = :y ORDER BY 1, 2"
        ),
        {"t": tenant, "c": chosen["id"], "y": exercise, "m": list(MODELS)},
    ).all()
    out = []
    for model, period in periods:
        declared, reason = declared_debt(db, tenant, chosen["id"], model, exercise, period)
        history = events(db, tenant, chosen["id"], model, exercise, period)
        out.append(
            {
                "modelo": model,
                "periodo": period,
                **settle(declared, reason, history),
                "eventos": history,
            }
        )
    return {**base, "deudas": out}


def register(
    db: Session,
    tenant: uuid.UUID,
    *,
    company: int,
    model: str,
    year: int,
    period: str,
    kind: str,
    day: date,
    amount: Decimal,
    reference: str,
    evidence: str,
    state: str,
    new_due: date | None,
    bank_line: int | None,
    today: date,
    actor: uuid.UUID | None,
) -> dict[str, Any]:
    if model not in MODELS or kind not in KINDS or state not in STATES:
        raise AuditError("El modelo, el tipo o el estado no son válidos.")
    if len(reference.strip()) < 3:
        raise AuditError("Indica la referencia (NRC, carta de pago, acuerdo…).")
    if len(evidence.strip()) < MIN_TEXT:
        raise AuditError(
            f"Indica la evidencia (al menos {MIN_TEXT} caracteres): qué documento acredita el"
            " evento. Sin evidencia no hay evento."
        )
    if amount == 0 or (kind != "ajuste" and amount < 0):
        raise AuditError("El importe debe ser positivo (solo un ajuste puede ser negativo).")
    if day > today:
        raise AuditError("La fecha del evento no puede ser futura.")
    if kind == "aplazamiento":
        if new_due is None or new_due <= day:
            raise AuditError("Un aplazamiento necesita su nueva fecha de vencimiento, posterior.")
        state = "acreditado"
    elif new_due is not None:
        raise AuditError("Solo un aplazamiento lleva nueva fecha de vencimiento.")
    if company not in {c["id"] for c in fiscal.companies(db, tenant)}:
        raise NotFound("Esa empresa no existe.")
    declared, reason = declared_debt(db, tenant, company, model, year, period)
    if declared is None:
        raise AuditError(f"No se puede registrar: {reason}")
    if declared <= 0:
        raise AuditError(
            "Ese periodo no tiene deuda a ingresar: el resultado es cero o a devolver."
        )
    if bank_line is not None:
        if kind not in ("pago", "compensacion"):
            raise AuditError("Solo un pago puede enlazarse a un apunte del extracto bancario.")
        row = db.execute(
            text(
                "SELECT amount FROM raw.account_bank_statement_line "
                "WHERE tenant_id = :t AND odoo_id = :i"
            ),
            {"t": tenant, "i": bank_line},
        ).one_or_none()
        if row is None:
            raise AuditError("Ese apunte del extracto bancario no existe.")
        if kind != "pago" or Decimal(row[0]) != -amount:
            raise AuditError(
                "El apunte del extracto no coincide con el pago: debe ser una salida de caja por"
                " el mismo importe. No se empareja solo por importe: comprueba el apunte."
            )
        used = db.execute(
            text(
                "SELECT 1 FROM tax_debt_events WHERE tenant_id = :t AND apunte_banco_id = :i "
                "AND anulado IS NULL"
            ),
            {"t": tenant, "i": bank_line},
        ).first()
        if used:
            raise Conflict("Ese apunte del extracto ya respalda otro evento.")
        # El cargo consta en el extracto: queda acreditado.
        state = "acreditado"
    new_id = db.execute(
        text(
            "INSERT INTO tax_debt_events (tenant_id, empresa_id, modelo, ejercicio, periodo, tipo, "
            "fecha, importe, referencia, evidencia, estado, vence_nuevo, apunte_banco_id, "
            "creado_por) VALUES (:t, :c, :m, :y, :p, :k, :d, :i, :r, :e, :s, :n, :b, :a) "
            "RETURNING id"
        ),
        {
            "t": tenant,
            "c": company,
            "m": model,
            "y": year,
            "p": period,
            "k": kind,
            "d": day,
            "i": amount,
            "r": reference.strip(),
            "e": evidence.strip(),
            "s": state,
            "n": new_due,
            "b": bank_line,
            "a": actor,
        },
    ).scalar_one()
    return next(
        e for e in events(db, tenant, company, model, year, period) if e["id"] == int(new_id)
    )


def cancel(
    db: Session, tenant: uuid.UUID, event_id: int, reason: str, actor: uuid.UUID | None
) -> None:
    if len(reason.strip()) < MIN_TEXT:
        raise AuditError(f"Explica el motivo de la anulación (al menos {MIN_TEXT} caracteres).")
    done = db.execute(
        text(
            "UPDATE tax_debt_events SET anulado = now(), anulado_por = :a, motivo_anulacion = :m "
            "WHERE tenant_id = :t AND id = :i AND anulado IS NULL"
        ),
        {"t": tenant, "i": event_id, "a": actor, "m": reason.strip()},
    )
    if done.rowcount == 0:  # type: ignore[attr-defined]
        raise NotFound("Ese evento no existe o ya está anulado.")
