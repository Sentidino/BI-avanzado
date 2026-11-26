"""Sentidiño BI+: auditoría contable (controles, ejecuciones y hallazgos)."""

import uuid
from datetime import date
from decimal import Decimal
from typing import Annotated, Any, Literal

from fastapi import APIRouter, HTTPException, Query
from pydantic import BaseModel, Field, model_validator
from sqlalchemy import text
from sqlalchemy.orm import Session

from engine.bi_plus import (
    aplicabilidad,
    audit,
    declaraciones,
    deuda,
    escenarios,
    fiscal,
    parametros,
    plan,
    resumen_fiscal,
    sociedades,
)
from engine.bi_plus.controls import controls_view, data_cut
from engine.bi_plus.diagnostico import diagnostico
from engine.bi_plus.puente_margen import puente_margen
from engine.bi_plus.recomendaciones import recomendaciones, to_action
from engine.bi_plus.situacion import situacion
from engine.routers.odoo import Db, TenantId

router = APIRouter(prefix="/bi-plus", tags=["bi-plus"])

FindingState = Literal[
    "abierto",
    "en_revision",
    "confirmado",
    "descartado",
    "accion_pendiente",
    "pendiente_verificacion",
    "cerrado",
]
Severity = Literal["critica", "alta", "media", "leve"]


def _raise(error: audit.AuditError) -> HTTPException:
    return HTTPException(status_code=error.status, detail=str(error))


@router.get("/controles")
def controls(tenant: TenantId, db: Db) -> dict[str, Any]:
    """Catálogo de controles con qué datos necesita cada uno, y el corte de datos del cliente."""
    return {**controls_view(), "corte": data_cut(db, tenant)}


class RunBody(BaseModel):
    user_id: str | None = None


@router.post("/ejecuciones")
def run(tenant: TenantId, db: Db, body: RunBody) -> dict[str, Any]:
    """Ejecuta los controles implementados sobre la última sincronización. Repetirla el mismo día
    sin datos nuevos devuelve la misma ejecución."""
    today = date.today()
    try:
        user = uuid.UUID(body.user_id) if body.user_id else None
        result = audit.run_audit(db, tenant, today, user)
        db.commit()
        return result
    except audit.AuditError as error:
        db.rollback()
        raise _raise(error) from error
    except Exception as error:
        db.rollback()
        audit.record_failure(db, tenant, today, error)
        db.commit()
        raise HTTPException(
            status_code=500, detail="La ejecución de los controles ha fallado."
        ) from error


@router.get("/ejecuciones/ultima")
def latest(tenant: TenantId, db: Db) -> dict[str, Any]:
    return {
        "ejecucion": audit.latest_run(db, tenant),
        "corte": data_cut(db, tenant),
        "hallazgos": audit.findings_summary(db, tenant, date.today()),
    }


@router.get("/hallazgos")
def findings(
    tenant: TenantId,
    db: Db,
    estado: Annotated[list[FindingState] | None, Query()] = None,
    severidad: Annotated[list[Severity] | None, Query()] = None,
    regla: Annotated[list[str] | None, Query()] = None,
    orden: Literal["severidad", "importe", "actualizado"] = "severidad",
    pagina: Annotated[int, Query(ge=1)] = 1,
    por_pagina: Annotated[int, Query(ge=1, le=100)] = 25,
) -> dict[str, Any]:
    return audit.list_findings(
        db,
        tenant,
        states=list(estado or []),
        severities=list(severidad or []),
        rules=list(regla or []),
        order=orden,
        page=pagina,
        per_page=por_pagina,
    )


@router.get("/hallazgos/{finding_id}")
def finding(tenant: TenantId, db: Db, finding_id: int) -> dict[str, Any]:
    try:
        return audit.get_finding(db, tenant, finding_id)
    except audit.AuditError as error:
        raise _raise(error) from error


class StateBody(BaseModel):
    estado: FindingState
    revision: int = Field(ge=0)
    motivo: str | None = Field(default=None, max_length=2000)
    user_id: str | None = None


@router.post("/hallazgos/{finding_id}/estado")
def change_state(tenant: TenantId, db: Db, finding_id: int, body: StateBody) -> dict[str, Any]:
    try:
        actor = uuid.UUID(body.user_id) if body.user_id else None
        result = audit.change_state(
            db, tenant, finding_id, body.estado, body.motivo, body.revision, actor
        )
        db.commit()
        return result
    except audit.AuditError as error:
        db.rollback()
        raise _raise(error) from error


Framework = Literal["pgc", "pgc_pymes", "niif"]


def _settings(db: Session, tenant: uuid.UUID) -> dict[str, Any]:
    row = db.execute(
        text("SELECT materialidad, marco, actualizado FROM audit_settings WHERE tenant_id = :t"),
        {"t": tenant},
    ).one_or_none()
    if row is None:
        return {"materialidad": "0.00", "marco": "pgc", "actualizado": None}
    return {
        "materialidad": format(row[0], "f"),
        "marco": row[1],
        "actualizado": row[2].isoformat(),
    }


@router.get("/ajustes")
def get_settings(tenant: TenantId, db: Db) -> dict[str, Any]:
    """Materialidad y marco contable del cliente. Sin guardar, 0 y Plan General Contable."""
    return _settings(db, tenant)


class SettingsBody(BaseModel):
    # El importe viaja como cadena decimal: nunca como número de coma flotante.
    materialidad: str = Field(pattern=r"^\d{1,15}(\.\d{1,2})?$")
    marco: Framework
    user_id: str | None = None


@router.put("/ajustes")
def save_settings(tenant: TenantId, db: Db, body: SettingsBody) -> dict[str, Any]:
    actor = uuid.UUID(body.user_id) if body.user_id else None
    db.execute(
        text(
            "INSERT INTO audit_settings (tenant_id, materialidad, marco, actualizado_por) "
            "VALUES (:t, :m, :f, :u) ON CONFLICT (tenant_id) DO UPDATE SET "
            " materialidad = EXCLUDED.materialidad, marco = EXCLUDED.marco, "
            " actualizado = now(), actualizado_por = EXCLUDED.actualizado_por"
        ),
        {"t": tenant, "m": Decimal(body.materialidad), "f": body.marco, "u": actor},
    )
    db.commit()
    return _settings(db, tenant)


class AssignBody(BaseModel):
    revision: int = Field(ge=0)
    responsable_id: str | None = None
    vence: date | None = None
    user_id: str | None = None


@router.post("/hallazgos/{finding_id}/asignacion")
def assign_finding(tenant: TenantId, db: Db, finding_id: int, body: AssignBody) -> dict[str, Any]:
    try:
        owner = uuid.UUID(body.responsable_id) if body.responsable_id else None
        actor = uuid.UUID(body.user_id) if body.user_id else None
        result = audit.assign(db, tenant, finding_id, owner, body.vence, body.revision, actor)
        db.commit()
        return result
    except audit.AuditError as error:
        db.rollback()
        raise _raise(error) from error


@router.get("/diagnostico")
def diagnostic(
    tenant: TenantId,
    db: Db,
    empresa: Annotated[int | None, Query(ge=0)] = None,
    dias_cobro: Annotated[int, Query(ge=0, le=365)] = 10,
    dias_inventario: Annotated[int, Query(ge=0, le=365)] = 10,
    dias_pago: Annotated[int, Query(ge=0, le=365)] = 10,
) -> dict[str, Any]:
    """Puente de ventas, circulante y punto de equilibrio de los últimos 12 meses por empresa."""
    days = {"cobro": dias_cobro, "inventario": dias_inventario, "pago": dias_pago}
    return {
        **diagnostico(db, tenant, date.today(), empresa, days),
        "corte": data_cut(db, tenant),
    }


@router.get("/diagnostico/margen")
def margin_bridge_view(
    tenant: TenantId, db: Db, empresa: Annotated[int | None, Query(ge=0)] = None
) -> dict[str, Any]:
    """Puente de margen por coste unitario y árbol de causas de los últimos 12 meses."""
    return {**puente_margen(db, tenant, date.today(), empresa), "corte": data_cut(db, tenant)}


MONEY = r"^\d{1,15}(\.\d{1,2})?$"
Level3 = Literal["alta", "media", "baja"]
Effort = Literal["bajo", "medio", "alto"]
ActionState = Literal["propuesta", "aprobada", "en_curso", "completada", "verificada", "descartada"]


class ActionBody(BaseModel):
    titulo: str = Field(min_length=3, max_length=200)
    problema: str = Field(min_length=3, max_length=4000)
    acciones: str = Field(min_length=3, max_length=4000)
    hipotesis_causal: str | None = Field(default=None, max_length=4000)
    prioridad: Level3 = "media"
    esfuerzo: Effort = "medio"
    confianza: Level3 = "media"
    # Los importes viajan como cadena decimal: nunca como número de coma flotante.
    beneficio_bruto_anual: str = Field(default="0", pattern=MONEY)
    coste_inicial: str = Field(default="0", pattern=MONEY)
    coste_recurrente_anual: str = Field(default="0", pattern=MONEY)
    mes_inicio_efecto: int = Field(default=1, ge=1, le=12)
    grupo_solape: str | None = Field(default=None, max_length=60)
    metrica_validacion: str | None = Field(default=None, max_length=2000)
    limitaciones: str | None = Field(default=None, max_length=2000)
    vence: date | None = None
    responsable_id: str | None = None
    hallazgo_id: int | None = Field(default=None, ge=1)


def _action_values(body: ActionBody) -> dict[str, Any]:
    values = body.model_dump()
    for key in ("beneficio_bruto_anual", "coste_inicial", "coste_recurrente_anual"):
        values[key] = Decimal(values[key])
    group = (values["grupo_solape"] or "").strip().lower()
    values["grupo_solape"] = group or None
    values["responsable_id"] = uuid.UUID(body.responsable_id) if body.responsable_id else None
    return values


@router.get("/plan")
def list_plan(
    tenant: TenantId, db: Db, estado: Annotated[list[ActionState] | None, Query()] = None
) -> dict[str, Any]:
    return plan.list_plan(db, tenant, list(estado or []))


@router.get("/plan/{action_id}")
def get_action(tenant: TenantId, db: Db, action_id: int) -> dict[str, Any]:
    try:
        return plan.get_action(db, tenant, action_id)
    except audit.AuditError as error:
        raise _raise(error) from error


@router.post("/plan")
def create_action(tenant: TenantId, db: Db, body: ActionBody) -> dict[str, Any]:
    try:
        result = plan.create_action(db, tenant, _action_values(body))
        db.commit()
        return result
    except audit.AuditError as error:
        db.rollback()
        raise _raise(error) from error


class ActionUpdate(ActionBody):
    revision: int = Field(ge=0)


@router.put("/plan/{action_id}")
def update_action(tenant: TenantId, db: Db, action_id: int, body: ActionUpdate) -> dict[str, Any]:
    try:
        result = plan.update_action(db, tenant, action_id, _action_values(body), body.revision)
        db.commit()
        return result
    except audit.AuditError as error:
        db.rollback()
        raise _raise(error) from error


class ActionStateBody(BaseModel):
    estado: ActionState
    revision: int = Field(ge=0)
    resultado_verificado: str | None = Field(default=None, pattern=MONEY)
    fecha_verificacion: date | None = None


@router.post("/plan/{action_id}/estado")
def change_action_state(
    tenant: TenantId, db: Db, action_id: int, body: ActionStateBody
) -> dict[str, Any]:
    try:
        result = plan.change_state(
            db,
            tenant,
            action_id,
            body.estado,
            body.revision,
            Decimal(body.resultado_verificado) if body.resultado_verificado else None,
            body.fecha_verificacion,
        )
        db.commit()
        return result
    except audit.AuditError as error:
        db.rollback()
        raise _raise(error) from error


Territory = Literal[
    "peninsula_baleares", "canarias", "ceuta_melilla", "alava", "bizkaia", "gipuzkoa", "navarra"
]
Tax = Literal["iva", "is", "retenciones", "irpf", "otros"]


@router.get("/fiscal/perfiles")
def get_tax_profiles(tenant: TenantId, db: Db) -> dict[str, Any]:
    """Perfil fiscal vigente e historial de cada empresa."""
    return fiscal.list_profiles(db, tenant, date.today())


class TaxProfileBody(BaseModel):
    empresa: int = Field(ge=0)
    vigente_desde: date
    territorio: Territory | None = None
    criterio_caja: bool | None = None
    sii: bool | None = None
    prorrata: bool | None = None
    user_id: str | None = None


@router.put("/fiscal/perfiles")
def save_tax_profile(tenant: TenantId, db: Db, body: TaxProfileBody) -> dict[str, Any]:
    actor = uuid.UUID(body.user_id) if body.user_id else None
    try:
        fiscal.save_profile(
            db,
            tenant,
            body.empresa,
            body.vigente_desde,
            body.territorio,
            body.criterio_caja,
            body.sii,
            body.prorrata,
            actor,
        )
        db.commit()
        return fiscal.list_profiles(db, tenant, date.today())
    except audit.AuditError as error:
        db.rollback()
        raise _raise(error) from error


@router.get("/fiscal")
def tax_matrix(
    tenant: TenantId, db: Db, empresa: Annotated[int | None, Query(ge=0)] = None
) -> dict[str, Any]:
    """Obligaciones fiscales de una empresa, su estado y las reglas normativas registradas."""
    try:
        return {
            **fiscal.matrix(db, tenant, date.today(), empresa),
            "reglas": fiscal.list_rules(db, tenant),
            "reglas_comunes": parametros.common_rules_view(date.today()),
        }
    except audit.AuditError as error:
        raise _raise(error) from error


class RuleBody(BaseModel):
    regla: str = Field(pattern=r"^[a-z0-9][a-z0-9_.-]{1,39}$")
    jurisdiccion: Territory
    impuesto: Tax
    base_legal: str | None = Field(default=None, max_length=2000)
    url_oficial: str | None = Field(default=None, max_length=1000)
    articulo: str | None = Field(default=None, max_length=1000)
    fecha_publicacion: date | None = None
    vigente_desde: date | None = None
    vigente_hasta: date | None = None
    condiciones_entidad: str | None = Field(default=None, max_length=4000)
    excepciones: str | None = Field(default=None, max_length=4000)
    transitorias: str | None = Field(default=None, max_length=4000)
    evidencia_requerida: str | None = Field(default=None, max_length=4000)


@router.post("/fiscal/reglas")
def create_tax_rule(tenant: TenantId, db: Db, body: RuleBody) -> dict[str, Any]:
    values = {
        "rule_id": body.regla,
        "jurisdiction": body.jurisdiccion,
        "tax": body.impuesto,
        "legal_basis": body.base_legal,
        "official_url": body.url_oficial,
        "article": body.articulo,
        "publication_date": body.fecha_publicacion,
        "effective_from": body.vigente_desde,
        "effective_to": body.vigente_hasta,
        "entity_conditions": body.condiciones_entidad,
        "exceptions": body.excepciones,
        "transition_rules": body.transitorias,
        "evidence_requirements": body.evidencia_requerida,
    }
    try:
        result = fiscal.create_rule(db, tenant, values)
        db.commit()
        return result
    except audit.AuditError as error:
        db.rollback()
        raise _raise(error) from error
    except Exception as error:
        db.rollback()
        if "ck_tax_rules" in str(error):
            raise HTTPException(
                status_code=422, detail="Los datos de la regla no son coherentes."
            ) from error
        raise


class VerifyBody(BaseModel):
    revisor: str = Field(min_length=2, max_length=200)
    user_id: str


@router.post("/fiscal/reglas/{rule_pk}/verificar")
def verify_tax_rule(tenant: TenantId, db: Db, rule_pk: int, body: VerifyBody) -> dict[str, Any]:
    try:
        result = fiscal.verify_rule(db, tenant, rule_pk, body.revisor, uuid.UUID(body.user_id))
        db.commit()
        return result
    except audit.AuditError as error:
        db.rollback()
        raise _raise(error) from error


@router.post("/fiscal/reglas/{rule_pk}/retirar")
def retire_tax_rule(tenant: TenantId, db: Db, rule_pk: int) -> dict[str, Any]:
    try:
        result = fiscal.retire_rule(db, tenant, rule_pk)
        db.commit()
        return result
    except audit.AuditError as error:
        db.rollback()
        raise _raise(error) from error


@router.get("/situacion")
def company_status(
    tenant: TenantId, db: Db, empresa: Annotated[int | None, Query(ge=0)] = None
) -> dict[str, Any]:
    """Tablero de situación de una empresa: indicadores, fiabilidad, hallazgos y fiscalidad."""
    try:
        return situacion(db, tenant, date.today(), empresa)
    except audit.AuditError as error:
        raise _raise(error) from error


@router.get("/recomendaciones")
def recommendations(
    tenant: TenantId, db: Db, empresa: Annotated[int | None, Query(ge=0)] = None
) -> dict[str, Any]:
    """Recomendaciones del catálogo que aplican hoy a una empresa, con su evidencia."""
    try:
        return recomendaciones(db, tenant, date.today(), empresa)
    except audit.AuditError as error:
        raise _raise(error) from error


class RecommendationActionBody(BaseModel):
    empresa: int = Field(ge=0)


@router.post("/recomendaciones/{recommendation_id}/accion")
def recommendation_to_action(
    tenant: TenantId, db: Db, recommendation_id: str, body: RecommendationActionBody
) -> dict[str, Any]:
    """Crea en el plan de mejora la acción de una recomendación vigente (una sola vez)."""
    try:
        result = to_action(db, tenant, date.today(), body.empresa, recommendation_id)
        db.commit()
        return result
    except audit.AuditError as error:
        db.rollback()
        raise _raise(error) from error


@router.get("/fiscal/parametros")
def tax_parameters(
    tenant: TenantId, db: Db, empresa: Annotated[int | None, Query(ge=0)] = None
) -> dict[str, Any]:
    """Parámetros fiscales de una empresa: catálogo común y ajuste manual del cliente."""
    try:
        return parametros.listing(db, tenant, date.today(), empresa)
    except audit.AuditError as error:
        raise _raise(error) from error


class ParameterOverrideBody(BaseModel):
    parametro: str = Field(pattern=parametros.ID_PATTERN, max_length=80)
    empresa: int | None = Field(default=None, ge=0)
    # Decimal exacto como cadena: nunca coma flotante.
    valor: str = Field(pattern=r"^-?\d{1,15}(\.\d{1,6})?$")
    vigente_desde: date
    vigente_hasta: date | None = None
    motivo: str = Field(min_length=10, max_length=2000)
    nombre: str | None = Field(default=None, min_length=3, max_length=200)
    unidad: Literal["porcentaje", "moneda", "dias", "unidades"] | None = None
    user_id: str | None = None


@router.post("/fiscal/parametros/ajustes")
def create_parameter_override(
    tenant: TenantId, db: Db, body: ParameterOverrideBody
) -> dict[str, Any]:
    try:
        result = parametros.save_override(
            db,
            tenant,
            parameter=body.parametro,
            company=body.empresa,
            value=Decimal(body.valor),
            since=body.vigente_desde,
            until=body.vigente_hasta,
            reason=body.motivo.strip(),
            actor=uuid.UUID(body.user_id) if body.user_id else None,
            name=body.nombre,
            unit=body.unidad,
        )
        db.commit()
        return result
    except audit.AuditError as error:
        db.rollback()
        raise _raise(error) from error


class CancelOverrideBody(BaseModel):
    user_id: str | None = None


@router.post("/fiscal/parametros/ajustes/{override_id}/anular")
def cancel_parameter_override(
    tenant: TenantId, db: Db, override_id: int, body: CancelOverrideBody
) -> dict[str, bool]:
    try:
        parametros.cancel_override(
            db, tenant, override_id, uuid.UUID(body.user_id) if body.user_id else None
        )
        db.commit()
        return {"ok": True}
    except audit.AuditError as error:
        db.rollback()
        raise _raise(error) from error


@router.get("/fiscal/declaraciones")
def tax_declarations(
    tenant: TenantId,
    db: Db,
    empresa: Annotated[int | None, Query(ge=0)] = None,
    ejercicio: Annotated[int | None, Query(ge=2000, le=2100)] = None,
) -> dict[str, Any]:
    """Declaraciones de una empresa y un ejercicio, con la versión eficaz de cada periodo."""
    try:
        return declaraciones.listing(db, tenant, date.today(), empresa, ejercicio)
    except audit.AuditError as error:
        raise _raise(error) from error


class BoxBody(BaseModel):
    casilla: str = Field(pattern=r"^[0-9A-Za-z.\-]{1,12}$")
    # Decimal exacto como cadena, con a lo sumo dos decimales: nunca coma flotante.
    importe: str = Field(pattern=r"^-?\d{1,15}(\.\d{1,2})?$")


class DeclarationBody(BaseModel):
    empresa: int = Field(ge=0)
    modelo: Literal["111", "115", "190", "200", "202", "303", "347", "349", "390"]
    ejercicio: int = Field(ge=2000, le=2100)
    periodo: str = Field(pattern=declaraciones.PERIOD_PATTERN)
    tipo: Literal["original", "sustitutiva", "complementaria"]
    alcance: Literal["completa", "incremental"] = "completa"
    fecha_presentacion: date
    justificante: str | None = Field(default=None, max_length=40)
    version_formulario: str | None = Field(default=None, max_length=40)
    notas: str | None = Field(default=None, max_length=2000)
    casillas: list[BoxBody] = Field(min_length=1, max_length=300)
    user_id: str | None = None

    @model_validator(mode="after")
    def _distinct_boxes(self) -> "DeclarationBody":
        names = [box.casilla for box in self.casillas]
        if len(names) != len(set(names)):
            raise ValueError("Hay casillas repetidas.")
        return self


@router.post("/fiscal/declaraciones")
def create_tax_declaration(tenant: TenantId, db: Db, body: DeclarationBody) -> dict[str, Any]:
    try:
        result = declaraciones.create(
            db,
            tenant,
            company=body.empresa,
            model=body.modelo,
            year=body.ejercicio,
            period=body.periodo,
            kind=body.tipo,
            scope=body.alcance,
            presented=body.fecha_presentacion,
            receipt=(body.justificante or "").strip() or None,
            form_version=(body.version_formulario or "").strip() or None,
            notes=(body.notas or "").strip() or None,
            boxes={box.casilla: Decimal(box.importe) for box in body.casillas},
            today=date.today(),
            actor=uuid.UUID(body.user_id) if body.user_id else None,
        )
        db.commit()
        return result
    except audit.AuditError as error:
        db.rollback()
        raise _raise(error) from error


class CancelDeclarationBody(BaseModel):
    motivo: str = Field(min_length=10, max_length=2000)
    user_id: str | None = None


@router.post("/fiscal/declaraciones/{declaration_id}/anular")
def cancel_tax_declaration(
    tenant: TenantId, db: Db, declaration_id: int, body: CancelDeclarationBody
) -> dict[str, bool]:
    try:
        declaraciones.cancel(
            db,
            tenant,
            declaration_id,
            body.motivo,
            uuid.UUID(body.user_id) if body.user_id else None,
        )
        db.commit()
        return {"ok": True}
    except audit.AuditError as error:
        db.rollback()
        raise _raise(error) from error


@router.get("/fiscal/casillas")
def tax_box_maps(tenant: TenantId, db: Db) -> dict[str, Any]:
    """Qué casillas de cada modelo suman cada concepto que se concilia."""
    return declaraciones.box_maps(db, tenant)


class BoxMapBody(BaseModel):
    modelo: Literal["303", "111", "115", "200"]
    concepto: Literal[
        "cuota_devengada", "retenciones", "resultado_contable", "base_imponible", "a_ingresar"
    ]
    casillas: list[str] = Field(min_length=1, max_length=40)
    # Prefijos de las cuentas del libro (retenciones). En el 303 no se indican.
    cuentas: list[str] | None = Field(default=None, max_length=20)
    vigente_desde: date
    user_id: str | None = None


@router.put("/fiscal/casillas")
def save_tax_box_map(tenant: TenantId, db: Db, body: BoxMapBody) -> dict[str, Any]:
    try:
        result = declaraciones.save_box_map(
            db,
            tenant,
            body.modelo,
            body.concepto,
            body.casillas,
            body.vigente_desde,
            uuid.UUID(body.user_id) if body.user_id else None,
            body.cuentas,
        )
        db.commit()
        return result
    except audit.AuditError as error:
        db.rollback()
        raise _raise(error) from error


@router.get("/fiscal/sociedades")
def corporate_bridge(
    tenant: TenantId,
    db: Db,
    empresa: Annotated[int | None, Query(ge=0)] = None,
    ejercicio: Annotated[int | None, Query(ge=2000, le=2100)] = None,
) -> dict[str, Any]:
    """Puente del resultado contable al importe a ingresar del impuesto sobre sociedades."""
    try:
        result = sociedades.bridge(db, tenant, date.today(), empresa, ejercicio)
        chosen = result["empresa"]
        result["historial"] = (
            sociedades.adjustments(db, tenant, chosen["id"], result["ejercicio"]) if chosen else []
        )
        return result
    except audit.AuditError as error:
        raise _raise(error) from error


class AdjustmentBody(BaseModel):
    empresa: int = Field(ge=0)
    ejercicio: int = Field(ge=2000, le=2100)
    tipo: Literal["ajuste_base", "pago_a_cuenta"]
    concepto: str = Field(min_length=3, max_length=200)
    # Decimal exacto como cadena con a lo sumo dos decimales: nunca coma flotante.
    importe: str = Field(pattern=r"^-?\d{1,15}(\.\d{1,2})?$")
    soporte: str = Field(min_length=10, max_length=4000)
    user_id: str | None = None


@router.post("/fiscal/sociedades/ajustes")
def create_corporate_adjustment(tenant: TenantId, db: Db, body: AdjustmentBody) -> dict[str, Any]:
    try:
        result = sociedades.create_adjustment(
            db,
            tenant,
            company=body.empresa,
            year=body.ejercicio,
            kind=body.tipo,
            concept=body.concepto,
            amount=Decimal(body.importe),
            support=body.soporte,
            actor=uuid.UUID(body.user_id) if body.user_id else None,
        )
        db.commit()
        return result
    except audit.AuditError as error:
        db.rollback()
        raise _raise(error) from error


class CancelAdjustmentBody(BaseModel):
    motivo: str = Field(min_length=10, max_length=2000)
    user_id: str | None = None


@router.post("/fiscal/sociedades/ajustes/{adjustment_id}/anular")
def cancel_corporate_adjustment(
    tenant: TenantId, db: Db, adjustment_id: int, body: CancelAdjustmentBody
) -> dict[str, bool]:
    try:
        sociedades.cancel_adjustment(
            db,
            tenant,
            adjustment_id,
            body.motivo,
            uuid.UUID(body.user_id) if body.user_id else None,
        )
        db.commit()
        return {"ok": True}
    except audit.AuditError as error:
        db.rollback()
        raise _raise(error) from error


@router.get("/fiscal/deuda")
def tax_debt(
    tenant: TenantId,
    db: Db,
    empresa: Annotated[int | None, Query(ge=0)] = None,
    ejercicio: Annotated[int | None, Query(ge=2000, le=2100)] = None,
) -> dict[str, Any]:
    """Deuda de cada declaración: declarado, pagado, compensado, pendiente y aplazado."""
    try:
        return deuda.overview(db, tenant, date.today(), empresa, ejercicio)
    except audit.AuditError as error:
        raise _raise(error) from error


class DebtEventBody(BaseModel):
    empresa: int = Field(ge=0)
    modelo: Literal["303", "111", "115", "200"]
    ejercicio: int = Field(ge=2000, le=2100)
    periodo: str = Field(pattern=declaraciones.PERIOD_PATTERN)
    tipo: Literal["pago", "compensacion", "aplazamiento", "ajuste"]
    fecha: date
    # Decimal exacto como cadena con a lo sumo dos decimales: nunca coma flotante.
    importe: str = Field(pattern=r"^-?\d{1,15}(\.\d{1,2})?$")
    referencia: str = Field(min_length=3, max_length=60)
    evidencia: str = Field(min_length=10, max_length=4000)
    estado: Literal["acreditado", "pendiente"] = "acreditado"
    vence_nuevo: date | None = None
    apunte_banco_id: int | None = Field(default=None, ge=1)
    user_id: str | None = None


@router.post("/fiscal/deuda/eventos")
def create_debt_event(tenant: TenantId, db: Db, body: DebtEventBody) -> dict[str, Any]:
    try:
        result = deuda.register(
            db,
            tenant,
            company=body.empresa,
            model=body.modelo,
            year=body.ejercicio,
            period=body.periodo,
            kind=body.tipo,
            day=body.fecha,
            amount=Decimal(body.importe),
            reference=body.referencia,
            evidence=body.evidencia,
            state=body.estado,
            new_due=body.vence_nuevo,
            bank_line=body.apunte_banco_id,
            today=date.today(),
            actor=uuid.UUID(body.user_id) if body.user_id else None,
        )
        db.commit()
        return result
    except audit.AuditError as error:
        db.rollback()
        raise _raise(error) from error


class CancelDebtEventBody(BaseModel):
    motivo: str = Field(min_length=10, max_length=2000)
    user_id: str | None = None


@router.post("/fiscal/deuda/eventos/{event_id}/anular")
def cancel_debt_event(
    tenant: TenantId, db: Db, event_id: int, body: CancelDebtEventBody
) -> dict[str, bool]:
    try:
        deuda.cancel(
            db, tenant, event_id, body.motivo, uuid.UUID(body.user_id) if body.user_id else None
        )
        db.commit()
        return {"ok": True}
    except audit.AuditError as error:
        db.rollback()
        raise _raise(error) from error


class ScenarioBaseBody(BaseModel):
    empresa: int = Field(ge=0)
    nombre: str = Field(min_length=3, max_length=120)
    corte: date | None = None
    user_id: str | None = None


class ScenarioBody(BaseModel):
    base_id: int = Field(ge=1)
    nombre: str = Field(min_length=3, max_length=120)
    supuestos: dict[str, Any] = Field(default_factory=dict)
    user_id: str | None = None


@router.get("/escenarios/bases")
def scenario_bases(
    tenant: TenantId, db: Db, empresa: Annotated[int | None, Query(ge=0)] = None
) -> dict[str, Any]:
    return {"bases": escenarios.list_bases(db, tenant, empresa), "etiqueta": escenarios.LABEL}


@router.post("/escenarios/bases")
def create_scenario_base(tenant: TenantId, db: Db, body: ScenarioBaseBody) -> dict[str, Any]:
    """Congela la base real de una empresa a una fecha de corte (inmutable)."""
    try:
        result = escenarios.freeze(
            db,
            tenant,
            body.empresa,
            body.nombre,
            body.corte,
            date.today(),
            uuid.UUID(body.user_id) if body.user_id else None,
        )
        db.commit()
        return result
    except audit.AuditError as error:
        db.rollback()
        raise _raise(error) from error


@router.get("/escenarios/bases/{base_id}")
def scenario_base(tenant: TenantId, db: Db, base_id: int) -> dict[str, Any]:
    try:
        return escenarios.get_base(db, tenant, base_id)
    except audit.AuditError as error:
        raise _raise(error) from error


@router.get("/escenarios")
def scenario_list(tenant: TenantId, db: Db) -> dict[str, Any]:
    return {"escenarios": escenarios.list_scenarios(db, tenant), "etiqueta": escenarios.LABEL}


@router.post("/escenarios")
def create_scenario(tenant: TenantId, db: Db, body: ScenarioBody) -> dict[str, Any]:
    """Crea un escenario sobre una base, con su versión 1 calculada por el motor."""
    try:
        result = escenarios.create_scenario(
            db,
            tenant,
            body.base_id,
            body.nombre,
            body.supuestos,
            uuid.UUID(body.user_id) if body.user_id else None,
        )
        db.commit()
        return result
    except audit.AuditError as error:
        db.rollback()
        raise _raise(error) from error


class ScenarioVersionBody(BaseModel):
    supuestos: dict[str, Any] = Field(default_factory=dict)
    motivo: str = Field(min_length=3, max_length=500)
    user_id: str | None = None


class ScenarioCloneBody(BaseModel):
    nombre: str = Field(min_length=3, max_length=120)
    version: int | None = Field(default=None, ge=1)
    user_id: str | None = None


def _scenario_refs(raw: list[str]) -> list[tuple[int, int | None]]:
    """«3» (última versión) o «3:2» (versión 2 del escenario 3)."""
    refs: list[tuple[int, int | None]] = []
    for item in raw:
        head, _, tail = item.partition(":")
        if not head.isdigit() or (tail and not tail.isdigit()):
            raise HTTPException(status_code=422, detail=f"Referencia no válida: «{item}».")
        refs.append((int(head), int(tail) if tail else None))
    return refs


@router.get("/escenarios/comparar")
def scenario_compare(
    tenant: TenantId, db: Db, ref: Annotated[list[str], Query()]
) -> dict[str, Any]:
    """Compara de 2 a 3 versiones de escenarios de la misma base."""
    try:
        return escenarios.compare(db, tenant, _scenario_refs(ref))
    except audit.AuditError as error:
        raise _raise(error) from error


@router.get("/escenarios/{scenario_id}")
def scenario_detail(
    tenant: TenantId, db: Db, scenario_id: int, version: Annotated[int | None, Query(ge=1)] = None
) -> dict[str, Any]:
    try:
        return escenarios.get_scenario(db, tenant, scenario_id, version)
    except audit.AuditError as error:
        raise _raise(error) from error


SensitivityVariable = Literal[
    "crecimiento_ventas_pct",
    "margen_bruto_pct",
    "personal_variacion_pct",
    "otros_gastos_variacion_pct",
    "dias_cobro",
    "dias_pago",
    "tipo_impuesto_pct",
]
SensitivityMetric = Literal[
    "ebitda_horizonte", "resultado_horizonte", "flujo_horizonte", "caja_minima"
]


@router.get("/escenarios/{scenario_id}/sensibilidad")
def scenario_sensitivity(
    tenant: TenantId,
    db: Db,
    scenario_id: int,
    x: SensitivityVariable,
    metrica: SensitivityMetric = "resultado_horizonte",
    y: SensitivityVariable | None = None,
    version: Annotated[int | None, Query(ge=1)] = None,
) -> dict[str, Any]:
    """Matriz de sensibilidad de 1 o 2 variables y tornado de una versión de un escenario."""
    try:
        return escenarios.sensitivity(db, tenant, scenario_id, version, x, y, metrica)
    except audit.AuditError as error:
        raise _raise(error) from error


@router.get("/escenarios/{scenario_id}/versiones")
def scenario_versions(tenant: TenantId, db: Db, scenario_id: int) -> dict[str, Any]:
    try:
        return {"versiones": escenarios.list_versions(db, tenant, scenario_id)}
    except audit.AuditError as error:
        raise _raise(error) from error


@router.post("/escenarios/{scenario_id}/versiones")
def add_scenario_version(
    tenant: TenantId, db: Db, scenario_id: int, body: ScenarioVersionBody
) -> dict[str, Any]:
    """Revisión nueva con otros supuestos; una versión publicada no se modifica."""
    try:
        result = escenarios.add_version(
            db,
            tenant,
            scenario_id,
            body.supuestos,
            body.motivo,
            uuid.UUID(body.user_id) if body.user_id else None,
        )
        db.commit()
        return result
    except audit.AuditError as error:
        db.rollback()
        raise _raise(error) from error


@router.post("/escenarios/{scenario_id}/clonar")
def clone_scenario(
    tenant: TenantId, db: Db, scenario_id: int, body: ScenarioCloneBody
) -> dict[str, Any]:
    """Escenario nuevo sobre la misma base, con los supuestos de una versión del original."""
    try:
        result = escenarios.clone(
            db,
            tenant,
            scenario_id,
            body.nombre,
            body.version,
            uuid.UUID(body.user_id) if body.user_id else None,
        )
        db.commit()
        return result
    except audit.AuditError as error:
        db.rollback()
        raise _raise(error) from error


@router.get("/fiscal/aplicabilidad")
def fiscal_applicability(
    tenant: TenantId, db: Db, empresa: Annotated[int | None, Query(ge=0)] = None
) -> dict[str, Any]:
    """Pistas de aplicabilidad territorial y de régimen según los impuestos que usan los datos."""
    try:
        return aplicabilidad.detect(db, tenant, date.today(), empresa)
    except audit.AuditError as error:
        raise _raise(error) from error


@router.get("/fiscal/resumen")
def fiscal_summary(
    tenant: TenantId,
    db: Db,
    empresa: Annotated[int | None, Query(ge=0)] = None,
    ejercicio: Annotated[int | None, Query(ge=2000, le=2100)] = None,
) -> dict[str, Any]:
    """Situación fiscal de una empresa y un ejercicio: declaraciones, deuda y controles."""
    try:
        return resumen_fiscal.resumen(db, tenant, date.today(), empresa, ejercicio)
    except audit.AuditError as error:
        raise _raise(error) from error
