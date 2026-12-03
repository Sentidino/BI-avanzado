"""Informes del módulo de CRM. La interfaz decide qué comercial ve cada usuario."""

import uuid
from datetime import date, datetime
from typing import Any
from zoneinfo import ZoneInfo

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, ConfigDict, Field, model_validator

from engine.crm.activity import contracting, conversion, funnel
from engine.crm.alerts import change_state, list_cards
from engine.crm.call import call_context, call_options
from engine.crm.cierre import cierre
from engine.crm.decision import decision
from engine.crm.followup import followups
from engine.crm.forecast import forecast
from engine.crm.ganadas import ganadas
from engine.crm.health import health
from engine.crm.linkedin import screen
from engine.crm.origen import origen
from engine.crm.period_reports import (
    acquisition,
    contracting_report,
    conversion_report,
    referrals_report,
)
from engine.crm.priority import priority
from engine.crm.reliability import reliability
from engine.crm.reports import changes, direction
from engine.crm.response import response
from engine.crm.suscripciones import suscripciones
from engine.crm.velocidad import velocidad
from engine.routers.odoo import Db, TenantId

router = APIRouter(prefix="/crm", tags=["crm"])
MADRID = ZoneInfo("Europe/Madrid")


class ForecastIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    # Solo ese comercial (usuario con cartera asignada). Sin él, toda la empresa por comercial.
    comercial: int | None = Field(default=None, gt=0)


@router.post("/forecast")
def crm_forecast(payload: ForecastIn, tenant: TenantId, db: Db) -> dict[str, Any]:
    today = datetime.now(MADRID).date()
    return forecast(db, tenant, today, payload.comercial)


class PeriodIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    desde: date
    hasta: date
    comercial: int | None = Field(default=None, gt=0)

    @model_validator(mode="after")
    def _order(self) -> "PeriodIn":
        if self.hasta < self.desde or (self.hasta - self.desde).days > 3 * 366:
            raise ValueError(
                "El periodo debe ir de una fecha a otra posterior, en tres años como mucho."
            )
        return self


class SubscriptionsIn(PeriodIn):
    # Empresa seleccionada en la cabecera. Sin ella, todas (suma sin consolidar).
    empresa: int | None = Field(default=None, gt=0)


@router.post("/suscripciones")
def crm_subscriptions(payload: SubscriptionsIn, tenant: TenantId, db: Db) -> dict[str, Any]:
    """Altas y bajas de suscripciones y clientes con instalación. Con `comercial`, solo lo suyo."""
    return suscripciones(
        db, tenant, payload.desde, payload.hasta, payload.comercial, payload.empresa
    )


@router.post("/funnel")
def crm_funnel(payload: PeriodIn, tenant: TenantId, db: Db) -> dict[str, Any]:
    return funnel(db, tenant, payload.desde, payload.hasta, payload.comercial)


@router.post("/conversion")
def crm_conversion(payload: PeriodIn, tenant: TenantId, db: Db) -> dict[str, Any]:
    today = datetime.now(MADRID).date()
    return conversion(db, tenant, payload.desde, payload.hasta, today, payload.comercial)


@router.post("/contracting")
def crm_contracting(payload: PeriodIn, tenant: TenantId, db: Db) -> dict[str, Any]:
    return contracting(db, tenant, payload.desde, payload.hasta, payload.comercial)


@router.post("/alerts")
def crm_alerts(payload: ForecastIn, tenant: TenantId, db: Db) -> dict[str, Any]:
    """«Acción de hoy»: evalúa las reglas y devuelve las tarjetas abiertas."""
    return list_cards(db, tenant, datetime.now(MADRID).date(), payload.comercial)


class AlertStateIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    ids: list[int] = Field(min_length=1, max_length=50)
    estado: str = Field(pattern="^(realizado|pospuesto|descartado|pendiente)$")
    usuario: uuid.UUID
    hasta: date | None = None
    motivo: str | None = Field(default=None, max_length=500)
    # Usuario con cartera asignada: solo puede tocar sus avisos.
    comercial: int | None = Field(default=None, gt=0)


@router.post("/alerts/state")
def crm_alert_state(payload: AlertStateIn, tenant: TenantId, db: Db) -> dict[str, int]:
    try:
        changed = change_state(
            db,
            tenant,
            payload.ids,
            payload.estado,
            payload.usuario,
            datetime.now(MADRID).date(),
            hasta=payload.hasta,
            motivo=payload.motivo,
            comercial=payload.comercial,
        )
    except ValueError as error:
        raise HTTPException(status_code=422, detail=str(error)) from error
    return {"cambiados": changed}


@router.post("/call/options")
def crm_call_options(payload: ForecastIn, tenant: TenantId, db: Db) -> dict[str, Any]:
    """Selector de «Preparar la llamada»: abiertas, con las de «Acción de hoy» marcadas."""
    return call_options(db, tenant, datetime.now(MADRID).date(), payload.comercial)


class CallIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    oportunidad: int = Field(gt=0)
    comercial: int | None = Field(default=None, gt=0)


@router.post("/call")
def crm_call(payload: CallIn, tenant: TenantId, db: Db) -> dict[str, Any]:
    """Ficha de una oportunidad para la llamada. Sin ficha si no existe, está cerrada o no es del
    comercial que la pide: la interfaz no distingue los tres casos."""
    result = call_context(
        db, tenant, payload.oportunidad, datetime.now(MADRID).date(), payload.comercial
    )
    return {"encontrada": result is not None, "llamada": result}


@router.post("/reports/direccion")
def crm_report_direction(tenant: TenantId, db: Db) -> dict[str, Any]:
    """Informe 1: previsión por comercial, equipo y total. La interfaz solo lo pide para la
    administración."""
    return direction(db, tenant, datetime.now(MADRID).date())


class ChangesIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    ventana: str = Field(default="mes", pattern="^(mes|trimestre)$")
    semana_a: date | None = None
    semana_b: date | None = None


@router.post("/reports/cambios")
def crm_report_changes(payload: ChangesIn, tenant: TenantId, db: Db) -> dict[str, Any]:
    """Informe 9: qué ha cambiado en la previsión entre dos instantáneas semanales."""
    if payload.semana_a and payload.semana_b and payload.semana_a >= payload.semana_b:
        raise HTTPException(status_code=422, detail="El primer corte debe ser anterior al segundo.")
    return changes(
        db,
        tenant,
        datetime.now(MADRID).date(),
        payload.ventana,
        payload.semana_a,
        payload.semana_b,
    )


PERIOD_REPORTS = {
    "captacion": acquisition,
    "conversion": conversion_report,
    "contratacion": contracting_report,
    "referidos": referrals_report,
    "atencion": response,
    "cierre": cierre,
    "ganadas": ganadas,
    "origen": origen,
}


@router.post("/reports/periodo/{informe}")
def crm_period_report(informe: str, payload: PeriodIn, tenant: TenantId, db: Db) -> dict[str, Any]:
    """Informes 3 a 6 de un periodo. Con `comercial`, solo su cartera."""
    build = PERIOD_REPORTS.get(informe)
    if build is None:
        raise HTTPException(status_code=404, detail="Informe desconocido.")
    today = datetime.now(MADRID).date()
    return build(db, tenant, today, payload.desde, payload.hasta, payload.comercial)


class ScreenIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    textos: dict[str, str] = Field(max_length=12)

    @model_validator(mode="after")
    def _size(self) -> "ScreenIn":
        if any(len(key) > 40 or len(value) > 8000 for key, value in self.textos.items()):
            raise ValueError("Textos demasiado largos.")
        return self


@router.post("/linkedin/screen")
def crm_linkedin_screen(payload: ScreenIn, tenant: TenantId, db: Db) -> dict[str, Any]:
    """Nombres de clientes, empresas o contactos del CRM que aparecen en los textos."""
    return {"coincidencias": screen(db, tenant, payload.textos)}


@router.post("/reports/salud")
def crm_report_health(payload: ForecastIn, tenant: TenantId, db: Db) -> dict[str, Any]:
    """Informe 14: salud de las propuestas. Con `comercial`, solo su cartera."""
    return health(db, tenant, datetime.now(MADRID).date(), payload.comercial)


@router.post("/reports/decision")
def crm_report_decision(payload: CallIn, tenant: TenantId, db: Db) -> dict[str, Any]:
    """Informe 12: a quién falta incorporar para cerrar una propuesta."""
    return decision(db, tenant, datetime.now(MADRID).date(), payload.oportunidad, payload.comercial)


@router.post("/reports/seguimiento")
def crm_report_followups(payload: ForecastIn, tenant: TenantId, db: Db) -> dict[str, Any]:
    """Informe 11: qué seguimiento corresponde hoy. Con `comercial`, solo su cartera."""
    return followups(db, tenant, datetime.now(MADRID).date(), payload.comercial)


@router.post("/reports/prioridad")
def crm_report_priority(payload: ForecastIn, tenant: TenantId, db: Db) -> dict[str, Any]:
    """Informe 10: a qué leads dedicar tiempo. Con `comercial`, solo su cartera."""
    return priority(db, tenant, datetime.now(MADRID).date(), payload.comercial)


@router.post("/reports/fiabilidad")
def crm_report_reliability(payload: ForecastIn, tenant: TenantId, db: Db) -> dict[str, Any]:
    """Informe 15: previsto en cada corte frente a lo contratado después."""
    return reliability(db, tenant, datetime.now(MADRID).date(), payload.comercial)


@router.post("/reports/velocidad")
def crm_report_speed(payload: ForecastIn, tenant: TenantId, db: Db) -> dict[str, Any]:
    """Velocidad de ventas, últimos 12 meses frente a los 12 anteriores. Con `comercial`, solo
    su cartera."""
    return velocidad(db, tenant, datetime.now(MADRID).date(), payload.comercial)
