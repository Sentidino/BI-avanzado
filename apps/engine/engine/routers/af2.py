"""Análisis financiero II: plantillas de cálculo y ejecuciones con su paquete de resultados."""

import uuid
from datetime import date, datetime
from decimal import Decimal
from typing import Annotated, Any, Literal
from zoneinfo import ZoneInfo

from fastapi import APIRouter, HTTPException, Path, Query, status
from pydantic import BaseModel, ConfigDict, Field

from engine.af2 import consultas, declaraciones, liquidez, narracion, tesoreria
from engine.af2.ejecuciones import RunError, execute, get_run
from engine.af2.paquete import LIMIT_CODES
from engine.af2.plantillas import registry
from engine.routers.odoo import Db, TenantId

router = APIRouter(prefix="/af2", tags=["analisis-financiero-ii"])
MADRID = ZoneInfo("Europe/Madrid")
# Importes como texto decimal con dos decimales como mucho: nunca como número de coma flotante.
AMOUNT = r"^\d{1,15}(\.\d{1,2})?$"
Company = Annotated[int, Query(gt=0)]


@router.get("/templates")
def templates(tenant: TenantId) -> dict[str, Any]:
    """Plantillas registradas, con las que están disponibles, y los códigos de salida parcial."""
    return {
        "plantillas": [template.to_json() for template in registry().values()],
        "codigos": LIMIT_CODES,
    }


class RunIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    plantilla: str = Field(min_length=1, max_length=60, pattern=r"^[a-z][a-z0-9_]*$")
    # Una ejecución es siempre de una sola empresa: no hay «todas».
    empresa: int = Field(gt=0)
    parametros: dict[str, Any] = Field(default_factory=dict)
    # Sin fecha, el último corte válido (el día de la última sincronización correcta).
    corte: date | None = None
    user_id: uuid.UUID | None = None


def _http(error: RunError) -> HTTPException:
    return HTTPException(status_code=error.status, detail=str(error))


@router.post("/run", status_code=status.HTTP_201_CREATED)
def run(payload: RunIn, tenant: TenantId, db: Db) -> dict[str, Any]:
    """Ejecuta una plantilla para una empresa y guarda su paquete de resultados."""
    try:
        package = execute(
            db,
            tenant,
            payload.plantilla,
            payload.empresa,
            payload.parametros,
            payload.corte,
            payload.user_id,
        )
    except RunError as error:
        raise _http(error) from error
    db.commit()
    return package


@router.get("/run/{run_id}")
def read_run(
    run_id: uuid.UUID,
    tenant: TenantId,
    db: Db,
    empresa: Annotated[int | None, Query(gt=0)] = None,
) -> dict[str, Any]:
    """Una ejecución ya hecha. Con `empresa`, solo si es de esa empresa."""
    try:
        return get_run(db, tenant, run_id, empresa)
    except RunError as error:
        raise _http(error) from error


@router.post("/run/{run_id}/narracion", status_code=status.HTTP_201_CREATED)
def add_narration(
    run_id: uuid.UUID, payload: narracion.NarrationIn, tenant: TenantId, db: Db
) -> dict[str, Any]:
    """Guarda la explicación verificada de una ejecución. Rechaza lo que cite algo que no tiene."""
    try:
        saved = narracion.store(db, tenant, run_id, payload)
    except RunError as error:
        raise _http(error) from error
    db.commit()
    return saved


@router.get("/run/{run_id}/narracion")
def read_narration(run_id: uuid.UUID, tenant: TenantId, db: Db) -> dict[str, Any]:
    """La última explicación guardada de la ejecución, sin volver a llamar a la IA."""
    try:
        found = narracion.latest(db, tenant, run_id)
    except RunError as error:
        raise _http(error) from error
    return {"narracion": found}


@router.post("/run/{run_id}/declaraciones", status_code=status.HTTP_201_CREATED)
def add_statement(
    run_id: uuid.UUID, payload: declaraciones.StatementIn, tenant: TenantId, db: Db
) -> dict[str, Any]:
    """Guarda lo que la persona dice sobre un análisis. Nunca cambia las cifras de Odoo."""
    try:
        saved = declaraciones.store(db, tenant, run_id, payload)
    except RunError as error:
        raise _http(error) from error
    db.commit()
    return saved


@router.get("/run/{run_id}/declaraciones")
def list_statements(run_id: uuid.UUID, tenant: TenantId, db: Db) -> dict[str, Any]:
    try:
        return {"declaraciones": declaraciones.list_for_run(db, tenant, run_id)}
    except RunError as error:
        raise _http(error) from error


# ------------------------------------------------------------------------------- liquidez


class LiquidityIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    empresa: int = Field(gt=0)
    tipo: Literal["reserva", "linea", "restringida"]
    nombre: str = Field(min_length=1, max_length=120)
    importe: str = Field(pattern=AMOUNT)
    # Solo en una línea de crédito. Sin él, una línea se registra sin nada dispuesto.
    dispuesto: str | None = Field(default=None, pattern=AMOUNT)
    elegible: bool = True
    vigente_desde: date
    vigente_hasta: date | None = None
    nota: str | None = Field(default=None, max_length=300)
    user_id: uuid.UUID | None = None


class RetireIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    user_id: uuid.UUID | None = None


def _liquidity_http(error: liquidez.LiquidityError) -> HTTPException:
    return HTTPException(status_code=error.status, detail=str(error))


def _today() -> date:
    return datetime.now(MADRID).date()


@router.get("/liquidez")
def liquidity(tenant: TenantId, db: Db, empresa: Company) -> dict[str, Any]:
    """Reserva, líneas de crédito y caja restringida de una empresa: lo vigente hoy y el resto."""
    try:
        return liquidez.overview(db, tenant, empresa, _today())
    except liquidez.LiquidityError as error:
        raise _liquidity_http(error) from error


@router.post("/liquidez", status_code=status.HTTP_201_CREATED)
def add_liquidity(payload: LiquidityIn, tenant: TenantId, db: Db) -> dict[str, Any]:
    """Registra una reserva, una línea de crédito o una caja restringida."""
    try:
        item = liquidez.create(
            db,
            tenant,
            payload.empresa,
            kind=payload.tipo,
            name=payload.nombre,
            amount=Decimal(payload.importe),
            drawn=None if payload.dispuesto is None else Decimal(payload.dispuesto),
            eligible=payload.elegible,
            since=payload.vigente_desde,
            until=payload.vigente_hasta,
            note=payload.nota,
            user=payload.user_id,
        )
        created = item.id
        db.commit()
        return {"id": created, **liquidez.overview(db, tenant, payload.empresa, _today())}
    except liquidez.LiquidityError as error:
        raise _liquidity_http(error) from error


@router.post("/liquidez/{item_id}/retirar")
def retire_liquidity(
    item_id: Annotated[int, Path(gt=0)], payload: RetireIn, tenant: TenantId, db: Db
) -> dict[str, Any]:
    """Retira un dato de liquidez: deja de contar, pero no se borra."""
    try:
        retired = liquidez.retire(db, tenant, item_id, payload.user_id)
    except liquidez.LiquidityError as error:
        raise _liquidity_http(error) from error
    db.commit()
    return retired


# ------------------------------------------------------------------------------- supuestos


class AssumptionsIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    empresa: int = Field(gt=0)
    nombre: str = Field(min_length=1, max_length=120)
    supuestos: list[tesoreria.MoveIn] = Field(min_length=1, max_length=50)
    # Conjunto del que sale esta versión. Sin él, es la primera.
    origen: int | None = Field(default=None, gt=0)
    user_id: uuid.UUID | None = None


@router.get("/supuestos")
def assumption_sets(tenant: TenantId, db: Db, empresa: Company) -> dict[str, Any]:
    """Conjuntos de supuestos guardados de una empresa, del más reciente al más antiguo."""
    return {"conjuntos": tesoreria.list_sets(db, tenant, empresa)}


@router.post("/supuestos", status_code=status.HTTP_201_CREATED)
def add_assumption_set(payload: AssumptionsIn, tenant: TenantId, db: Db) -> dict[str, Any]:
    """Guarda un conjunto de supuestos. No se modifica: editar es guardar otra versión."""
    try:
        created = tesoreria.create_set(
            db,
            tenant,
            payload.empresa,
            payload.nombre,
            payload.supuestos,
            payload.origen,
            payload.user_id,
        )
    except tesoreria.AssumptionError as error:
        raise HTTPException(status_code=error.status, detail=str(error)) from error
    db.commit()
    return created


# ------------------------------------------------------------------------------- consultas fijadas

User = Annotated[uuid.UUID, Query()]


class PinUser(BaseModel):
    model_config = ConfigDict(extra="forbid")
    user_id: uuid.UUID


class PinRename(PinUser):
    titulo: str = Field(min_length=1, max_length=140)
    # Revisión sobre la que se edita: si ya no es la vigente, hay conflicto.
    revision: int = Field(ge=1)


def _pin_http(error: consultas.PinError) -> HTTPException:
    return HTTPException(status_code=error.status, detail=str(error))


@router.get("/pins")
def pins(tenant: TenantId, db: Db, usuario: User) -> dict[str, Any]:
    """Consultas fijadas de un usuario, con su último resultado válido. No ejecuta nada."""
    return {"consultas": consultas.list_pins(db, tenant, usuario), "maximo": consultas.MAX_PINS}


@router.post("/pins", status_code=status.HTTP_201_CREATED)
def add_pin(payload: consultas.PinIn, tenant: TenantId, db: Db) -> dict[str, Any]:
    """Fija una consulta en el panel del usuario y calcula su primer resultado."""
    try:
        saved = consultas.save(db, tenant, payload)
    except (consultas.PinError, RunError) as error:
        raise HTTPException(status_code=error.status, detail=str(error)) from error
    db.commit()
    return saved


@router.get("/pins/{pin_id}")
def read_pin(pin_id: uuid.UUID, tenant: TenantId, db: Db, usuario: User) -> dict[str, Any]:
    try:
        return consultas.get_pin(db, tenant, usuario, pin_id)
    except consultas.PinError as error:
        raise _pin_http(error) from error


@router.post("/pins/{pin_id}/refresh")
def refresh_pin(pin_id: uuid.UUID, payload: PinUser, tenant: TenantId, db: Db) -> dict[str, Any]:
    """Vuelve a ejecutar la definición con los datos de ahora. Si falla, conserva lo anterior."""
    try:
        refreshed = consultas.refresh(db, tenant, payload.user_id, pin_id)
    except consultas.PinError as error:
        raise _pin_http(error) from error
    db.commit()
    return refreshed


@router.put("/pins/{pin_id}")
def rename_pin(pin_id: uuid.UUID, payload: PinRename, tenant: TenantId, db: Db) -> dict[str, Any]:
    try:
        renamed = consultas.rename(
            db, tenant, payload.user_id, pin_id, payload.titulo, payload.revision
        )
    except consultas.PinError as error:
        raise _pin_http(error) from error
    db.commit()
    return renamed


@router.delete("/pins/{pin_id}")
def remove_pin(pin_id: uuid.UUID, tenant: TenantId, db: Db, usuario: User) -> dict[str, Any]:
    """Quita la tarjeta. Sus ejecuciones se conservan: son el rastro de lo que se enseñó."""
    try:
        consultas.remove(db, tenant, usuario, pin_id)
    except consultas.PinError as error:
        raise _pin_http(error) from error
    db.commit()
    return {"id": str(pin_id), "quitada": True}
