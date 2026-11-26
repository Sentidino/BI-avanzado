"""Declaraciones tributarias presentadas (05b-6): carga manual y versión eficaz de cada periodo.

Una declaración es un dato externo a Odoo: la presenta la empresa o su asesoría. Aquí se guarda
tal como se presentó (casillas, fecha, justificante) y se calcula cuál vale para cada periodo.

Reglas, tomadas de la guía de auditoría fiscal del proyecto:

- **Declarado = desconocido** mientras no haya una declaración cargada. Nunca se supone cero.
- **Se conservan todas las versiones.** Una declaración no se edita ni se borra: se anula con
  motivo, y queda quién y cuándo.
- **Nunca se suma el original al corregido.** La versión eficaz de un periodo sale de su cadena
  de declaraciones, ordenada por fecha de presentación y, a igual fecha, por orden de carga:
    1. Una declaración de alcance `completa` (el original, una sustitutiva o una complementaria
       que repite todos los datos) sustituye a todo lo anterior.
    2. Una complementaria de alcance `incremental` solo suma su importe, casilla a casilla, a la
       base de la última declaración completa. Solo puede tocar casillas que ya constan en ella.
  Quién carga indica el alcance: esta aplicación no presupone la semántica legal de cada modelo,
  que depende del formulario y de su versión.
- Los números de casilla se guardan como los escribe quien carga, junto con la versión del
  formulario si la conoce. No se validan contra el formulario oficial (no hay acceso a su
  definición): la correspondencia entre casillas y conceptos la fijarán los controles que las
  usen, con su regla verificada.
"""

import uuid
from datetime import date
from decimal import Decimal
from typing import Any

from sqlalchemy import text
from sqlalchemy.orm import Session

from engine.bi_plus import fiscal
from engine.bi_plus.errors import AuditError, Conflict, NotFound

MODELS = ("111", "115", "190", "200", "202", "303", "347", "349", "390")
TYPES = ("original", "sustitutiva", "complementaria")
SCOPES = ("completa", "incremental")
# Forma de los periodos, común a todos los modelos: trimestre, mes, anual o pago fraccionado.
# No se restringe por modelo porque esa correspondencia no se ha contrastado con la AEAT.
PERIOD_PATTERN = r"^(0[1-9]|1[0-2]|[1-4]T|0A|[1-3]P)$"
CENT = Decimal("0.01")
MIN_REASON = 10

COLUMNS = (
    "d.id, d.empresa_id, d.modelo, d.ejercicio, d.periodo, d.tipo, d.alcance, "
    "d.fecha_presentacion, d.justificante, d.version_formulario, d.origen, d.notas, u.name, "
    "d.creado, d.anulado, d.motivo_anulacion"
)


def _money(value: Decimal) -> str:
    return format(value.quantize(CENT), "f")


def _declaration(row: Any, boxes: dict[str, str]) -> dict[str, Any]:
    return {
        "id": int(row[0]),
        "empresa_id": int(row[1]),
        "modelo": row[2],
        "ejercicio": int(row[3]),
        "periodo": row[4],
        "tipo": row[5],
        "alcance": row[6],
        "fecha_presentacion": row[7].isoformat(),
        "justificante": row[8],
        "version_formulario": row[9],
        "origen": row[10],
        "notas": row[11],
        "cargada_por": row[12],
        "creado": row[13].isoformat(),
        "anulada": row[14] is not None,
        "motivo_anulacion": row[15],
        "casillas": [{"casilla": k, "importe": v} for k, v in sorted(boxes.items())],
    }


def _boxes(db: Session, tenant: uuid.UUID, ids: list[int]) -> dict[int, dict[str, str]]:
    out: dict[int, dict[str, str]] = {i: {} for i in ids}
    if not ids:
        return out
    rows = db.execute(
        text(
            "SELECT declaracion_id, casilla, importe FROM tax_declaration_boxes "
            "WHERE tenant_id = :t AND declaracion_id = ANY(:ids)"
        ),
        {"t": tenant, "ids": ids},
    ).all()
    for declaration, box, amount in rows:
        out[int(declaration)][box] = _money(Decimal(amount))
    return out


def _load(
    db: Session, tenant: uuid.UUID, where: str, params: dict[str, Any]
) -> list[dict[str, Any]]:
    rows = db.execute(
        text(
            f"SELECT {COLUMNS} FROM tax_declarations d "  # noqa: S608
            "LEFT JOIN users u ON u.id = d.creado_por "
            f"WHERE d.tenant_id = :t AND {where} "
            "ORDER BY d.empresa_id, d.modelo, d.ejercicio, d.periodo, d.fecha_presentacion, d.id"
        ),
        {"t": tenant, **params},
    ).all()
    boxes = _boxes(db, tenant, [int(r[0]) for r in rows])
    return [_declaration(r, boxes[int(r[0])]) for r in rows]


def effective_version(chain: list[dict[str, Any]]) -> dict[str, Any] | None:
    """Versión eficaz de una cadena (ya ordenada): la última completa más sus incrementales.

    Devuelve None si no hay ninguna declaración vigente (sin cargar, o todas anuladas).
    """
    live = [d for d in chain if not d["anulada"]]
    base_index = next(
        (i for i in range(len(live) - 1, -1, -1) if live[i]["alcance"] == "completa"), None
    )
    if base_index is None:
        return None
    base = live[base_index]
    totals = {c["casilla"]: Decimal(c["importe"]) for c in base["casillas"]}
    applied = [base["id"]]
    for later in live[base_index + 1 :]:
        for box in later["casillas"]:
            totals[box["casilla"]] += Decimal(box["importe"])
        applied.append(later["id"])
    return {
        "declaracion_id": live[-1]["id"],
        "tipo": live[-1]["tipo"],
        "fecha_presentacion": live[-1]["fecha_presentacion"],
        "justificante": live[-1]["justificante"],
        "version_formulario": base["version_formulario"],
        "composicion": applied,
        "casillas": [{"casilla": k, "importe": _money(v)} for k, v in sorted(totals.items())],
    }


def periods(db: Session, tenant: uuid.UUID, company: int, year: int) -> list[dict[str, Any]]:
    """Cada periodo con alguna declaración: la versión eficaz y todo su historial."""
    declarations = _load(
        db, tenant, "d.empresa_id = :e AND d.ejercicio = :y", {"e": company, "y": year}
    )
    grouped: dict[tuple[str, str], list[dict[str, Any]]] = {}
    for item in declarations:
        grouped.setdefault((item["modelo"], item["periodo"]), []).append(item)
    return [
        {
            "modelo": model,
            "periodo": period,
            "vigente": effective_version(chain),
            "historial": chain,
        }
        for (model, period), chain in sorted(grouped.items())
    ]


def effective(
    db: Session, tenant: uuid.UUID, company: int, model: str, year: int, period: str
) -> dict[str, Any] | None:
    """Versión eficaz de un periodo, para los controles que concilian contra ella."""
    chain = _load(
        db,
        tenant,
        "d.empresa_id = :e AND d.modelo = :m AND d.ejercicio = :y AND d.periodo = :p",
        {"e": company, "m": model, "y": year, "p": period},
    )
    return effective_version(chain)


def listing(
    db: Session, tenant: uuid.UUID, today: date, company: int | None, year: int | None
) -> dict[str, Any]:
    available = fiscal.companies(db, tenant)
    chosen = next((c for c in available if c["id"] == company), None) if company else None
    if company and chosen is None:
        raise NotFound("Esa empresa no existe.")
    if chosen is None and available:
        chosen = available[0]
    exercise = year if year is not None else today.year
    return {
        "empresas": available,
        "empresa": chosen,
        "ejercicio": exercise,
        "modelos": list(MODELS),
        "periodos": periods(db, tenant, chosen["id"], exercise) if chosen else [],
    }


def create(
    db: Session,
    tenant: uuid.UUID,
    *,
    company: int,
    model: str,
    year: int,
    period: str,
    kind: str,
    scope: str,
    presented: date,
    receipt: str | None,
    form_version: str | None,
    notes: str | None,
    boxes: dict[str, Decimal],
    today: date,
    actor: uuid.UUID | None,
) -> dict[str, Any]:
    if model not in MODELS or kind not in TYPES or scope not in SCOPES:
        raise AuditError("El modelo, el tipo o el alcance de la declaración no son válidos.")
    if scope == "incremental" and kind != "complementaria":
        raise AuditError("Solo una complementaria puede ser incremental.")
    if not boxes:
        raise AuditError("Indica al menos una casilla.")
    if presented > today:
        raise AuditError("La fecha de presentación no puede ser futura.")
    if presented.year < year:
        raise AuditError("La declaración no puede presentarse antes de que empiece su ejercicio.")
    if company not in {c["id"] for c in fiscal.companies(db, tenant)}:
        raise NotFound("Esa empresa no existe.")
    chain = _load(
        db,
        tenant,
        "d.empresa_id = :e AND d.modelo = :m AND d.ejercicio = :y AND d.periodo = :p",
        {"e": company, "m": model, "y": year, "p": period},
    )
    live = [d for d in chain if not d["anulada"]]
    if kind == "original" and live:
        raise Conflict(
            "Ese periodo ya tiene una declaración. Si es una corrección, cárgala como sustitutiva"
            " o complementaria; si la anterior estaba mal cargada, anúlala antes."
        )
    if kind != "original" and not live:
        raise AuditError(
            "Una sustitutiva o complementaria necesita la declaración original cargada."
        )
    if live and presented < date.fromisoformat(live[-1]["fecha_presentacion"]):
        raise AuditError(
            "La fecha de presentación es anterior a la de la última declaración de ese periodo."
        )
    if scope == "incremental":
        base = effective_version(chain)
        known = {c["casilla"] for c in base["casillas"]} if base else set()
        extra = sorted(set(boxes) - known)
        if extra:
            raise AuditError(
                "Una complementaria incremental solo puede ajustar casillas que ya constan en la"
                f" declaración base. Faltan: {', '.join(extra)}."
            )
    new_id = db.execute(
        text(
            "INSERT INTO tax_declarations (tenant_id, empresa_id, modelo, ejercicio, periodo, "
            "tipo, alcance, fecha_presentacion, justificante, version_formulario, notas, "
            "creado_por) "
            "VALUES (:t, :e, :m, :y, :p, :k, :s, :f, :r, :v, :n, :a) RETURNING id"
        ),
        {
            "t": tenant,
            "e": company,
            "m": model,
            "y": year,
            "p": period,
            "k": kind,
            "s": scope,
            "f": presented,
            "r": receipt,
            "v": form_version,
            "n": notes,
            "a": actor,
        },
    ).scalar_one()
    db.execute(
        text(
            "INSERT INTO tax_declaration_boxes (tenant_id, declaracion_id, casilla, importe) "
            "VALUES (:t, :d, :c, :i)"
        ),
        [{"t": tenant, "d": new_id, "c": box, "i": amount} for box, amount in boxes.items()],
    )
    return next(d for d in _load(db, tenant, "d.id = :i", {"i": int(new_id)}))


def cancel(
    db: Session, tenant: uuid.UUID, declaration_id: int, reason: str, actor: uuid.UUID | None
) -> None:
    """Anula una declaración mal cargada. No se borra: queda quién, cuándo y por qué."""
    if len(reason.strip()) < MIN_REASON:
        raise AuditError(f"Explica el motivo de la anulación (al menos {MIN_REASON} caracteres).")
    found = _load(db, tenant, "d.id = :i", {"i": declaration_id})
    if not found or found[0]["anulada"]:
        raise NotFound("Esa declaración no existe o ya está anulada.")
    target = found[0]
    chain = _load(
        db,
        tenant,
        "d.empresa_id = :e AND d.modelo = :m AND d.ejercicio = :y AND d.periodo = :p",
        {
            "e": target["empresa_id"],
            "m": target["modelo"],
            "y": target["ejercicio"],
            "p": target["periodo"],
        },
    )
    rest = [d for d in chain if not d["anulada"] and d["id"] != declaration_id]
    if rest and effective_version(rest) is None:
        raise Conflict(
            "No se puede anular: las complementarias incrementales que quedarían no tendrían"
            " declaración completa sobre la que sumarse. Anúlalas primero."
        )
    db.execute(
        text(
            "UPDATE tax_declarations SET anulado = now(), anulado_por = :a, motivo_anulacion = :m "
            "WHERE tenant_id = :t AND id = :i AND anulado IS NULL"
        ),
        {"t": tenant, "i": declaration_id, "a": actor, "m": reason.strip()},
    )
