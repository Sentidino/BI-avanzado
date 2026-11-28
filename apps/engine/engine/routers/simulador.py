"""Simulador de gestión (SIM-1): ajustes del módulo y planes.

Todas las rutas cuelgan del secreto compartido y del cliente de la sesión (`X-Tenant-Id`). El
usuario que actúa lo manda la interfaz desde la sesión; el motor solo lo usa para saber qué planes
son suyos.
"""

import uuid
from collections.abc import Callable
from datetime import date
from typing import Annotated, Any, Literal

from fastapi import APIRouter, HTTPException, Query
from pydantic import BaseModel, Field, field_validator
from sqlalchemy.orm import Session

from engine.bi_plus.errors import AuditError
from engine.routers.odoo import Db, TenantId
from engine.simulador import contenido, escenarios, planes, presupuesto
from engine.simulador.coherencia import coherencia
from engine.simulador.laboratorio import laboratorio
from engine.simulador.modelo import Money, Palancas, Pct, Plan, Qty, descomponer, simular
from engine.simulador.punto_partida import punto_de_partida
from engine.simulador.tabla import importar, repartir, tabla_de

router = APIRouter(prefix="/simulador", tags=["simulador"])

Sector = Literal["comercio", "distribucion", "fabricacion", "servicios"]
Origin = Literal["odoo", "cero"]


def _raise(error: planes.SimError) -> HTTPException:
    return HTTPException(status_code=error.status, detail=error.message)


def _commit(db: Session, work: Callable[[], dict[str, Any]]) -> dict[str, Any]:
    try:
        result = work()
        db.commit()
        return result
    except planes.SimError as error:
        db.rollback()
        raise _raise(error) from error


# ---------------------------------------------------------------------------------------- ajustes


@router.get("/ajustes")
def get_settings(tenant: TenantId, db: Db) -> dict[str, Any]:
    """Ajustes del módulo. Sin guardar, los valores por defecto del diseño."""
    settings = planes.get_settings(db, tenant)
    return {**settings, "nuevo_plan": planes.default_start(settings, date.today())}


class SettingsBody(BaseModel):
    horizonte: int = Field(ge=1, le=36)
    mes_inicio: int | None = Field(default=None, ge=1, le=12)
    sector: Sector | None = None
    compartir_por_defecto: bool = False
    ayuda_claude: bool = True
    max_escenarios: int = Field(ge=1, le=50)
    user_id: uuid.UUID | None = None


@router.put("/ajustes")
def save_settings(tenant: TenantId, db: Db, body: SettingsBody) -> dict[str, Any]:
    values = body.model_dump(exclude={"user_id"})
    saved = _commit(db, lambda: planes.save_settings(db, tenant, values, body.user_id))
    return {**saved, "nuevo_plan": planes.default_start(saved, date.today())}


# ----------------------------------------------------------------------------------------- planes

User = Annotated[uuid.UUID, Query(description="Usuario de la sesión, que manda la interfaz.")]


class PlanFields(BaseModel):
    nombre: str = Field(min_length=3, max_length=120)
    anio: int = Field(ge=2000, le=2100)
    mes_inicio: int = Field(ge=1, le=12)
    horizonte: int = Field(ge=1, le=36)
    compartido: bool = False

    @field_validator("nombre")
    @classmethod
    def _trim(cls, value: str) -> str:
        value = " ".join(value.split())
        if len(value) < 3:
            raise ValueError("El nombre necesita al menos tres letras.")
        return value


class PlanCreate(PlanFields):
    origen: Origin
    empresa: int | None = Field(default=None, ge=0)
    user_id: uuid.UUID


class PlanUpdate(PlanFields):
    revision: int = Field(ge=0)
    user_id: uuid.UUID


class PlanDelete(BaseModel):
    user_id: uuid.UUID


@router.get("/planes")
def list_plans(tenant: TenantId, db: Db, usuario: User) -> dict[str, Any]:
    try:
        return planes.list_plans(db, tenant, usuario)
    except planes.SimError as error:
        raise _raise(error) from error


@router.post("/planes")
def create_plan(tenant: TenantId, db: Db, body: PlanCreate) -> dict[str, Any]:
    values = body.model_dump(exclude={"user_id"})
    return _commit(db, lambda: planes.create_plan(db, tenant, values, body.user_id))


@router.get("/planes/{plan_id}")
def get_plan(tenant: TenantId, db: Db, plan_id: int, usuario: User) -> dict[str, Any]:
    try:
        return planes.get_plan(db, tenant, plan_id, usuario)
    except planes.SimError as error:
        raise _raise(error) from error


@router.put("/planes/{plan_id}")
def update_plan(tenant: TenantId, db: Db, plan_id: int, body: PlanUpdate) -> dict[str, Any]:
    values = body.model_dump(exclude={"user_id", "revision"})
    return _commit(
        db,
        lambda: planes.update_plan(db, tenant, plan_id, values, body.revision, body.user_id),
    )


@router.post("/planes/{plan_id}/borrar")
def delete_plan(tenant: TenantId, db: Db, plan_id: int, body: PlanDelete) -> dict[str, Any]:
    return _commit(db, lambda: planes.delete_plan(db, tenant, plan_id, body.user_id))


# -------------------------------------------------------------------------------------- simulación


class SimulateBody(BaseModel):
    plan: Plan
    palancas: Palancas = Field(default_factory=Palancas)
    descomponer: bool = False


@router.post("/simular")
def simulate(tenant: TenantId, body: SimulateBody) -> dict[str, Any]:
    """Calcula un plan con unas palancas, sin leer ni guardar nada: es pura aritmética.

    Las mismas entradas dan siempre el mismo resultado y la misma huella. Con `descomponer`,
    añade lo que aporta cada palanca al resultado y a la caja final. Los tamaños están acotados
    en el modelo.
    """
    del tenant  # la ruta es del cliente de la sesión, pero el cálculo no usa datos suyos
    try:
        result = simular(body.plan, body.palancas)
        if body.descomponer:
            result["descomposicion"] = descomponer(body.plan, body.palancas)
    except ValueError as error:
        raise HTTPException(status_code=422, detail=str(error)) from error
    return result


# ------------------------------------------------------------------------------ punto de partida


@router.get("/punto-de-partida")
def starting_point(
    tenant: TenantId,
    db: Db,
    empresa: Annotated[int, Query(ge=1)],
    corte: date | None = None,
    horizonte: Annotated[int | None, Query(ge=1, le=36)] = None,
) -> dict[str, Any]:
    """Plan rellenado con los últimos 12 meses reales de la empresa, con el origen de cada cifra.

    Lee solo del libro publicado de PostgreSQL y no guarda nada: el usuario lo revisa, lo ajusta y
    entonces crea su plan. Lo que Odoo no tiene se dice en `avisos`.
    """
    months = horizonte or int(planes.get_settings(db, tenant)["horizonte"])
    try:
        return punto_de_partida(db, tenant, empresa, corte, months, date.today())
    except AuditError as error:
        raise HTTPException(status_code=error.status, detail=str(error)) from error


# ------------------------------------------------------------------------------------ laboratorio


class LabBody(BaseModel):
    empresa: int | None = Field(default=None, ge=1)
    horizonte: int = Field(default=12, ge=1, le=36)
    corte: date | None = None
    palancas: Palancas = Field(default_factory=Palancas)
    # Con un plan guardado, el laboratorio usa lo que el usuario rellenó en el asistente.
    plan_id: int | None = Field(default=None, ge=1)
    user_id: uuid.UUID | None = None


@router.post("/laboratorio")
def lab(tenant: TenantId, db: Db, body: LabBody) -> dict[str, Any]:
    """Plan real de la empresa (o el guardado), escenario con palancas, cascada y sensibilidad.

    Es un cálculo (POST por llevar las palancas), no cambia nada: no guarda ni escribe en Odoo.
    """
    company, horizon, saved = body.empresa, body.horizonte, None
    try:
        if body.plan_id is not None:
            if body.user_id is None:
                raise HTTPException(status_code=422, detail="Falta el usuario del plan guardado.")
            saved, company, horizon = contenido.saved_plan(db, tenant, body.plan_id, body.user_id)
        elif company is None:
            raise HTTPException(status_code=422, detail="Indica la empresa o el plan guardado.")
        return laboratorio(
            db, tenant, company, horizon, body.palancas, body.corte, date.today(), saved
        )
    except planes.SimError as error:
        raise _raise(error) from error
    except AuditError as error:
        raise HTTPException(status_code=error.status, detail=str(error)) from error
    except ValueError as error:
        raise HTTPException(status_code=422, detail=str(error)) from error


# --------------------------------------------------------------------- contenido del plan (SIM-4a)


@router.get("/planes/{plan_id}/contenido")
def get_content(tenant: TenantId, db: Db, plan_id: int, usuario: User) -> dict[str, Any]:
    """Lo que el asistente ha rellenado en el plan, con el origen de cada valor y los avisos."""
    try:
        return contenido.get_content(db, tenant, plan_id, usuario)
    except planes.SimError as error:
        raise _raise(error) from error


class ContentBody(BaseModel):
    user_id: uuid.UUID
    revision: int = Field(ge=0)
    # El motor valida el plan entero con su modelo y responde con el mensaje de lo que falla.
    plan: dict[str, Any]
    origenes: dict[str, str] = Field(default_factory=dict)
    pasos: list[int] = Field(default_factory=list, max_length=7)


@router.put("/planes/{plan_id}/contenido")
def save_content(tenant: TenantId, db: Db, plan_id: int, body: ContentBody) -> dict[str, Any]:
    return _commit(
        db,
        lambda: contenido.save_content(
            db, tenant, plan_id, body.user_id, body.plan, body.origenes, body.pasos, body.revision
        ),
    )


class FromOdooBody(BaseModel):
    user_id: uuid.UUID
    revision: int = Field(ge=0)
    reemplazar: bool = False


@router.post("/planes/{plan_id}/contenido/desde-odoo")
def content_from_odoo(tenant: TenantId, db: Db, plan_id: int, body: FromOdooBody) -> dict[str, Any]:
    """Rellena el contenido con los últimos 12 meses reales de la empresa del plan."""
    return _commit(
        db,
        lambda: contenido.content_from_odoo(
            db, tenant, plan_id, body.user_id, body.revision, body.reemplazar, date.today()
        ),
    )


class CoherenceBody(BaseModel):
    plan: Plan
    referencia: Plan | None = None


@router.post("/coherencia")
def check_coherence(tenant: TenantId, body: CoherenceBody) -> dict[str, Any]:
    """Avisos del plan que se está rellenando; no guarda nada (los pide el asistente al teclear)."""
    del tenant  # la ruta es del cliente de la sesión, pero el cálculo no usa datos suyos
    return coherencia(body.plan, body.referencia)


@router.get("/planes/{plan_id}/referencia")
def get_reference(tenant: TenantId, db: Db, plan_id: int, usuario: User) -> dict[str, Any]:
    """Lo real de los últimos 12 meses con el periodo del plan, para «volver al dato real»."""
    try:
        return contenido.reference(db, tenant, plan_id, usuario, date.today())
    except planes.SimError as error:
        raise _raise(error) from error


# ------------------------------------------------------------------------- tabla mes a mes (SIM-5a)

Cell = Annotated[str, Field(max_length=40)]


class TableViewBody(BaseModel):
    plan: Plan


@router.post("/tabla/vista")
def table_view(tenant: TenantId, body: TableViewBody) -> dict[str, Any]:
    """Las ventas y los gastos fijos del plan, mes a mes, tal como se simulan. No guarda nada."""
    del tenant  # la ruta es del cliente de la sesión, pero el cálculo no usa datos suyos
    return tabla_de(body.plan)


class TableImportBody(BaseModel):
    plan: Plan
    # Solo el texto de las celdas: el archivo lo lee la interfaz y el análisis es de aquí.
    filas: list[Annotated[list[Cell | None], Field(max_length=40)]] = Field(max_length=100)


@router.post("/tabla/importar")
def table_import(tenant: TenantId, body: TableImportBody) -> dict[str, Any]:
    """Valida una tabla subida o pegada, con un mensaje por celda mala; no guarda nada.

    Sin errores devuelve el plan con la tabla aplicada, que la interfaz guarda como cualquier otro
    cambio (con la validación y la revisión de siempre)."""
    del tenant
    return importar(body.plan, body.filas)


class SpreadBody(BaseModel):
    total: Money
    meses: int = Field(ge=1, le=36)
    pesos: list[Qty] | None = Field(default=None, max_length=36)


@router.post("/tabla/repartir")
def table_spread(tenant: TenantId, body: SpreadBody) -> dict[str, Any]:
    """Reparte un total entre meses en céntimos exactos, a partes iguales o con unos pesos."""
    del tenant
    try:
        return {"valores": repartir(body.total, body.meses, body.pesos)}
    except ValueError as error:
        raise HTTPException(status_code=422, detail=str(error)) from error


# --------------------------------------------------------------- escenarios guardados (SIM-6b-a)


@router.get("/planes/{plan_id}/escenarios")
def list_scenarios(tenant: TenantId, db: Db, plan_id: int, usuario: User) -> dict[str, Any]:
    """Los escenarios guardados de un plan, cada uno con si sigue vigente frente al plan actual."""
    try:
        return escenarios.list_scenarios(db, tenant, plan_id, usuario)
    except planes.SimError as error:
        raise _raise(error) from error


class ScenarioBody(BaseModel):
    user_id: uuid.UUID
    nombre: str = Field(max_length=200)
    # El motor valida las palancas enteras con su modelo y responde con el mensaje de lo que falla.
    palancas: dict[str, Any] = Field(default_factory=dict)


@router.post("/planes/{plan_id}/escenarios")
def create_scenario(tenant: TenantId, db: Db, plan_id: int, body: ScenarioBody) -> dict[str, Any]:
    return _commit(
        db,
        lambda: escenarios.create_scenario(
            db, tenant, plan_id, body.user_id, body.nombre, body.palancas
        ),
    )


class QuickBody(BaseModel):
    user_id: uuid.UUID
    margen_pct: Pct


@router.post("/planes/{plan_id}/escenarios/rapidos")
def quick_scenarios(tenant: TenantId, db: Db, plan_id: int, body: QuickBody) -> dict[str, Any]:
    """Prudente, base y optimista a partir de un margen de volumen."""
    return _commit(
        db,
        lambda: escenarios.quick_scenarios(db, tenant, plan_id, body.user_id, body.margen_pct),
    )


@router.get("/escenarios/{escenario_id}")
def get_scenario(tenant: TenantId, db: Db, escenario_id: int, usuario: User) -> dict[str, Any]:
    try:
        return escenarios.get_scenario(db, tenant, escenario_id, usuario)
    except planes.SimError as error:
        raise _raise(error) from error


@router.post("/escenarios/{escenario_id}/borrar")
def delete_scenario(
    tenant: TenantId, db: Db, escenario_id: int, body: PlanDelete
) -> dict[str, Any]:
    return _commit(db, lambda: escenarios.delete_scenario(db, tenant, escenario_id, body.user_id))


@router.get("/comparar")
def compare_scenarios(
    tenant: TenantId,
    db: Db,
    usuario: User,
    ref: Annotated[list[int], Query(min_length=2, max_length=3)],
) -> dict[str, Any]:
    """De 2 a 3 escenarios del mismo plan, recalculados con el plan actual, frente al primero."""
    try:
        return escenarios.compare(db, tenant, ref, usuario)
    except planes.SimError as error:
        raise _raise(error) from error


# ------------------------------------------------------------- presupuesto y desviaciones (SIM-8a)


@router.post("/planes/{plan_id}/aprobar")
def approve_plan(tenant: TenantId, db: Db, plan_id: int, body: PlanDelete) -> dict[str, Any]:
    """Congela el plan como presupuesto (solo su dueño)."""
    return _commit(db, lambda: presupuesto.approve(db, tenant, plan_id, body.user_id))


@router.get("/planes/{plan_id}/presupuesto")
def get_budget(tenant: TenantId, db: Db, plan_id: int, usuario: User) -> dict[str, Any]:
    """El presupuesto congelado de un plan, o `aprobado: false` si aún no lo es."""
    try:
        return presupuesto.get_budget(db, tenant, plan_id, usuario)
    except planes.SimError as error:
        raise _raise(error) from error


@router.get("/planes/{plan_id}/desviaciones")
def get_variances(
    tenant: TenantId,
    db: Db,
    plan_id: int,
    usuario: User,
    corte: Annotated[date | None, Query(description="Último día de un mes, no futuro.")] = None,
) -> dict[str, Any]:
    """Cada mes cerrado frente al presupuesto por bloque, con frases y previsión actualizada."""
    try:
        return presupuesto.desviaciones(db, tenant, plan_id, usuario, corte, date.today())
    except planes.SimError as error:
        raise _raise(error) from error
