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

import json
import re
import uuid
from datetime import date, timedelta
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
BOX_PATTERN = r"^[0-9A-Za-z.\-]{1,12}$"
# Conceptos que un control concilia con una declaración, y qué es cada uno. Los números de casilla
# que los forman no se escriben aquí: los indica el cliente, según su formulario.
CONCEPTS: dict[tuple[str, str], str] = {
    ("303", "cuota_devengada"): "Cuota de IVA devengada: las casillas del 303 que la suman.",
    ("111", "retenciones"): (
        "Retenciones de trabajo y profesionales: casillas del 111 y cuentas del libro."
    ),
    ("115", "retenciones"): "Retenciones de alquileres: casillas del 115 y cuentas del libro.",
    ("303", "a_ingresar"): "Importe a ingresar (o a devolver, en negativo) del modelo 303.",
    ("111", "a_ingresar"): "Importe a ingresar que declara el modelo 111.",
    ("115", "a_ingresar"): "Importe a ingresar que declara el modelo 115.",
    (
        "200",
        "resultado_contable",
    ): "Resultado contable antes de impuestos que declara el modelo 200.",
    ("200", "base_imponible"): "Base imponible que declara el modelo 200.",
    (
        "200",
        "a_ingresar",
    ): "Importe a ingresar (o a devolver, en negativo) que declara el modelo 200.",
}
# Nombre corto de cada concepto, para títulos y etiquetas.
LABELS: dict[tuple[str, str], str] = {
    ("303", "cuota_devengada"): "cuota devengada",
    ("111", "retenciones"): "retenciones",
    ("115", "retenciones"): "retenciones",
    ("303", "a_ingresar"): "importe a ingresar",
    ("111", "a_ingresar"): "importe a ingresar",
    ("115", "a_ingresar"): "importe a ingresar",
    ("200", "resultado_contable"): "resultado contable",
    ("200", "base_imponible"): "base imponible",
    ("200", "a_ingresar"): "importe a ingresar",
}
# Conceptos cuyo lado del libro lo indica el cliente (prefijos de cuenta). En el 303 es la 477.
NEEDS_ACCOUNTS = {("111", "retenciones"), ("115", "retenciones")}
ACCOUNT_PATTERN = r"^\d{1,10}$"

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


def box_map(db: Session, tenant: uuid.UUID, model: str, concept: str) -> list[dict[str, Any]]:
    """Correspondencias de un concepto, de la más reciente a la más antigua."""
    rows = db.execute(
        text(
            "SELECT vigente_desde, casillas, cuentas, actualizado FROM tax_box_map "
            "WHERE tenant_id = :t AND modelo = :m AND concepto = :c ORDER BY vigente_desde DESC"
        ),
        {"t": tenant, "m": model, "c": concept},
    ).all()
    return [
        {
            "vigente_desde": r[0].isoformat(),
            "casillas": list(r[1]),
            "cuentas": list(r[2]) if r[2] is not None else None,
            "actualizado": r[3].isoformat(),
        }
        for r in rows
    ]


def map_at(history: list[dict[str, Any]], day: date) -> dict[str, Any] | None:
    """Correspondencia de un concepto en una fecha: la más reciente ya iniciada."""
    iso = day.isoformat()
    return next((m for m in history if m["vigente_desde"] <= iso), None)


def boxes_at(history: list[dict[str, Any]], day: date) -> list[str] | None:
    """Casillas del concepto en una fecha, o None si todavía no se habían indicado."""
    found = map_at(history, day)
    return list(found["casillas"]) if found else None


def box_maps(db: Session, tenant: uuid.UUID) -> dict[str, Any]:
    return {
        "mapas": [
            {
                "modelo": model,
                "concepto": concept,
                "descripcion": description,
                "etiqueta": LABELS[(model, concept)],
                "necesita_cuentas": (model, concept) in NEEDS_ACCOUNTS,
                "historial": box_map(db, tenant, model, concept),
            }
            for (model, concept), description in CONCEPTS.items()
        ]
    }


def save_box_map(
    db: Session,
    tenant: uuid.UUID,
    model: str,
    concept: str,
    boxes: list[str],
    since: date,
    actor: uuid.UUID | None,
    accounts: list[str] | None = None,
) -> dict[str, Any]:
    if (model, concept) not in CONCEPTS:
        raise AuditError("Ese modelo y concepto no se conciliaban todavía.")
    cleaned = [b.strip() for b in boxes]
    if not cleaned or len(cleaned) > 40 or len(set(cleaned)) != len(cleaned):
        raise AuditError("Indica entre una y 40 casillas, sin repetir.")
    if not all(re.fullmatch(BOX_PATTERN, b) for b in cleaned):
        raise AuditError("Alguna casilla no es válida: usa letras, números, punto o guion.")
    prefixes: list[str] | None = None
    if (model, concept) in NEEDS_ACCOUNTS:
        prefixes = [a.strip() for a in accounts or []]
        if not prefixes or len(prefixes) > 20 or len(set(prefixes)) != len(prefixes):
            raise AuditError("Indica entre una y 20 cuentas del libro, sin repetir.")
        if not all(re.fullmatch(ACCOUNT_PATTERN, a) for a in prefixes):
            raise AuditError(
                "Cada cuenta es un prefijo numérico del plan de cuentas (por ejemplo, 4751)."
            )
    elif accounts:
        raise AuditError("Este concepto no admite cuentas: el control usa las suyas.")
    db.execute(
        text(
            "INSERT INTO tax_box_map (tenant_id, modelo, concepto, casillas, cuentas, "
            "vigente_desde, actualizado_por) VALUES (:t, :m, :c, CAST(:b AS jsonb), "
            "CAST(:a AS jsonb), :d, :u) "
            "ON CONFLICT (tenant_id, modelo, concepto, vigente_desde) DO UPDATE SET "
            "casillas = EXCLUDED.casillas, cuentas = EXCLUDED.cuentas, actualizado = now(), "
            "actualizado_por = EXCLUDED.actualizado_por"
        ),
        {
            "t": tenant,
            "m": model,
            "c": concept,
            "b": json.dumps(cleaned),
            "a": json.dumps(prefixes) if prefixes is not None else None,
            "d": since,
            "u": actor,
        },
    )
    return box_maps(db, tenant)


def period_bounds(year: int, period: str) -> tuple[date, date] | None:
    """Primer y último día de un trimestre (`1T`) o de un mes (`07`). Otros periodos: None."""
    if period in ("1T", "2T", "3T", "4T"):
        first = 3 * int(period[0]) - 2
        start = date(year, first, 1)
        end = date(year + (first == 10), 1 if first == 10 else first + 3, 1) - timedelta(days=1)
        return start, end
    if period.isdigit() and 1 <= int(period) <= 12:
        month = int(period)
        start = date(year, month, 1)
        end = date(year + (month == 12), 1 if month == 12 else month + 1, 1) - timedelta(days=1)
        return start, end
    return None
