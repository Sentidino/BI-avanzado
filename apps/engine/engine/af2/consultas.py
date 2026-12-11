"""Consultas fijadas: lo que se guarda al pulsar «Añadir a mi panel» y cómo se actualiza.

**Se conserva** la definición: pregunta, plantilla y su versión, empresa, modo de corte, supuestos
y gráfica. **Se actualiza** el resultado: al refrescar se vuelve a ejecutar la misma plantilla con
los datos de ese momento, sin IA. La definición la compone el servidor (el navegador no elige el
cliente ni la moneda) y se valida contra `consulta_fija.schema.json` antes de guardarla.

Una consulta fijada es de quien la fijó y de una empresa concreta: no cambia de empresa con el
selector de la cabecera. Otro usuario u otro cliente reciben lo mismo que si no existiera.
"""

import hashlib
import json
import re
import uuid
from datetime import date
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import func, select, text
from sqlalchemy.orm import Session

from engine.af2 import tesoreria
from engine.af2.ejecuciones import RunError, execute, find_template
from engine.af2.esquema import validate_query
from engine.models import Af2PinnedQuery, Af2Run

MAX_PINS = 24
TIMEZONE = "Europe/Madrid"
NO_ASSUMPTIONS = "base"
ASSUMPTION_LABEL = re.compile(r"^supuestos-(\d+)-v(\d+)$")
# Lo que la plantilla sabe dibujar, con las palabras del esquema.
CHARTS = {"line": "lineas", "table": "tabla"}


class PinError(ValueError):
    def __init__(self, message: str, status: int = 422) -> None:
        super().__init__(message)
        self.status = status


class PinIn(BaseModel):
    """Lo que pide la interfaz al fijar. El resto de la definición lo pone el servidor."""

    model_config = ConfigDict(extra="forbid")
    user_id: uuid.UUID
    # Una clave por clic: repetirla devuelve la misma tarjeta.
    clave: str = Field(min_length=8, max_length=80, pattern=r"^[A-Za-z0-9._-]+$")
    empresa: int = Field(gt=0)
    plantilla: str = Field(min_length=1, max_length=60, pattern=r"^[a-z][a-z0-9_]*$")
    titulo: str = Field(min_length=1, max_length=140)
    # Lo que preguntó el usuario. Sin ella, la pregunta de la plantilla.
    pregunta: str | None = Field(default=None, min_length=1, max_length=1200)
    # Sin fecha, corte móvil: el último corte válido en cada actualización.
    corte: date | None = None
    supuestos: int | None = Field(default=None, gt=0)
    grafica: Literal["line", "table"] = "line"
    refresco: Literal["on_data_change", "manual"] = "on_data_change"


def _company(db: Session, tenant: uuid.UUID, empresa: int) -> str:
    row = db.execute(
        text("SELECT moneda FROM mart.dim_empresa WHERE tenant_id = :t AND empresa_id = :e"),
        {"t": tenant, "e": empresa},
    ).one_or_none()
    if row is None:
        raise PinError("Esa empresa no existe en la copia de Odoo de este cliente.", 404)
    return str(row[0] or "EUR")


def build_definition(db: Session, tenant: uuid.UUID, request: PinIn) -> dict[str, Any]:
    """Objeto canónico de la consulta fija, compuesto por el servidor y validado con el esquema."""
    template = find_template(request.plantilla)
    if not template.disponible:
        raise PinError(f"«{template.titulo}» todavía no se puede fijar: no está disponible.", 409)
    if template.id != "weekly_liquidity":
        raise PinError("Esa plantilla todavía no se puede fijar en un panel.", 409)
    currency = _company(db, tenant, request.empresa)
    series = ["base"]
    version = NO_ASSUMPTIONS
    if request.supuestos is not None:
        try:
            chosen = tesoreria.get_set(db, tenant, request.empresa, request.supuestos)
        except tesoreria.AssumptionError as error:
            raise PinError(str(error), error.status) from error
        series.append("downside")
        version = tesoreria.version_label(chosen)
    definition: dict[str, Any] = {
        "schema_version": "1.0",
        "title": request.titulo.strip(),
        "question": (request.pregunta or template.pregunta).strip(),
        "scope": {
            "tenant": str(tenant),
            "connection": "odoo",
            "companies": [str(request.empresa)],
            "perimeter": "company",
            "currency": currency,
            "timezone": TIMEZONE,
        },
        "cutoff": (
            {"mode": "latest_valid_cutoff"}
            if request.corte is None
            else {"mode": "fixed", "date": request.corte.isoformat()}
        ),
        "query": {
            "template": template.id,
            "metric": template.metrica,
            "definition_version": template.version,
            "grain": "week",
            "periods": tesoreria.WEEKS,
            "window": "forward",
            "series": series,
            "assumption_set_version": version,
            "group_by": "scenario",
            "chart": request.grafica,
        },
        "segments": {"customer_ids": [], "project_ids": []},
        # D08 semanal exige el umbral cero rotulado.
        "render": {
            "threshold": 0,
            "threshold_label": "Reserva operativa cubierta",
            "show_table": True,
        },
        "refresh": request.refresco,
    }
    problems = validate_query(definition)
    if problems:
        raise PinError("La consulta no se puede guardar: " + " ".join(problems))
    return definition


def definition_hash(definition: dict[str, Any]) -> str:
    """Huella de la definición: identifica la consulta aunque cambie su resultado."""
    canonical = json.dumps(definition, sort_keys=True, separators=(",", ":"), ensure_ascii=False)
    return hashlib.sha256(canonical.encode()).hexdigest()


def run_request(db: Session, row: Af2PinnedQuery) -> tuple[dict[str, Any], date | None]:
    """Parámetros de la plantilla y corte que pide una definición guardada.

    Si la definición ya no se puede ejecutar tal cual (otra versión de plantilla, supuestos que
    ya no existen), no se adapta en silencio: requiere revisión.
    """
    definition = row.definicion
    query = definition["query"]
    template = find_template(query["template"])
    if not template.disponible or template.version != query["definition_version"]:
        raise PinError("La plantilla de esta consulta ha cambiado: requiere revisión.", 409)
    params: dict[str, Any] = {}
    label = query.get("assumption_set_version")
    if label and label != NO_ASSUMPTIONS:
        match = ASSUMPTION_LABEL.fullmatch(label)
        if match is None:
            raise PinError(
                "Los supuestos de esta consulta no se reconocen: requiere revisión.", 409
            )
        try:
            chosen = tesoreria.get_set(db, row.tenant_id, row.empresa_id, int(match.group(1)))
        except tesoreria.AssumptionError as error:
            raise PinError("Los supuestos de esta consulta ya no existen.", 409) from error
        if chosen.version != int(match.group(2)):
            raise PinError("Los supuestos de esta consulta han cambiado: requiere revisión.", 409)
        params["supuestos"] = chosen.id
    cutoff = definition["cutoff"]
    fixed = date.fromisoformat(cutoff["date"]) if cutoff["mode"] == "fixed" else None
    return params, fixed


def _json(db: Session, row: Af2PinnedQuery, error: str | None = None) -> dict[str, Any]:
    package: dict[str, Any] | None = None
    if row.ultimo_run_id is not None:
        run = db.get(Af2Run, row.ultimo_run_id)
        if run is not None and run.tenant_id == row.tenant_id:
            package = {**run.paquete, "huella": run.huella, "creado": run.created_at.isoformat()}
    return {
        "id": str(row.id),
        "empresa_id": row.empresa_id,
        "plantilla": row.plantilla,
        "titulo": row.titulo,
        "pregunta": row.definicion["question"],
        "definicion": row.definicion,
        "huella": row.huella,
        "revision": row.revision,
        "orden": row.orden,
        "creado": row.created_at.isoformat(),
        "actualizado": row.updated_at.isoformat(),
        # Última ejecución válida. Si el refresco falla, se conserva y se dice el motivo.
        "resultado": package,
        "error": error,
    }


def _own(db: Session, tenant: uuid.UUID, user: uuid.UUID, pin_id: uuid.UUID) -> Af2PinnedQuery:
    row = db.execute(
        select(Af2PinnedQuery).where(
            Af2PinnedQuery.tenant_id == tenant,
            Af2PinnedQuery.user_id == user,
            Af2PinnedQuery.id == pin_id,
        )
    ).scalar_one_or_none()
    if row is None:
        raise PinError("Consulta fijada no encontrada.", 404)
    return row


def _execute(db: Session, row: Af2PinnedQuery) -> str | None:
    """Ejecuta la definición y apunta la tarjeta al resultado nuevo. Devuelve el error, si lo hay.

    Si falla, la tarjeta conserva su última ejecución válida.
    """
    try:
        params, cutoff = run_request(db, row)
        package = execute(
            db, row.tenant_id, row.plantilla, row.empresa_id, params, cutoff, row.user_id
        )
    except (PinError, RunError) as error:
        return str(error)
    run_id = uuid.UUID(package["run_id"])
    if row.ultimo_run_id != run_id:
        row.ultimo_run_id = run_id
        row.updated_at = func.now()
        db.flush()
        db.refresh(row)
    return None


def save(db: Session, tenant: uuid.UUID, request: PinIn) -> dict[str, Any]:
    """Fija una consulta y calcula su primer resultado. Repetir la misma clave no crea otra."""
    existing = db.execute(
        select(Af2PinnedQuery).where(
            Af2PinnedQuery.tenant_id == tenant,
            Af2PinnedQuery.user_id == request.user_id,
            Af2PinnedQuery.clave_idempotencia == request.clave,
        )
    ).scalar_one_or_none()
    if existing is not None:
        return _json(db, existing)
    count = db.execute(
        select(func.count())
        .select_from(Af2PinnedQuery)
        .where(Af2PinnedQuery.tenant_id == tenant, Af2PinnedQuery.user_id == request.user_id)
    ).scalar_one()
    if count >= MAX_PINS:
        raise PinError(f"Ya tienes {MAX_PINS} consultas fijadas: quita alguna antes.", 409)
    definition = build_definition(db, tenant, request)
    row = Af2PinnedQuery(
        tenant_id=tenant,
        user_id=request.user_id,
        empresa_id=request.empresa,
        plantilla=request.plantilla,
        titulo=definition["title"],
        definicion=definition,
        huella=definition_hash(definition),
        clave_idempotencia=request.clave,
        orden=int(count),
    )
    db.add(row)
    db.flush()
    db.refresh(row)
    return _json(db, row, _execute(db, row))


def list_pins(db: Session, tenant: uuid.UUID, user: uuid.UUID) -> list[dict[str, Any]]:
    rows = db.execute(
        select(Af2PinnedQuery)
        .where(Af2PinnedQuery.tenant_id == tenant, Af2PinnedQuery.user_id == user)
        .order_by(Af2PinnedQuery.orden, Af2PinnedQuery.created_at)
    ).scalars()
    return [_json(db, row) for row in rows]


def get_pin(db: Session, tenant: uuid.UUID, user: uuid.UUID, pin_id: uuid.UUID) -> dict[str, Any]:
    return _json(db, _own(db, tenant, user, pin_id))


def refresh(db: Session, tenant: uuid.UUID, user: uuid.UUID, pin_id: uuid.UUID) -> dict[str, Any]:
    """Vuelve a ejecutar la misma definición con los datos de ahora. Sin IA."""
    row = _own(db, tenant, user, pin_id)
    return _json(db, row, _execute(db, row))


def rename(
    db: Session,
    tenant: uuid.UUID,
    user: uuid.UUID,
    pin_id: uuid.UUID,
    title: str,
    expected_revision: int,
) -> dict[str, Any]:
    """Cambia el título. Si otra edición llegó antes, se dice: no se pisa."""
    row = _own(db, tenant, user, pin_id)
    if row.revision != expected_revision:
        raise PinError(
            "Esta consulta se ha cambiado desde que la abriste. Recarga y vuelve a intentarlo.",
            409,
        )
    definition = {**row.definicion, "title": title.strip()}
    problems = validate_query(definition)
    if problems:
        raise PinError("El título no es válido: " + " ".join(problems))
    row.titulo = definition["title"]
    row.definicion = definition
    row.huella = definition_hash(definition)
    row.revision += 1
    row.updated_at = func.now()
    db.flush()
    db.refresh(row)
    return _json(db, row)


def remove(db: Session, tenant: uuid.UUID, user: uuid.UUID, pin_id: uuid.UUID) -> None:
    """Quita la tarjeta del panel. Las ejecuciones ya hechas se conservan."""
    db.delete(_own(db, tenant, user, pin_id))
    db.flush()
