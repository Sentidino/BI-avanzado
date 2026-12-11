"""Modelo de datos de la aplicación (no analítico)."""

import uuid
from datetime import date, datetime
from decimal import Decimal
from typing import Any

from sqlalchemy import (
    BigInteger,
    Boolean,
    CheckConstraint,
    Date,
    DateTime,
    ForeignKey,
    Identity,
    Index,
    Integer,
    LargeBinary,
    Numeric,
    SmallInteger,
    String,
    Text,
    UniqueConstraint,
    func,
    text,
)
from sqlalchemy.dialects.postgresql import JSONB, UUID
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column

ROLES = ("sentidino_admin", "cliente_admin", "asesoria", "lector")


class Base(DeclarativeBase):
    pass


class Tenant(Base):
    __tablename__ = "tenants"

    id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), primary_key=True, server_default=text("gen_random_uuid()")
    )
    slug: Mapped[str] = mapped_column(String(63), unique=True)
    name: Mapped[str] = mapped_column(String(200))
    currency: Mapped[str] = mapped_column(String(3), server_default="EUR")
    fiscal_year_start_month: Mapped[int] = mapped_column(SmallInteger, server_default="1")
    # Marca del cliente. Sin valor, se usa la de Sentidiño.
    brand_name: Mapped[str | None] = mapped_column(String(60))
    brand_color: Mapped[str | None] = mapped_column(String(7))
    brand_logo: Mapped[str | None] = mapped_column(Text)
    # Protección de datos: el cliente es responsable del tratamiento y Sentidiño, encargado.
    privacy_email: Mapped[str | None] = mapped_column(String(320))
    processor_email: Mapped[str | None] = mapped_column(String(320))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())

    __table_args__ = (
        CheckConstraint("fiscal_year_start_month BETWEEN 1 AND 12", name="ck_tenants_fiscal_month"),
        CheckConstraint(
            "brand_color IS NULL OR brand_color ~ '^#[0-9a-f]{6}$'", name="ck_tenants_brand_color"
        ),
        CheckConstraint(
            "brand_logo IS NULL OR length(brand_logo) <= 200000", name="ck_tenants_brand_logo"
        ),
    )


class User(Base):
    __tablename__ = "users"

    id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), primary_key=True, server_default=text("gen_random_uuid()")
    )
    tenant_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("tenants.id", ondelete="CASCADE")
    )
    email: Mapped[str] = mapped_column(String(320))
    name: Mapped[str] = mapped_column(String(200))
    password_hash: Mapped[str] = mapped_column(Text)
    role: Mapped[str] = mapped_column(String(32))
    active: Mapped[bool] = mapped_column(Boolean, server_default=text("true"))
    # Qué datos ve: {} es todo; {"comercial": 7} solo la cartera de ese comercial de Odoo.
    data_scope: Mapped[dict[str, Any]] = mapped_column(JSONB, server_default=text("'{}'::jsonb"))
    last_login_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    # Módulos propios del usuario. NULL: los de su rol.
    modules: Mapped[list[str] | None] = mapped_column(JSONB)
    # Módulos que solo se activan usuario a usuario (hoy, el simulador), aparte de los del rol.
    addon_modules: Mapped[list[str]] = mapped_column(JSONB, server_default=text("'[]'::jsonb"))
    # Las sesiones abiertas antes de este momento dejan de valer (cambio de contraseña o de rol).
    sessions_valid_from: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )

    __table_args__ = (
        CheckConstraint(
            "role IN ('sentidino_admin', 'cliente_admin', 'asesoria', 'lector')",
            name="ck_users_role",
        ),
        # El login es por email: único en toda la base, sin distinguir mayúsculas.
        Index("uq_users_email_lower", text("lower(email)"), unique=True),
        Index("ix_users_tenant_id", "tenant_id"),
    )


class AuditLog(Base):
    __tablename__ = "audit_log"

    id: Mapped[int] = mapped_column(BigInteger, Identity(always=True), primary_key=True)
    tenant_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("tenants.id", ondelete="CASCADE")
    )
    user_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL")
    )
    action: Mapped[str] = mapped_column(String(100))
    entity: Mapped[str | None] = mapped_column(String(100))
    entity_id: Mapped[str | None] = mapped_column(String(100))
    detail: Mapped[dict[str, Any]] = mapped_column(JSONB, server_default=text("'{}'::jsonb"))
    ip: Mapped[str | None] = mapped_column(String(45))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())

    __table_args__ = (
        Index("ix_audit_log_tenant_created", "tenant_id", "created_at"),
        Index("ix_audit_log_tenant_action", "tenant_id", "action", "created_at"),
    )


class RoleModules(Base):
    """Módulos que ve cada rol de un cliente. Sin fila, los de por defecto del producto."""

    __tablename__ = "role_modules"

    tenant_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("tenants.id", ondelete="CASCADE"), primary_key=True
    )
    role: Mapped[str] = mapped_column(String(30), primary_key=True)
    modules: Mapped[list[str]] = mapped_column(JSONB)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class SalesTarget(Base):
    """Objetivo de contratación de un comercial en un mes, sin IVA. Comercial 0: la empresa."""

    __tablename__ = "sales_targets"

    tenant_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("tenants.id", ondelete="CASCADE"), primary_key=True
    )
    comercial_id: Mapped[int] = mapped_column(BigInteger, primary_key=True)
    mes: Mapped[date] = mapped_column(Date, primary_key=True)
    importe: Mapped[Decimal] = mapped_column(Numeric(24, 2))
    updated_by: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL")
    )
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class PipelineSnapshot(Base):
    """Foto semanal de una oportunidad. Una por semana: la última sincronización la sustituye."""

    __tablename__ = "pipeline_snapshots"

    tenant_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("tenants.id", ondelete="CASCADE"), primary_key=True
    )
    semana: Mapped[date] = mapped_column(Date, primary_key=True)
    oportunidad_id: Mapped[int] = mapped_column(BigInteger, primary_key=True)
    captured_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    nombre: Mapped[str | None] = mapped_column(Text)
    empresa_id: Mapped[int | None] = mapped_column(BigInteger)
    comercial_id: Mapped[int | None] = mapped_column(BigInteger)
    comercial: Mapped[str | None] = mapped_column(Text)
    equipo: Mapped[str | None] = mapped_column(Text)
    etapa_id: Mapped[int | None] = mapped_column(BigInteger)
    etapa: Mapped[str | None] = mapped_column(Text)
    importe: Mapped[Decimal] = mapped_column(Numeric(24, 2))
    probabilidad: Mapped[Decimal] = mapped_column(Numeric(7, 4))
    fecha_prevista: Mapped[date | None] = mapped_column(Date)
    estado: Mapped[str] = mapped_column(String(10))


ALERT_STATES = ("pendiente", "pospuesto", "realizado", "descartado", "resuelto")
ALERT_PRIORITIES = ("alta", "media", "baja")


class CrmAlert(Base):
    """Una señal del motor de avisos del CRM («Acción de hoy»).

    La clave identifica regla, entidad y episodio: volver a evaluar actualiza la misma fila, y un
    aviso realizado o descartado solo vuelve con un episodio nuevo (otra tarea vencida, otro cambio
    de etapa…). Las señales de una misma oportunidad se agrupan en una tarjeta al leerlas.
    """

    __tablename__ = "crm_alerts"
    __table_args__ = (
        Index("uq_crm_alerts_clave", "tenant_id", "clave", unique=True),
        CheckConstraint(
            "estado IN ('pendiente', 'pospuesto', 'realizado', 'descartado', 'resuelto')",
            name="ck_crm_alerts_estado",
        ),
        CheckConstraint("prioridad IN ('alta', 'media', 'baja')", name="ck_crm_alerts_prioridad"),
    )

    id: Mapped[int] = mapped_column(BigInteger, Identity(always=True), primary_key=True)
    tenant_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("tenants.id", ondelete="CASCADE")
    )
    clave: Mapped[str] = mapped_column(Text)
    regla: Mapped[str] = mapped_column(String(30))
    oportunidad_id: Mapped[int | None] = mapped_column(BigInteger)
    comercial_id: Mapped[int | None] = mapped_column(BigInteger)
    prioridad: Mapped[str] = mapped_column(String(5))
    evidencia: Mapped[dict[str, Any]] = mapped_column(JSONB)
    estado: Mapped[str] = mapped_column(String(10), server_default="pendiente")
    pospuesto_hasta: Mapped[date | None] = mapped_column(Date)
    motivo: Mapped[str | None] = mapped_column(Text)
    cambiado_por: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL")
    )
    creado: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    actualizado: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
    cerrado: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class ReportLayout(Base):
    """Disposición personal de un informe: orden y bloques ocultos. Solo presentación: no cambia
    qué datos ve el usuario. Versionada para poder cambiar el esquema sin romper lo guardado."""

    __tablename__ = "report_layouts"

    user_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), primary_key=True
    )
    report_slug: Mapped[str] = mapped_column(String(80), primary_key=True)
    tenant_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("tenants.id", ondelete="CASCADE")
    )
    version: Mapped[int] = mapped_column(SmallInteger, server_default=text("1"))
    orden: Mapped[list[str]] = mapped_column(JSONB)
    ocultos: Mapped[list[str]] = mapped_column(JSONB)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class DashboardPin(Base):
    """Elemento de un informe que un usuario ha fijado en su «Mi dashboard».

    Es una referencia (informe y elemento), no una copia de la configuración. Solo presentación:
    no da acceso a nada que el usuario no vea ya en el informe.
    """

    __tablename__ = "dashboard_pins"
    __table_args__ = (
        UniqueConstraint("user_id", "report_slug", "element_id", name="uq_dashboard_pins_user"),
        Index("ix_dashboard_pins_user", "user_id", "id"),
    )

    id: Mapped[int] = mapped_column(BigInteger, Identity(always=True), primary_key=True)
    tenant_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("tenants.id", ondelete="CASCADE")
    )
    user_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE")
    )
    report_slug: Mapped[str] = mapped_column(String(80))
    element_id: Mapped[str] = mapped_column(String(60))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class CrmCallPrep(Base):
    """Guion de llamada que ha preparado Claude para una oportunidad. Es una sugerencia: se guarda
    para volver a verla sin repetir la petición. Se borra a los 24 meses, como el registro del
    asistente."""

    __tablename__ = "crm_call_preps"

    id: Mapped[int] = mapped_column(BigInteger, Identity(always=True), primary_key=True)
    tenant_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("tenants.id", ondelete="CASCADE")
    )
    user_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL")
    )
    oportunidad_id: Mapped[int] = mapped_column(BigInteger)
    # Fecha de corte de los datos con los que se preparó.
    corte: Mapped[date] = mapped_column(Date)
    contenido: Mapped[dict[str, Any]] = mapped_column(JSONB)
    model: Mapped[str] = mapped_column(String(100))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())

    __table_args__ = (
        Index("ix_crm_call_preps_oportunidad", "tenant_id", "oportunidad_id", "created_at"),
    )


class CrmAiReport(Base):
    """Comentario de Claude sobre un informe comercial (resumen, destacados, acciones y
    decisión). Las tablas no se guardan: las recalcula el motor. Se borra a los 24 meses."""

    __tablename__ = "crm_ai_reports"

    id: Mapped[int] = mapped_column(BigInteger, Identity(always=True), primary_key=True)
    tenant_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("tenants.id", ondelete="CASCADE")
    )
    user_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL")
    )
    informe: Mapped[str] = mapped_column(String(40))
    # Parámetros del informe (cortes, ventana) en forma canónica, para encontrar el último.
    parametros: Mapped[str] = mapped_column(String(200))
    corte: Mapped[date] = mapped_column(Date)
    contenido: Mapped[dict[str, Any]] = mapped_column(JSONB)
    model: Mapped[str] = mapped_column(String(100))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())

    __table_args__ = (
        Index("ix_crm_ai_reports_informe", "tenant_id", "informe", "parametros", "created_at"),
    )


class LinkedinAuthor(Base):
    """Autor de publicaciones de LinkedIn de un cliente: una persona o la página de la empresa,
    con su voz. Lo configura la administración del cliente."""

    __tablename__ = "linkedin_authors"

    id: Mapped[int] = mapped_column(BigInteger, Identity(always=True), primary_key=True)
    tenant_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("tenants.id", ondelete="CASCADE")
    )
    nombre: Mapped[str] = mapped_column(String(120))
    # persona | empresa
    tipo: Mapped[str] = mapped_column(String(10))
    voz: Mapped[str] = mapped_column(Text, server_default="")
    activo: Mapped[bool] = mapped_column(Boolean, server_default=text("true"))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())

    __table_args__ = (
        CheckConstraint("tipo IN ('persona', 'empresa')", name="ck_linkedin_authors_tipo"),
    )


class LinkedinDraft(Base):
    """Tres borradores generados por Claude para un autor y un tema, y lo que pasa después:
    el elegido, su texto editado, versión, estado y, si se publica, enlace y campaña."""

    __tablename__ = "linkedin_drafts"

    id: Mapped[int] = mapped_column(BigInteger, Identity(always=True), primary_key=True)
    tenant_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("tenants.id", ondelete="CASCADE")
    )
    user_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL")
    )
    author_id: Mapped[int | None] = mapped_column(
        BigInteger, ForeignKey("linkedin_authors.id", ondelete="SET NULL")
    )
    entrada: Mapped[dict[str, Any]] = mapped_column(JSONB)
    salida: Mapped[dict[str, Any]] = mapped_column(JSONB)
    # borrador | elegido | publicado | descartado
    estado: Mapped[str] = mapped_column(String(12), server_default="borrador")
    elegido: Mapped[int | None] = mapped_column(SmallInteger)
    texto_final: Mapped[str | None] = mapped_column(Text)
    version: Mapped[int] = mapped_column(Integer, server_default=text("1"))
    enlace: Mapped[str | None] = mapped_column(String(500))
    campana: Mapped[str | None] = mapped_column(String(120))
    model: Mapped[str] = mapped_column(String(100))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())

    __table_args__ = (
        CheckConstraint(
            "estado IN ('borrador', 'elegido', 'publicado', 'descartado')",
            name="ck_linkedin_drafts_estado",
        ),
        Index("ix_linkedin_drafts_tenant", "tenant_id", "created_at"),
    )


class CrmParticipant(Base):
    """Papel en la decisión de compra de una oportunidad: quién pide, usa, evalúa o aprueba.
    Lo registra el comercial en la app (Odoo no lo guarda). Cada dato dice si está confirmado,
    pendiente o es una hipótesis, y de dónde sale."""

    __tablename__ = "crm_participants"

    tenant_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("tenants.id", ondelete="CASCADE"), primary_key=True
    )
    oportunidad_id: Mapped[int] = mapped_column(BigInteger, primary_key=True)
    # solicita | usa | evalua | aprueba
    papel: Mapped[str] = mapped_column(String(10), primary_key=True)
    persona: Mapped[str | None] = mapped_column(String(160))
    # confirmado | pendiente | hipotesis
    estado: Mapped[str] = mapped_column(String(12), server_default="pendiente")
    fuente: Mapped[str | None] = mapped_column(String(200))
    fecha_confirmacion: Mapped[date | None] = mapped_column(Date)
    updated_by: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL")
    )
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())

    __table_args__ = (
        CheckConstraint(
            "papel IN ('solicita', 'usa', 'evalua', 'aprueba')", name="ck_crm_participants_papel"
        ),
        CheckConstraint(
            "estado IN ('confirmado', 'pendiente', 'hipotesis')",
            name="ck_crm_participants_estado",
        ),
    )


class CrmDealMap(Base):
    """Lo que se sabe del recorrido hasta la decisión de una oportunidad: necesidad, criterio de
    adjudicación y próximo compromiso de cada parte."""

    __tablename__ = "crm_deal_maps"

    tenant_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("tenants.id", ondelete="CASCADE"), primary_key=True
    )
    oportunidad_id: Mapped[int] = mapped_column(BigInteger, primary_key=True)
    necesidad: Mapped[str | None] = mapped_column(Text)
    necesidad_estado: Mapped[str] = mapped_column(String(12), server_default="pendiente")
    criterio: Mapped[str | None] = mapped_column(Text)
    criterio_estado: Mapped[str] = mapped_column(String(12), server_default="pendiente")
    compromiso_cliente: Mapped[str | None] = mapped_column(Text)
    compromiso_cliente_fecha: Mapped[date | None] = mapped_column(Date)
    compromiso_propio: Mapped[str | None] = mapped_column(Text)
    compromiso_propio_fecha: Mapped[date | None] = mapped_column(Date)
    updated_by: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL")
    )
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())

    __table_args__ = (
        CheckConstraint(
            "necesidad_estado IN ('confirmado', 'pendiente', 'hipotesis') "
            "AND criterio_estado IN ('confirmado', 'pendiente', 'hipotesis')",
            name="ck_crm_deal_maps_estado",
        ),
    )


class CrmFollowupPref(Base):
    """Preferencia de contacto de una oportunidad, registrada en la app: petición de no contacto
    y canal permitido. Con «no contactar», los recordatorios de seguimiento se suprimen."""

    __tablename__ = "crm_followup_prefs"

    tenant_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("tenants.id", ondelete="CASCADE"), primary_key=True
    )
    oportunidad_id: Mapped[int] = mapped_column(BigInteger, primary_key=True)
    no_contactar: Mapped[bool] = mapped_column(Boolean, server_default=text("false"))
    # cualquiera | correo | telefono
    canal: Mapped[str] = mapped_column(String(10), server_default="cualquiera")
    updated_by: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL")
    )
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())

    __table_args__ = (
        CheckConstraint(
            "canal IN ('cualquiera', 'correo', 'telefono')", name="ck_crm_followup_prefs_canal"
        ),
    )


class CrmFitConfig(Base):
    """Qué es una cuenta de encaje alto para este cliente: sectores y zonas prioritarios y banda
    de plantilla. Lo define su administración en Ajustes. Sin configurar, el encaje es
    desconocido."""

    __tablename__ = "crm_fit_config"

    tenant_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("tenants.id", ondelete="CASCADE"), primary_key=True
    )
    sectores: Mapped[list[str]] = mapped_column(JSONB, server_default=text("'[]'::jsonb"))
    zonas: Mapped[list[str]] = mapped_column(JSONB, server_default=text("'[]'::jsonb"))
    plantilla_min: Mapped[int | None] = mapped_column(Integer)
    plantilla_max: Mapped[int | None] = mapped_column(Integer)
    # Días durante los que una señal del comprador cuenta como interés vigente.
    interes_dias: Mapped[int] = mapped_column(Integer, server_default=text("30"))
    updated_by: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL")
    )
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class CrmAccountFact(Base):
    """Datos de una cuenta prospectada que Odoo no tiene o no trae rellenos: plantilla, sector y
    zona. Los registra el comercial en la app, por lead u oportunidad."""

    __tablename__ = "crm_account_facts"

    tenant_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("tenants.id", ondelete="CASCADE"), primary_key=True
    )
    oportunidad_id: Mapped[int] = mapped_column(BigInteger, primary_key=True)
    plantilla: Mapped[int | None] = mapped_column(Integer)
    sector: Mapped[str | None] = mapped_column(String(120))
    zona: Mapped[str | None] = mapped_column(String(120))
    updated_by: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL")
    )
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class CrmResponseConfig(Base):
    """Horario laborable y objetivo de primera atención de las consultas, por cliente. El objetivo
    general se puede afinar por canal de entrada. Lo define su administración en Ajustes."""

    __tablename__ = "crm_response_config"

    tenant_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("tenants.id", ondelete="CASCADE"), primary_key=True
    )
    hora_inicio: Mapped[int] = mapped_column(SmallInteger, server_default=text("9"))
    hora_fin: Mapped[int] = mapped_column(SmallInteger, server_default=text("18"))
    # Minutos laborables desde la entrada hasta la primera gestión humana.
    objetivo_min: Mapped[int] = mapped_column(Integer, server_default=text("240"))
    # {"Web": 60, "Feria": 480}: objetivo propio de un canal, en minutos laborables.
    objetivos: Mapped[dict[str, int]] = mapped_column(JSONB, server_default=text("'{}'::jsonb"))
    updated_by: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL")
    )
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())

    __table_args__ = (
        CheckConstraint(
            "hora_inicio >= 0 AND hora_fin <= 24 AND hora_inicio < hora_fin AND objetivo_min > 0",
            name="ck_crm_response_config_horario",
        ),
    )


class ErrorLog(Base):
    """Errores del servidor: tipo y lugar. No guarda mensajes, que pueden llevar datos."""

    __tablename__ = "error_log"

    id: Mapped[int] = mapped_column(BigInteger, Identity(always=True), primary_key=True)
    tenant_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("tenants.id", ondelete="CASCADE")
    )
    source: Mapped[str] = mapped_column(String(10))
    kind: Mapped[str] = mapped_column(String(120))
    place: Mapped[str] = mapped_column(String(200))
    digest: Mapped[str | None] = mapped_column(String(64))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())

    __table_args__ = (Index("ix_error_log_created", "created_at"),)


class RateLimit(Base):
    """Contador de peticiones por ventana fija. No es dato de cliente: la clave es un hash."""

    __tablename__ = "rate_limits"

    key: Mapped[str] = mapped_column(String(64), primary_key=True)
    window_start: Mapped[datetime] = mapped_column(DateTime(timezone=True), primary_key=True)
    hits: Mapped[int] = mapped_column(Integer, server_default=text("1"))

    __table_args__ = (Index("ix_rate_limits_window", "window_start"),)


class AssistantLog(Base):
    """Una fila por pregunta al asistente: uso, coste y resultado de la verificación."""

    __tablename__ = "assistant_log"

    id: Mapped[int] = mapped_column(BigInteger, Identity(always=True), primary_key=True)
    tenant_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("tenants.id", ondelete="CASCADE")
    )
    user_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL")
    )
    # Pregunta del usuario. La respuesta no se guarda.
    question: Mapped[str] = mapped_column(Text)
    model: Mapped[str] = mapped_column(String(100))
    input_tokens: Mapped[int] = mapped_column(BigInteger, server_default="0")
    output_tokens: Mapped[int] = mapped_column(BigInteger, server_default="0")
    cache_read_tokens: Mapped[int] = mapped_column(BigInteger, server_default="0")
    cache_write_tokens: Mapped[int] = mapped_column(BigInteger, server_default="0")
    cost_usd: Mapped[Decimal | None] = mapped_column(Numeric(12, 6))
    tool_calls: Mapped[int] = mapped_column(SmallInteger, server_default="0")
    # ok | sin_verificar | rechazada | error | limite
    outcome: Mapped[str] = mapped_column(String(20))
    duration_ms: Mapped[int] = mapped_column(BigInteger, server_default="0")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())

    __table_args__ = (Index("ix_assistant_log_user_day", "tenant_id", "user_id", "created_at"),)


class OdooConnection(Base):
    """Conexión al Odoo del cliente. La API key solo se guarda cifrada (AES-256-GCM)."""

    __tablename__ = "odoo_connections"

    id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), primary_key=True, server_default=text("gen_random_uuid()")
    )
    tenant_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("tenants.id", ondelete="CASCADE"), unique=True
    )
    url: Mapped[str] = mapped_column(Text)
    database: Mapped[str] = mapped_column(String(200))
    login: Mapped[str] = mapped_column(String(320))
    api_key_encrypted: Mapped[bytes | None] = mapped_column(LargeBinary)
    api_key_last4: Mapped[str | None] = mapped_column(String(4))
    api: Mapped[str | None] = mapped_column(String(16))
    odoo_version: Mapped[str | None] = mapped_column(String(50))
    last_test_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    last_test_ok: Mapped[bool | None] = mapped_column(Boolean)
    last_test_result: Mapped[dict[str, Any] | None] = mapped_column(JSONB)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )


class SyncState(Base):
    """Cursor de sincronización de cada modelo de Odoo, para continuar una carga a medias."""

    __tablename__ = "sync_state"

    tenant_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("tenants.id", ondelete="CASCADE"), primary_key=True
    )
    model: Mapped[str] = mapped_column(String(100), primary_key=True)
    # pendiente | cargando | borrados | al_dia | no_instalado | sin_permiso | error
    status: Mapped[str] = mapped_column(String(20), server_default="pendiente")
    # Hasta dónde se ha leído, en la hora de Odoo (UTC, precisión de segundos).
    cursor_write_date: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    # Mientras se vacía un segundo con más registros que una página: último id leído.
    drain_id: Mapped[int | None] = mapped_column(BigInteger)
    null_dates_done: Mapped[bool] = mapped_column(Boolean, server_default=text("false"))
    # Detección de borrados: último id comparado en la pasada en curso.
    delete_cursor_id: Mapped[int | None] = mapped_column(BigInteger)
    initial_load_done: Mapped[bool] = mapped_column(Boolean, server_default=text("false"))
    row_count: Mapped[int] = mapped_column(BigInteger, server_default="0")
    rows_last_run: Mapped[int] = mapped_column(BigInteger, server_default="0")
    deleted_last_run: Mapped[int] = mapped_column(BigInteger, server_default="0")
    error: Mapped[str | None] = mapped_column(Text)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )


class SyncRun(Base):
    """Una sincronización completa, que puede repartirse en varias invocaciones."""

    __tablename__ = "sync_runs"

    id: Mapped[int] = mapped_column(BigInteger, Identity(always=True), primary_key=True)
    tenant_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("tenants.id", ondelete="CASCADE")
    )
    trigger: Mapped[str] = mapped_column(String(20))  # manual | programada
    # en_curso | correcta | con_avisos | error
    status: Mapped[str] = mapped_column(String(20), server_default="en_curso")
    # cargar | borrados | transformar | cuadrar | fin
    stage: Mapped[str] = mapped_column(String(20), server_default="cargar")
    # Posición dentro de la etapa (modelo, vista o periodo en curso).
    stage_cursor: Mapped[dict[str, Any]] = mapped_column(JSONB, server_default=text("'{}'::jsonb"))
    started_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    finished_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    # Tiempo de trabajo real, sumando todas las invocaciones.
    work_seconds: Mapped[float] = mapped_column(Numeric(12, 3), server_default="0")
    invocations: Mapped[int] = mapped_column(Integer, server_default="0")
    rows_synced: Mapped[int] = mapped_column(BigInteger, server_default="0")
    rows_deleted: Mapped[int] = mapped_column(BigInteger, server_default="0")
    warnings: Mapped[list[str]] = mapped_column(JSONB, server_default=text("'[]'::jsonb"))
    error: Mapped[str | None] = mapped_column(Text)

    __table_args__ = (Index("ix_sync_runs_tenant_started", "tenant_id", "started_at"),)


class SyncSettings(Base):
    __tablename__ = "sync_settings"

    tenant_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("tenants.id", ondelete="CASCADE"), primary_key=True
    )
    interval_hours: Mapped[int] = mapped_column(Integer, server_default="24")

    __table_args__ = (
        CheckConstraint("interval_hours BETWEEN 1 AND 168", name="ck_sync_settings_interval"),
    )


class Reconciliation(Base):
    """Resultado de la prueba de cuadre de una empresa y un mes: mart frente a Odoo."""

    __tablename__ = "reconciliations"

    tenant_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("tenants.id", ondelete="CASCADE"), primary_key=True
    )
    company_id: Mapped[int] = mapped_column(BigInteger, primary_key=True)
    period: Mapped[date] = mapped_column(Date, primary_key=True)  # primer día del mes
    run_id: Mapped[int] = mapped_column(BigInteger)
    ok: Mapped[bool] = mapped_column(Boolean)
    odoo_debit: Mapped[Decimal] = mapped_column(Numeric(24, 2))
    odoo_credit: Mapped[Decimal] = mapped_column(Numeric(24, 2))
    mart_debit: Mapped[Decimal] = mapped_column(Numeric(24, 2))
    mart_credit: Mapped[Decimal] = mapped_column(Numeric(24, 2))
    # Cuentas que no coinciden: [{account_id, odoo_debit, odoo_credit, mart_debit, mart_credit}]
    differences: Mapped[list[dict[str, Any]]] = mapped_column(
        JSONB, server_default=text("'[]'::jsonb")
    )
    checked_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class AccountLine(Base):
    """Línea de informe a la que pertenece cada cuenta contable."""

    __tablename__ = "account_lines"

    tenant_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("tenants.id", ondelete="CASCADE"), primary_key=True
    )
    cuenta_id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=False)
    # NULL: cuenta sin asignar, fuera de todos los informes.
    linea: Mapped[str | None] = mapped_column(String(50))
    origen: Mapped[str] = mapped_column(String(10), server_default="defecto")
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())

    __table_args__ = (
        CheckConstraint("origen IN ('defecto', 'manual')", name="ck_account_lines_origen"),
        Index("ix_account_lines_linea", "tenant_id", "linea"),
    )


class StoredForecast(Base):
    """Previsión ya calculada. Se rehace tras cada sincronización; las pantallas solo la leen."""

    __tablename__ = "forecasts"

    tenant_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("tenants.id", ondelete="CASCADE"), primary_key=True
    )
    kind: Mapped[str] = mapped_column(String(20), primary_key=True)  # serie | tesoreria
    key: Mapped[str] = mapped_column(String(100), primary_key=True)
    position: Mapped[int] = mapped_column(SmallInteger, server_default="0")
    payload: Mapped[dict[str, Any]] = mapped_column(JSONB)
    duration_ms: Mapped[int] = mapped_column(Integer, server_default="0")
    computed_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )

    __table_args__ = (CheckConstraint("kind IN ('serie', 'tesoreria')", name="ck_forecasts_kind"),)


class Report(Base):
    """Informe guardado como configuración. Lo escribe la interfaz, que valida el JSON."""

    __tablename__ = "reports"

    id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), primary_key=True, server_default=text("gen_random_uuid()")
    )
    tenant_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("tenants.id", ondelete="CASCADE")
    )
    slug: Mapped[str] = mapped_column(String(60))
    title: Mapped[str] = mapped_column(String(120))
    config: Mapped[dict[str, Any]] = mapped_column(JSONB)
    version: Mapped[int] = mapped_column(Integer, server_default="1")
    updated_by: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL")
    )
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())

    __table_args__ = (Index("uq_reports_tenant_slug", "tenant_id", "slug", unique=True),)


class ReportVersion(Base):
    """Historial de un informe: cada guardado deja aquí su configuración completa."""

    __tablename__ = "report_versions"

    report_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("reports.id", ondelete="CASCADE"), primary_key=True
    )
    version: Mapped[int] = mapped_column(Integer, primary_key=True)
    tenant_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("tenants.id", ondelete="CASCADE")
    )
    config: Mapped[dict[str, Any]] = mapped_column(JSONB)
    note: Mapped[str] = mapped_column(String(200), server_default="")
    created_by: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL")
    )
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class ReportRun(Base):
    """Cada generación de un informe de BI+: plantilla, alcance, corte, reglas y huella.

    Solo crece (un trigger impide modificar una fila). La misma salida con el mismo alcance no
    repite fila: la huella ya la identifica.
    """

    __tablename__ = "report_runs"
    __table_args__ = (
        UniqueConstraint(
            "tenant_id", "report_slug", "huella", "alcance", name="uq_report_runs_salida"
        ),
        CheckConstraint("length(huella) = 64", name="ck_report_runs_huella"),
        Index("ix_report_runs_informe", "tenant_id", "report_slug", "id"),
    )

    id: Mapped[int] = mapped_column(BigInteger, Identity(), primary_key=True)
    tenant_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("tenants.id", ondelete="CASCADE")
    )
    report_slug: Mapped[str] = mapped_column(String(60))
    plantilla: Mapped[str | None] = mapped_column(String(60))
    user_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL")
    )
    alcance: Mapped[dict[str, Any]] = mapped_column(JSONB)
    corte: Mapped[str | None] = mapped_column(String(40))
    sincronizacion_id: Mapped[int | None] = mapped_column(Integer)
    ejecucion_id: Mapped[int | None] = mapped_column(Integer)
    version_catalogo: Mapped[int | None] = mapped_column(Integer)
    version_reglas: Mapped[str | None] = mapped_column(String(40))
    huella: Mapped[str] = mapped_column(String(64))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class ReportNarrative(Base):
    """Narrativa de un informe de BI+ redactada por Claude y verificada por la app.

    Guarda lo que pasó la verificación y, de lo suprimido, solo el motivo. `huella_datos` es la de
    los datos del informe cuando se escribió: si hoy es otra, la narrativa está desfasada.
    """

    __tablename__ = "report_narratives"
    __table_args__ = (
        CheckConstraint("length(huella_datos) = 64", name="ck_report_narratives_huella"),
        Index("ix_report_narratives_informe", "tenant_id", "report_slug", "id"),
    )

    id: Mapped[int] = mapped_column(BigInteger, Identity(always=True), primary_key=True)
    tenant_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("tenants.id", ondelete="CASCADE")
    )
    report_slug: Mapped[str] = mapped_column(String(60))
    user_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL")
    )
    alcance: Mapped[dict[str, Any]] = mapped_column(JSONB)
    corte: Mapped[str | None] = mapped_column(String(40))
    huella_datos: Mapped[str] = mapped_column(String(64))
    contenido: Mapped[dict[str, Any]] = mapped_column(JSONB)
    model: Mapped[str] = mapped_column(String(100))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class ReportDraft(Base):
    """Borrador que un usuario está viendo en la vista previa del editor. Uno por usuario."""

    __tablename__ = "report_drafts"

    tenant_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("tenants.id", ondelete="CASCADE"), primary_key=True
    )
    user_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), primary_key=True
    )
    config: Mapped[dict[str, Any]] = mapped_column(JSONB)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class CustomMetric(Base):
    """Métrica a medida de un cliente: una fórmula sobre otras métricas, o una métrica filtrada."""

    __tablename__ = "custom_metrics"

    tenant_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("tenants.id", ondelete="CASCADE"), primary_key=True
    )
    metric_id: Mapped[str] = mapped_column(String(60), primary_key=True)
    definition: Mapped[dict[str, Any]] = mapped_column(JSONB)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class Alert(Base):
    """Aviso por umbral: «si la tesorería baja de 20.000 €». Se comprueba al abrir la app."""

    __tablename__ = "alerts"

    id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), primary_key=True, server_default=text("gen_random_uuid()")
    )
    tenant_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("tenants.id", ondelete="CASCADE")
    )
    created_by: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL")
    )
    name: Mapped[str] = mapped_column(String(120))
    # Métrica del catálogo, o un valor de las previsiones («prevision:tesoreria_minima»).
    metric: Mapped[str] = mapped_column(String(80))
    condition: Mapped[str] = mapped_column(String(10))
    threshold: Mapped[Decimal] = mapped_column(Numeric(24, 2))
    period: Mapped[str] = mapped_column(String(12), server_default="mes")
    active: Mapped[bool] = mapped_column(Boolean, server_default=text("true"))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())

    __table_args__ = (
        CheckConstraint("condition IN ('menor', 'mayor')", name="ck_alerts_condition"),
        Index("ix_alerts_tenant", "tenant_id", "active"),
    )


FINDING_STATES = (
    "abierto",
    "en_revision",
    "confirmado",
    "descartado",
    "accion_pendiente",
    "pendiente_verificacion",
    "cerrado",
)


class AuditRun(Base):
    """Una ejecución de controles sobre la última sincronización completada (Sentidiño BI+)."""

    __tablename__ = "audit_runs"
    __table_args__ = (
        CheckConstraint("estado IN ('en_curso', 'completa', 'error')", name="ck_audit_runs_estado"),
        Index("uq_audit_runs_clave", "tenant_id", "clave", unique=True),
        Index("ix_audit_runs_tenant", "tenant_id", "iniciado"),
    )

    id: Mapped[int] = mapped_column(BigInteger, Identity(always=True), primary_key=True)
    tenant_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("tenants.id", ondelete="CASCADE")
    )
    sync_run_id: Mapped[int | None] = mapped_column(
        BigInteger, ForeignKey("sync_runs.id", ondelete="SET NULL")
    )
    clave: Mapped[str] = mapped_column(Text)
    corte: Mapped[date] = mapped_column(Date)
    version_catalogo: Mapped[int] = mapped_column(Integer)
    version_reglas: Mapped[str] = mapped_column(String(40))
    estado: Mapped[str] = mapped_column(String(10), server_default="en_curso")
    iniciado: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    finalizado: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    iniciado_por: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL")
    )
    error: Mapped[str | None] = mapped_column(Text)


class AuditRuleResult(Base):
    """Resultado de una regla en una ejecución, con su cobertura."""

    __tablename__ = "audit_rule_results"
    __table_args__ = (
        CheckConstraint(
            "estado IN ('PASS', 'FAIL', 'REVIEW', 'NOT_TESTED', 'NOT_APPLICABLE')",
            name="ck_audit_rule_results_estado",
        ),
        Index("uq_audit_rule_results_run", "run_id", "regla", unique=True),
    )

    id: Mapped[int] = mapped_column(BigInteger, Identity(always=True), primary_key=True)
    tenant_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("tenants.id", ondelete="CASCADE")
    )
    run_id: Mapped[int] = mapped_column(BigInteger, ForeignKey("audit_runs.id", ondelete="CASCADE"))
    regla: Mapped[str] = mapped_column(String(8))
    version: Mapped[int] = mapped_column(Integer)
    estado: Mapped[str] = mapped_column(String(14))
    poblacion: Mapped[int] = mapped_column(Integer)
    evaluados: Mapped[int] = mapped_column(Integer)
    excepciones: Mapped[int] = mapped_column(Integer)
    motivo: Mapped[str | None] = mapped_column(Text)


class AuditFinding(Base):
    """Un hallazgo: lo que una regla encontró, con una huella estable para reconocerlo."""

    __tablename__ = "audit_findings"
    __table_args__ = (
        CheckConstraint(
            "naturaleza IN ('error_confirmado', 'anomalia', 'mejora', 'tecnica')",
            name="ck_audit_findings_naturaleza",
        ),
        CheckConstraint(
            "severidad IN ('critica', 'alta', 'media', 'leve')", name="ck_audit_findings_severidad"
        ),
        CheckConstraint(
            "confianza IN ('alta', 'media', 'baja')", name="ck_audit_findings_confianza"
        ),
        CheckConstraint(
            "estado IN ('abierto', 'en_revision', 'confirmado', 'descartado', 'accion_pendiente',"
            " 'pendiente_verificacion', 'cerrado')",
            name="ck_audit_findings_estado",
        ),
        Index("uq_audit_findings_huella", "tenant_id", "huella", unique=True),
        Index("ix_audit_findings_estado", "tenant_id", "estado", "severidad"),
    )

    id: Mapped[int] = mapped_column(BigInteger, Identity(always=True), primary_key=True)
    tenant_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("tenants.id", ondelete="CASCADE")
    )
    huella: Mapped[str] = mapped_column(Text)
    regla: Mapped[str] = mapped_column(String(8))
    regla_version: Mapped[int] = mapped_column(Integer)
    empresa_id: Mapped[int | None] = mapped_column(BigInteger)
    titulo: Mapped[str] = mapped_column(Text)
    naturaleza: Mapped[str] = mapped_column(String(16))
    severidad: Mapped[str] = mapped_column(String(8))
    confianza: Mapped[str] = mapped_column(String(6))
    estado: Mapped[str] = mapped_column(String(24), server_default="abierto")
    importe_observado: Mapped[Decimal | None] = mapped_column(Numeric(24, 2))
    impacto_confirmado: Mapped[Decimal | None] = mapped_column(Numeric(24, 2))
    hechos: Mapped[list[Any]] = mapped_column(JSONB, server_default=text("'[]'::jsonb"))
    hipotesis: Mapped[list[Any]] = mapped_column(JSONB, server_default=text("'[]'::jsonb"))
    falta_evidencia: Mapped[list[Any]] = mapped_column(JSONB, server_default=text("'[]'::jsonb"))
    impacto: Mapped[list[Any]] = mapped_column(JSONB, server_default=text("'[]'::jsonb"))
    propuesta: Mapped[str] = mapped_column(Text)
    prueba_cierre: Mapped[str] = mapped_column(Text)
    huella_evidencia: Mapped[str] = mapped_column(String(64))
    primera_ejecucion_id: Mapped[int | None] = mapped_column(
        BigInteger, ForeignKey("audit_runs.id", ondelete="SET NULL")
    )
    ultima_ejecucion_id: Mapped[int | None] = mapped_column(
        BigInteger, ForeignKey("audit_runs.id", ondelete="SET NULL")
    )
    responsable_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL")
    )
    vence: Mapped[date | None] = mapped_column(Date)
    # Control de concurrencia: cada cambio sube la revisión y exige la que se leyó.
    revision: Mapped[int] = mapped_column(Integer, server_default=text("1"))
    creado: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    actualizado: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )


class AuditEvidence(Base):
    """Un registro de Odoo que respalda un hallazgo. Sin datos de terceros: solo qué y cuándo."""

    __tablename__ = "audit_evidence"
    __table_args__ = (
        Index("uq_audit_evidence_registro", "finding_id", "modelo", "registro_id", unique=True),
    )

    id: Mapped[int] = mapped_column(BigInteger, Identity(always=True), primary_key=True)
    tenant_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("tenants.id", ondelete="CASCADE")
    )
    finding_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("audit_findings.id", ondelete="CASCADE")
    )
    modelo: Mapped[str] = mapped_column(String(60))
    registro_id: Mapped[int] = mapped_column(BigInteger)
    referencia: Mapped[str | None] = mapped_column(Text)
    fecha: Mapped[date | None] = mapped_column(Date)
    importe: Mapped[Decimal | None] = mapped_column(Numeric(24, 2))


class AuditFindingEvent(Base):
    """Historia de un hallazgo. Solo se añaden eventos: un disparador impide modificarlos."""

    __tablename__ = "audit_finding_events"
    __table_args__ = (
        CheckConstraint(
            "tipo IN ('detectado', 'reaparece', 'estado', 'asignacion')",
            name="ck_audit_finding_events_tipo",
        ),
        Index("ix_audit_finding_events_finding", "finding_id", "id"),
    )

    id: Mapped[int] = mapped_column(BigInteger, Identity(always=True), primary_key=True)
    tenant_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("tenants.id", ondelete="CASCADE")
    )
    finding_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("audit_findings.id", ondelete="CASCADE")
    )
    fecha: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    actor_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL")
    )
    tipo: Mapped[str] = mapped_column(String(12))
    estado_anterior: Mapped[str | None] = mapped_column(String(24))
    estado_nuevo: Mapped[str | None] = mapped_column(String(24))
    motivo: Mapped[str | None] = mapped_column(Text)
    run_id: Mapped[int | None] = mapped_column(
        BigInteger, ForeignKey("audit_runs.id", ondelete="SET NULL")
    )


MARCOS = ("pgc", "pgc_pymes", "niif")


class AuditSettings(Base):
    """Materialidad y marco contable de cada cliente para la auditoría (Sentidiño BI+)."""

    __tablename__ = "audit_settings"

    tenant_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("tenants.id", ondelete="CASCADE"), primary_key=True
    )
    # Importe por debajo del cual las reglas de resultados y bancos no abren hallazgo.
    materialidad: Mapped[Decimal] = mapped_column(Numeric(24, 2), server_default="0")
    marco: Mapped[str] = mapped_column(String(20), server_default="pgc")
    actualizado: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
    actualizado_por: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL")
    )

    __table_args__ = (
        CheckConstraint("materialidad >= 0", name="ck_audit_settings_materialidad"),
        CheckConstraint("marco IN ('pgc', 'pgc_pymes', 'niif')", name="ck_audit_settings_marco"),
    )


class ImprovementAction(Base):
    """Una acción del plan de mejora (Sentidiño BI+). Lo previsto y lo verificado van aparte."""

    __tablename__ = "improvement_actions"
    __table_args__ = (
        CheckConstraint(
            "prioridad IN ('alta', 'media', 'baja')", name="ck_improvement_actions_prioridad"
        ),
        CheckConstraint(
            "esfuerzo IN ('bajo', 'medio', 'alto')", name="ck_improvement_actions_esfuerzo"
        ),
        CheckConstraint(
            "confianza IN ('alta', 'media', 'baja')", name="ck_improvement_actions_confianza"
        ),
        CheckConstraint(
            "estado IN ('propuesta', 'aprobada', 'en_curso', 'completada', 'verificada', "
            "'descartada')",
            name="ck_improvement_actions_estado",
        ),
        CheckConstraint("mes_inicio_efecto BETWEEN 1 AND 12", name="ck_improvement_actions_mes"),
        CheckConstraint(
            "beneficio_bruto_anual >= 0 AND coste_inicial >= 0 AND coste_recurrente_anual >= 0",
            name="ck_improvement_actions_importes",
        ),
        Index("ix_improvement_actions_tenant", "tenant_id", "estado", "vence"),
        Index(
            "ix_improvement_actions_origen",
            "tenant_id",
            "origen",
            postgresql_where=text("origen IS NOT NULL"),
        ),
    )

    id: Mapped[int] = mapped_column(BigInteger, Identity(always=True), primary_key=True)
    tenant_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("tenants.id", ondelete="CASCADE")
    )
    titulo: Mapped[str] = mapped_column(String(200))
    problema: Mapped[str] = mapped_column(Text)
    hipotesis_causal: Mapped[str | None] = mapped_column(Text)
    acciones: Mapped[str] = mapped_column(Text)
    hallazgo_id: Mapped[int | None] = mapped_column(BigInteger)
    responsable_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL")
    )
    vence: Mapped[date | None] = mapped_column(Date)
    prioridad: Mapped[str] = mapped_column(String(8), server_default="media")
    esfuerzo: Mapped[str] = mapped_column(String(8), server_default="medio")
    confianza: Mapped[str] = mapped_column(String(8), server_default="media")
    beneficio_bruto_anual: Mapped[Decimal] = mapped_column(Numeric(24, 2), server_default="0")
    coste_inicial: Mapped[Decimal] = mapped_column(Numeric(24, 2), server_default="0")
    coste_recurrente_anual: Mapped[Decimal] = mapped_column(Numeric(24, 2), server_default="0")
    mes_inicio_efecto: Mapped[int] = mapped_column(SmallInteger, server_default="1")
    grupo_solape: Mapped[str | None] = mapped_column(String(60))
    # Recomendación de la que nace (`REC-…:empresa`); sin origen si se escribió a mano.
    origen: Mapped[str | None] = mapped_column(String(80))
    metrica_validacion: Mapped[str | None] = mapped_column(Text)
    limitaciones: Mapped[str | None] = mapped_column(Text)
    estado: Mapped[str] = mapped_column(String(12), server_default="propuesta")
    resultado_verificado: Mapped[Decimal | None] = mapped_column(Numeric(24, 2))
    fecha_verificacion: Mapped[date | None] = mapped_column(Date)
    revision: Mapped[int] = mapped_column(Integer, server_default="0")
    creado: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    actualizado: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )


TERRITORIOS = (
    "peninsula_baleares",
    "canarias",
    "ceuta_melilla",
    "alava",
    "bizkaia",
    "gipuzkoa",
    "navarra",
)
_TERRITORIES_SQL = ", ".join(f"'{t}'" for t in TERRITORIOS)


class TaxProfile(Base):
    """Perfil fiscal de una empresa desde una fecha. Sin indicar (NULL) nunca se supone nada."""

    __tablename__ = "tax_profiles"
    __table_args__ = (
        CheckConstraint(
            f"territorio IS NULL OR territorio IN ({_TERRITORIES_SQL})",
            name="ck_tax_profiles_territorio",
        ),
        UniqueConstraint("tenant_id", "empresa_id", "vigente_desde", name="uq_tax_profiles"),
    )

    id: Mapped[int] = mapped_column(BigInteger, Identity(always=True), primary_key=True)
    tenant_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("tenants.id", ondelete="CASCADE")
    )
    empresa_id: Mapped[int] = mapped_column(BigInteger)
    vigente_desde: Mapped[date] = mapped_column(Date)
    territorio: Mapped[str | None] = mapped_column(String(24))
    criterio_caja: Mapped[bool | None] = mapped_column(Boolean)
    sii: Mapped[bool | None] = mapped_column(Boolean)
    prorrata: Mapped[bool | None] = mapped_column(Boolean)
    actualizado: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
    actualizado_por: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL")
    )


class TaxParameterOverride(Base):
    """Ajuste manual de un parámetro fiscal por un cliente. No se borra: se anula."""

    __tablename__ = "tax_parameter_overrides"
    __table_args__ = (
        CheckConstraint(
            "vigente_hasta IS NULL OR vigente_hasta >= vigente_desde",
            name="ck_tax_parameter_overrides_vigencia",
        ),
        CheckConstraint(
            "unidad IS NULL OR unidad IN ('porcentaje', 'moneda', 'dias', 'unidades')",
            name="ck_tax_parameter_overrides_unidad",
        ),
        CheckConstraint("length(motivo) >= 10", name="ck_tax_parameter_overrides_motivo"),
        Index("ix_tax_parameter_overrides_tenant", "tenant_id", "parametro", "vigente_desde"),
    )

    id: Mapped[int] = mapped_column(BigInteger, Identity(always=True), primary_key=True)
    tenant_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("tenants.id", ondelete="CASCADE")
    )
    parametro: Mapped[str] = mapped_column(String(80))
    empresa_id: Mapped[int | None] = mapped_column(BigInteger)
    nombre: Mapped[str | None] = mapped_column(String(200))
    unidad: Mapped[str | None] = mapped_column(String(20))
    valor: Mapped[Decimal] = mapped_column(Numeric(24, 6))
    vigente_desde: Mapped[date] = mapped_column(Date)
    vigente_hasta: Mapped[date | None] = mapped_column(Date)
    motivo: Mapped[str] = mapped_column(Text)
    creado_por: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL")
    )
    creado: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    anulado: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    anulado_por: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL")
    )


class TaxDeclaration(Base):
    """Declaración tributaria presentada. No se edita ni se borra: se anula con motivo."""

    __tablename__ = "tax_declarations"
    __table_args__ = (
        CheckConstraint(
            "tipo IN ('original', 'sustitutiva', 'complementaria')", name="ck_tax_declarations_tipo"
        ),
        CheckConstraint(
            "alcance IN ('completa', 'incremental')", name="ck_tax_declarations_alcance"
        ),
        CheckConstraint(
            "alcance = 'completa' OR tipo = 'complementaria'",
            name="ck_tax_declarations_incremental",
        ),
        CheckConstraint("origen IN ('manual', 'documento')", name="ck_tax_declarations_origen"),
        CheckConstraint(
            "anulado IS NULL OR length(motivo_anulacion) >= 10", name="ck_tax_declarations_motivo"
        ),
        Index(
            "ix_tax_declarations_periodo",
            "tenant_id",
            "empresa_id",
            "modelo",
            "ejercicio",
            "periodo",
        ),
    )

    id: Mapped[int] = mapped_column(BigInteger, Identity(always=True), primary_key=True)
    tenant_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("tenants.id", ondelete="CASCADE")
    )
    empresa_id: Mapped[int] = mapped_column(BigInteger)
    modelo: Mapped[str] = mapped_column(String(4))
    ejercicio: Mapped[int] = mapped_column(Integer)
    periodo: Mapped[str] = mapped_column(String(2))
    tipo: Mapped[str] = mapped_column(String(14))
    alcance: Mapped[str] = mapped_column(String(12), server_default="completa")
    fecha_presentacion: Mapped[date] = mapped_column(Date)
    justificante: Mapped[str | None] = mapped_column(String(40))
    version_formulario: Mapped[str | None] = mapped_column(String(40))
    origen: Mapped[str] = mapped_column(String(12), server_default="manual")
    notas: Mapped[str | None] = mapped_column(Text)
    creado_por: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL")
    )
    creado: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    anulado: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    anulado_por: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL")
    )
    motivo_anulacion: Mapped[str | None] = mapped_column(Text)


class TaxDeclarationBox(Base):
    """Casilla de una declaración: el importe tal como se presentó."""

    __tablename__ = "tax_declaration_boxes"

    tenant_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("tenants.id", ondelete="CASCADE")
    )
    declaracion_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("tax_declarations.id", ondelete="CASCADE"), primary_key=True
    )
    casilla: Mapped[str] = mapped_column(String(12), primary_key=True)
    importe: Mapped[Decimal] = mapped_column(Numeric(24, 2))


class TaxBoxMap(Base):
    """Qué casillas de un modelo suman un concepto. La indica el cliente: depende del formulario."""

    __tablename__ = "tax_box_map"
    __table_args__ = (
        CheckConstraint("jsonb_array_length(casillas) > 0", name="ck_tax_box_map_casillas"),
        CheckConstraint(
            "cuentas IS NULL OR jsonb_array_length(cuentas) > 0", name="ck_tax_box_map_cuentas"
        ),
        UniqueConstraint("tenant_id", "modelo", "concepto", "vigente_desde", name="uq_tax_box_map"),
    )

    id: Mapped[int] = mapped_column(BigInteger, Identity(always=True), primary_key=True)
    tenant_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("tenants.id", ondelete="CASCADE")
    )
    modelo: Mapped[str] = mapped_column(String(4))
    concepto: Mapped[str] = mapped_column(String(30))
    casillas: Mapped[list[str]] = mapped_column(JSONB)
    # Prefijos de las cuentas del libro que se concilian; NULL si el control las fija (303: 477).
    cuentas: Mapped[list[str] | None] = mapped_column(JSONB)
    vigente_desde: Mapped[date] = mapped_column(Date)
    actualizado: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
    actualizado_por: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL")
    )


class TaxAdjustment(Base):
    """Ajuste de la base o pago a cuenta del impuesto sobre sociedades, con su soporte."""

    __tablename__ = "tax_adjustments"
    __table_args__ = (
        CheckConstraint("tipo IN ('ajuste_base', 'pago_a_cuenta')", name="ck_tax_adjustments_tipo"),
        CheckConstraint(
            "tipo <> 'pago_a_cuenta' OR importe > 0", name="ck_tax_adjustments_pago_positivo"
        ),
        CheckConstraint("importe <> 0", name="ck_tax_adjustments_importe"),
        CheckConstraint("length(soporte) >= 10", name="ck_tax_adjustments_soporte"),
        CheckConstraint(
            "anulado IS NULL OR length(motivo_anulacion) >= 10", name="ck_tax_adjustments_motivo"
        ),
        Index("ix_tax_adjustments_periodo", "tenant_id", "empresa_id", "ejercicio"),
    )

    id: Mapped[int] = mapped_column(BigInteger, Identity(always=True), primary_key=True)
    tenant_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("tenants.id", ondelete="CASCADE")
    )
    empresa_id: Mapped[int] = mapped_column(BigInteger)
    ejercicio: Mapped[int] = mapped_column(Integer)
    tipo: Mapped[str] = mapped_column(String(14))
    concepto: Mapped[str] = mapped_column(String(200))
    importe: Mapped[Decimal] = mapped_column(Numeric(24, 2))
    soporte: Mapped[str] = mapped_column(Text)
    creado_por: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL")
    )
    creado: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    anulado: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    anulado_por: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL")
    )
    motivo_anulacion: Mapped[str | None] = mapped_column(Text)


class TaxDebtEvent(Base):
    """Pago, compensación, aplazamiento o ajuste de la deuda de una declaración (se anula)."""

    __tablename__ = "tax_debt_events"
    __table_args__ = (
        CheckConstraint(
            "tipo IN ('pago', 'compensacion', 'aplazamiento', 'ajuste')",
            name="ck_tax_debt_events_tipo",
        ),
        CheckConstraint("estado IN ('acreditado', 'pendiente')", name="ck_tax_debt_events_estado"),
        CheckConstraint("importe <> 0", name="ck_tax_debt_events_importe"),
        CheckConstraint(
            "tipo = 'ajuste' OR importe > 0", name="ck_tax_debt_events_importe_positivo"
        ),
        CheckConstraint(
            "tipo <> 'aplazamiento' OR (vence_nuevo IS NOT NULL AND estado = 'acreditado')",
            name="ck_tax_debt_events_aplazamiento",
        ),
        CheckConstraint("length(referencia) >= 3", name="ck_tax_debt_events_referencia"),
        CheckConstraint("length(evidencia) >= 10", name="ck_tax_debt_events_evidencia"),
        CheckConstraint(
            "anulado IS NULL OR length(motivo_anulacion) >= 10", name="ck_tax_debt_events_motivo"
        ),
        Index(
            "ix_tax_debt_events_periodo",
            "tenant_id",
            "empresa_id",
            "modelo",
            "ejercicio",
            "periodo",
        ),
    )

    id: Mapped[int] = mapped_column(BigInteger, Identity(always=True), primary_key=True)
    tenant_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("tenants.id", ondelete="CASCADE")
    )
    empresa_id: Mapped[int] = mapped_column(BigInteger)
    modelo: Mapped[str] = mapped_column(String(4))
    ejercicio: Mapped[int] = mapped_column(Integer)
    periodo: Mapped[str] = mapped_column(String(2))
    tipo: Mapped[str] = mapped_column(String(14))
    fecha: Mapped[date] = mapped_column(Date)
    importe: Mapped[Decimal] = mapped_column(Numeric(24, 2))
    referencia: Mapped[str] = mapped_column(String(60))
    evidencia: Mapped[str] = mapped_column(Text)
    estado: Mapped[str] = mapped_column(String(12), server_default="acreditado")
    vence_nuevo: Mapped[date | None] = mapped_column(Date)
    apunte_banco_id: Mapped[int | None] = mapped_column(BigInteger)
    creado_por: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL")
    )
    creado: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    anulado: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    anulado_por: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL")
    )
    motivo_anulacion: Mapped[str | None] = mapped_column(Text)


class TaxRule(Base):
    """Regla normativa versionada. Solo `verified`, con revisor y fecha, activa cálculo jurídico."""

    __tablename__ = "tax_rules"
    __table_args__ = (
        CheckConstraint(f"jurisdiction IN ({_TERRITORIES_SQL})", name="ck_tax_rules_jurisdiction"),
        CheckConstraint(
            "tax IN ('iva', 'is', 'retenciones', 'irpf', 'otros')", name="ck_tax_rules_tax"
        ),
        CheckConstraint("status IN ('draft', 'verified', 'retired')", name="ck_tax_rules_status"),
        CheckConstraint("version >= 1", name="ck_tax_rules_version"),
        CheckConstraint(
            "effective_to IS NULL OR effective_from IS NULL OR effective_to >= effective_from",
            name="ck_tax_rules_vigencia",
        ),
        CheckConstraint(
            "status <> 'verified' OR (legal_basis IS NOT NULL AND official_url IS NOT NULL "
            "AND article IS NOT NULL AND effective_from IS NOT NULL AND reviewer IS NOT NULL "
            "AND approved_at IS NOT NULL)",
            name="ck_tax_rules_verificada_completa",
        ),
        Index("uq_tax_rules_version", "tenant_id", "rule_id", "version", unique=True),
    )

    id: Mapped[int] = mapped_column(BigInteger, Identity(always=True), primary_key=True)
    tenant_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("tenants.id", ondelete="CASCADE")
    )
    rule_id: Mapped[str] = mapped_column(String(40))
    version: Mapped[int] = mapped_column(Integer)
    jurisdiction: Mapped[str] = mapped_column(String(24))
    tax: Mapped[str] = mapped_column(String(16))
    legal_basis: Mapped[str | None] = mapped_column(Text)
    official_url: Mapped[str | None] = mapped_column(Text)
    article: Mapped[str | None] = mapped_column(Text)
    publication_date: Mapped[date | None] = mapped_column(Date)
    effective_from: Mapped[date | None] = mapped_column(Date)
    effective_to: Mapped[date | None] = mapped_column(Date)
    entity_conditions: Mapped[str | None] = mapped_column(Text)
    exceptions: Mapped[str | None] = mapped_column(Text)
    transition_rules: Mapped[str | None] = mapped_column(Text)
    evidence_requirements: Mapped[str | None] = mapped_column(Text)
    reviewer: Mapped[str | None] = mapped_column(String(200))
    approved_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    approved_by: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL")
    )
    status: Mapped[str] = mapped_column(String(10), server_default="draft")
    creado: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    actualizado: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )


class ScenarioBase(Base):
    """Base congelada de una empresa a una fecha de corte. Inmutable (disparador en la base)."""

    __tablename__ = "scenario_bases"
    __table_args__ = (
        CheckConstraint("length(trim(nombre)) >= 3", name="ck_scenario_bases_nombre"),
        Index("ix_scenario_bases_empresa", "tenant_id", "empresa_id"),
    )

    id: Mapped[int] = mapped_column(BigInteger, Identity(always=True), primary_key=True)
    tenant_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("tenants.id", ondelete="CASCADE")
    )
    empresa_id: Mapped[int] = mapped_column(BigInteger)
    nombre: Mapped[str] = mapped_column(String(120))
    corte: Mapped[date] = mapped_column(Date)
    moneda: Mapped[str | None] = mapped_column(String(3))
    datos: Mapped[dict[str, Any]] = mapped_column(JSONB)
    hash: Mapped[str] = mapped_column(String(64))
    creado_por: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL")
    )
    creado: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class Scenario(Base):
    """Escenario de usuario sobre una base: nunca cambia los datos reales."""

    __tablename__ = "scenarios"
    __table_args__ = (
        CheckConstraint("length(trim(nombre)) >= 3", name="ck_scenarios_nombre"),
        Index("ix_scenarios_base", "tenant_id", "base_id"),
    )

    id: Mapped[int] = mapped_column(BigInteger, Identity(always=True), primary_key=True)
    tenant_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("tenants.id", ondelete="CASCADE")
    )
    base_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("scenario_bases.id", ondelete="CASCADE")
    )
    nombre: Mapped[str] = mapped_column(String(120))
    creado_por: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL")
    )
    creado: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class ScenarioVersion(Base):
    """Versión de un escenario: supuestos, hash de las entradas y resultados calculados."""

    __tablename__ = "scenario_versions"
    __table_args__ = (
        UniqueConstraint("scenario_id", "version", name="uq_scenario_versions_version"),
        CheckConstraint("version >= 1", name="ck_scenario_versions_version"),
        CheckConstraint("horizonte BETWEEN 1 AND 60", name="ck_scenario_versions_horizonte"),
        CheckConstraint(
            "motivo IS NULL OR length(trim(motivo)) >= 3", name="ck_scenario_versions_motivo"
        ),
    )

    id: Mapped[int] = mapped_column(BigInteger, Identity(always=True), primary_key=True)
    tenant_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("tenants.id", ondelete="CASCADE")
    )
    scenario_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("scenarios.id", ondelete="CASCADE")
    )
    version: Mapped[int] = mapped_column(Integer)
    supuestos: Mapped[dict[str, Any]] = mapped_column(JSONB)
    hash_inputs: Mapped[str] = mapped_column(String(64))
    modelo_version: Mapped[str] = mapped_column(String(20))
    horizonte: Mapped[int] = mapped_column(Integer)
    resultados: Mapped[dict[str, Any]] = mapped_column(JSONB)
    motivo: Mapped[str | None] = mapped_column(Text)
    calculado: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    creado_por: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL")
    )


SIM_SECTORS = "('comercio', 'distribucion', 'fabricacion', 'servicios')"


class SimSettings(Base):
    """Ajustes del Simulador de gestión por cliente (docs/simulador/00-diseno.md, sección 8)."""

    __tablename__ = "sim_settings"
    __table_args__ = (
        CheckConstraint("horizonte BETWEEN 1 AND 36", name="ck_sim_settings_horizonte"),
        CheckConstraint(
            "mes_inicio IS NULL OR mes_inicio BETWEEN 1 AND 12", name="ck_sim_settings_mes"
        ),
        CheckConstraint(
            f"sector IS NULL OR sector IN {SIM_SECTORS}", name="ck_sim_settings_sector"
        ),
        CheckConstraint("max_escenarios BETWEEN 1 AND 50", name="ck_sim_settings_max_escenarios"),
    )

    tenant_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("tenants.id", ondelete="CASCADE"), primary_key=True
    )
    horizonte: Mapped[int] = mapped_column(SmallInteger, server_default=text("12"))
    # NULL: enero del año siguiente.
    mes_inicio: Mapped[int | None] = mapped_column(SmallInteger)
    sector: Mapped[str | None] = mapped_column(String(20))
    compartir_por_defecto: Mapped[bool] = mapped_column(Boolean, server_default=text("false"))
    ayuda_claude: Mapped[bool] = mapped_column(Boolean, server_default=text("true"))
    max_escenarios: Mapped[int] = mapped_column(SmallInteger, server_default=text("20"))
    actualizado: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
    actualizado_por: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL")
    )


class SimPlan(Base):
    """Plan del simulador: cabecera. Privado de quien lo crea salvo que lo comparta. Nunca escribe
    en Odoo: lo que se teclea vive solo en la app."""

    __tablename__ = "sim_plans"
    __table_args__ = (
        CheckConstraint("anio BETWEEN 2000 AND 2100", name="ck_sim_plans_anio"),
        CheckConstraint("mes_inicio BETWEEN 1 AND 12", name="ck_sim_plans_mes"),
        CheckConstraint("horizonte BETWEEN 1 AND 36", name="ck_sim_plans_horizonte"),
        CheckConstraint("origen IN ('odoo', 'cero')", name="ck_sim_plans_origen"),
        CheckConstraint(
            "estado IN ('borrador', 'listo', 'presupuesto')", name="ck_sim_plans_estado"
        ),
        CheckConstraint("origen = 'cero' OR empresa IS NOT NULL", name="ck_sim_plans_empresa_odoo"),
        Index("ix_sim_plans_tenant", "tenant_id", "updated_at"),
    )

    id: Mapped[int] = mapped_column(BigInteger, Identity(always=True), primary_key=True)
    tenant_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("tenants.id", ondelete="CASCADE")
    )
    owner_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL")
    )
    nombre: Mapped[str] = mapped_column(String(120))
    empresa: Mapped[int | None] = mapped_column(Integer)
    anio: Mapped[int] = mapped_column(SmallInteger)
    mes_inicio: Mapped[int] = mapped_column(SmallInteger)
    horizonte: Mapped[int] = mapped_column(SmallInteger)
    origen: Mapped[str] = mapped_column(String(10))
    estado: Mapped[str] = mapped_column(String(12), server_default="borrador")
    compartido: Mapped[bool] = mapped_column(Boolean, server_default=text("false"))
    revision: Mapped[int] = mapped_column(Integer, server_default=text("0"))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class SimPlanContent(Base):
    """Contenido de un plan del simulador: lo que rellena el asistente y el origen de cada valor.

    Los importes viajan y se guardan como texto decimal dentro del JSON; el motor lo valida entero
    con el modelo del simulador en cada escritura.
    """

    __tablename__ = "sim_plan_contents"
    __table_args__ = (Index("ix_sim_plan_contents_tenant", "tenant_id"),)

    plan_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("sim_plans.id", ondelete="CASCADE"), primary_key=True
    )
    tenant_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("tenants.id", ondelete="CASCADE")
    )
    contenido: Mapped[dict[str, Any]] = mapped_column(JSONB)
    origenes: Mapped[dict[str, Any]] = mapped_column(JSONB, server_default=text("'{}'::jsonb"))
    pasos: Mapped[list[Any]] = mapped_column(JSONB, server_default=text("'[]'::jsonb"))
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    updated_by: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL")
    )


class SimScenario(Base):
    """Escenario guardado de un plan del simulador.

    Unas palancas con nombre, la huella de las entradas con que se guardó y el resumen de lo que
    dio. Las palancas se validan enteras con el modelo del simulador y sus importes viajan como
    texto decimal.
    """

    __tablename__ = "sim_scenarios"
    __table_args__ = (
        CheckConstraint("char_length(btrim(nombre)) >= 1", name="ck_sim_scenarios_nombre"),
        Index("ix_sim_scenarios_plan", "tenant_id", "plan_id", "id"),
        Index("uq_sim_scenarios_nombre", "plan_id", text("lower(nombre)"), unique=True),
    )

    id: Mapped[int] = mapped_column(BigInteger, Identity(always=True), primary_key=True)
    tenant_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("tenants.id", ondelete="CASCADE")
    )
    plan_id: Mapped[int] = mapped_column(BigInteger, ForeignKey("sim_plans.id", ondelete="CASCADE"))
    created_by: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL")
    )
    nombre: Mapped[str] = mapped_column(String(80))
    palancas: Mapped[dict[str, Any]] = mapped_column(JSONB)
    huella: Mapped[str] = mapped_column(String(64))
    resultado: Mapped[dict[str, Any]] = mapped_column(JSONB)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class SimBudget(Base):
    """Presupuesto aprobado: copia congelada de un plan del simulador.

    El plan tal como estaba y lo que simulaba mes a mes, con los importes como texto decimal. Las
    desviaciones se miden contra esta copia, nunca contra el plan ni contra una simulación nueva.
    """

    __tablename__ = "sim_budgets"
    __table_args__ = (
        CheckConstraint("mes_inicio BETWEEN 1 AND 12", name="ck_sim_budgets_mes"),
        CheckConstraint("horizonte BETWEEN 1 AND 36", name="ck_sim_budgets_horizonte"),
        Index("ix_sim_budgets_empresa", "tenant_id", "empresa", "anio"),
    )

    id: Mapped[int] = mapped_column(BigInteger, Identity(always=True), primary_key=True)
    tenant_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("tenants.id", ondelete="CASCADE")
    )
    plan_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("sim_plans.id", ondelete="CASCADE"), unique=True
    )
    approved_by: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL")
    )
    approved_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
    empresa: Mapped[int] = mapped_column(Integer)
    anio: Mapped[int] = mapped_column(Integer)
    mes_inicio: Mapped[int] = mapped_column(Integer)
    horizonte: Mapped[int] = mapped_column(Integer)
    plan: Mapped[dict[str, Any]] = mapped_column(JSONB)
    resultado: Mapped[dict[str, Any]] = mapped_column(JSONB)
    huella: Mapped[str] = mapped_column(String(64))


class SimPlanEvent(Base):
    """Registro de cambios de un plan del simulador."""

    __tablename__ = "sim_plan_events"
    __table_args__ = (Index("ix_sim_plan_events_plan", "plan_id", "id"),)

    id: Mapped[int] = mapped_column(BigInteger, Identity(always=True), primary_key=True)
    tenant_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("tenants.id", ondelete="CASCADE")
    )
    plan_id: Mapped[int] = mapped_column(BigInteger, ForeignKey("sim_plans.id", ondelete="CASCADE"))
    user_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL")
    )
    accion: Mapped[str] = mapped_column(String(40))
    detalle: Mapped[dict[str, Any]] = mapped_column(JSONB, server_default=text("'{}'::jsonb"))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class ProjectBudget(Base):
    """Presupuesto propio de un proyecto (PRO-3): cada cambio es una versión nueva, nunca se pisa.

    Importes sin impuestos en euros (`NUMERIC`). Lo que vale es la última versión; las anteriores
    quedan para ver cómo ha cambiado el presupuesto. Sustituye al presupuesto derivado de Odoo.
    """

    __tablename__ = "project_budgets"
    __table_args__ = (
        UniqueConstraint("tenant_id", "project_key", "version", name="uq_project_budgets_version"),
        CheckConstraint(
            "ingresos >= 0 AND personal >= 0 AND compras >= 0 AND otros >= 0",
            name="ck_project_budgets_importes",
        ),
        Index("ix_project_budgets_proyecto", "tenant_id", "project_key"),
    )

    id: Mapped[int] = mapped_column(BigInteger, Identity(always=True), primary_key=True)
    tenant_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("tenants.id", ondelete="CASCADE")
    )
    project_key: Mapped[str] = mapped_column(String(20))
    version: Mapped[int] = mapped_column(Integer)
    created_by: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL")
    )
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    ingresos: Mapped[Decimal] = mapped_column(Numeric(18, 2))
    personal: Mapped[Decimal] = mapped_column(Numeric(18, 2))
    compras: Mapped[Decimal] = mapped_column(Numeric(18, 2))
    otros: Mapped[Decimal] = mapped_column(Numeric(18, 2))
    horas: Mapped[Decimal | None] = mapped_column(Numeric(12, 2))
    motivo: Mapped[str | None] = mapped_column(String(500))


class ProjectSettings(Base):
    """Umbrales de alerta de los proyectos de un cliente (PRO-4). Sin fila valen los iniciales."""

    __tablename__ = "project_settings"
    __table_args__ = (
        CheckConstraint("margen_minimo_pct BETWEEN 0 AND 100", name="ck_project_settings_margen"),
        CheckConstraint("retraso_dias BETWEEN 0 AND 365", name="ck_project_settings_retraso"),
        CheckConstraint("sobrecoste_pct BETWEEN 0 AND 500", name="ck_project_settings_sobrecoste"),
    )

    tenant_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("tenants.id", ondelete="CASCADE"), primary_key=True
    )
    margen_minimo_pct: Mapped[Decimal] = mapped_column(Numeric(5, 2))
    retraso_dias: Mapped[int] = mapped_column(Integer)
    sobrecoste_pct: Mapped[Decimal] = mapped_column(Numeric(5, 2))
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    updated_by: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL")
    )


class Af2Run(Base):
    """Una ejecución de una plantilla de «Análisis financiero II» con su paquete de resultados.

    Solo crece (un trigger impide modificar una fila): la narración, la gráfica y el panel citan
    hechos de una ejecución concreta, así que no puede cambiar después. El identificador es un
    UUID para que no se pueda adivinar el de otra ejecución.
    """

    __tablename__ = "af2_runs"
    __table_args__ = (
        CheckConstraint("estado IN ('ok', 'partial', 'missing')", name="ck_af2_runs_estado"),
        CheckConstraint("length(huella) = 64", name="ck_af2_runs_huella"),
        Index("ix_af2_runs_plantilla", "tenant_id", "empresa_id", "plantilla", "created_at"),
    )

    id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), primary_key=True, server_default=text("gen_random_uuid()")
    )
    tenant_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("tenants.id", ondelete="CASCADE")
    )
    # Empresa de Odoo. Una ejecución es siempre de una sola empresa.
    empresa_id: Mapped[int] = mapped_column(BigInteger)
    plantilla: Mapped[str] = mapped_column(String(60))
    version_plantilla: Mapped[str] = mapped_column(String(20))
    parametros: Mapped[dict[str, Any]] = mapped_column(JSONB)
    corte: Mapped[date] = mapped_column(Date)
    supuestos_version: Mapped[str | None] = mapped_column(String(100))
    estado: Mapped[str] = mapped_column(String(10))
    # Códigos de las limitaciones del paquete, para filtrar sin abrirlo.
    codigos: Mapped[list[str]] = mapped_column(JSONB)
    paquete: Mapped[dict[str, Any]] = mapped_column(JSONB)
    huella: Mapped[str] = mapped_column(String(64))
    user_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL")
    )
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class Af2Claim(Base):
    """Una frase material de la explicación de una ejecución, con las referencias que la respaldan.

    Solo crece (un trigger impide modificar una fila). Una explicación son varias filas con el mismo
    `narracion`; la última por `created_at` es la vigente. El texto ya lleva sus cifras resueltas.
    """

    __tablename__ = "af2_claims"
    __table_args__ = (
        CheckConstraint(
            "seccion IN ('answer', 'fact', 'hypothesis', 'action', 'limit', 'chart', 'follow_up')",
            name="ck_af2_claims_seccion",
        ),
        CheckConstraint(
            "tipo IN ('observado', 'declarado', 'estimado', 'hipotesis')", name="ck_af2_claims_tipo"
        ),
        CheckConstraint(
            "veredicto IN ('pass', 'revise', 'insufficient')", name="ck_af2_claims_veredicto"
        ),
        CheckConstraint("estado IN ('ok', 'partial', 'missing')", name="ck_af2_claims_estado"),
        CheckConstraint("fuente IN ('ia', 'plantilla')", name="ck_af2_claims_fuente"),
        Index("ix_af2_claims_run", "tenant_id", "run_id", "created_at"),
    )

    id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), primary_key=True, server_default=text("gen_random_uuid()")
    )
    tenant_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("tenants.id", ondelete="CASCADE")
    )
    run_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("af2_runs.id", ondelete="CASCADE")
    )
    narracion: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True))
    orden: Mapped[int] = mapped_column(Integer)
    seccion: Mapped[str] = mapped_column(String(12))
    tipo: Mapped[str] = mapped_column(String(12))
    texto: Mapped[str] = mapped_column(Text)
    fact_ids: Mapped[list[str]] = mapped_column(JSONB)
    evidence_ids: Mapped[list[str]] = mapped_column(JSONB)
    veredicto: Mapped[str] = mapped_column(String(12))
    motivo: Mapped[str | None] = mapped_column(Text)
    estado: Mapped[str] = mapped_column(String(10))
    grafica: Mapped[str | None] = mapped_column(String(60))
    # De dónde sale el texto: la IA verificada o la plantilla sin IA, y el aviso que lo acompaña.
    fuente: Mapped[str] = mapped_column(String(10))
    aviso: Mapped[str | None] = mapped_column(Text)
    user_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL")
    )
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class Af2Statement(Base):
    """Lo que la persona dice en la conversación de un análisis (AF2-07).

    Solo crece: una corrección es otra fila. Nunca sustituye al dato de Odoo: es material para una
    simulación en copia (AF2-08). `alcance` dice si vale solo para esta conversación o si se propone
    guardarla para revisiones futuras (memoria, AF2-15).
    """

    __tablename__ = "af2_statements"
    __table_args__ = (
        CheckConstraint("unidad IN ('moneda', 'dias', 'fecha')", name="ck_af2_statements_unidad"),
        CheckConstraint(
            "alcance IN ('conversacion', 'propuesta_memoria')", name="ck_af2_statements_alcance"
        ),
        CheckConstraint("magnitud IS NULL OR magnitud >= 0", name="ck_af2_statements_magnitud"),
        Index("ix_af2_statements_run", "tenant_id", "run_id", "created_at"),
    )

    id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), primary_key=True, server_default=text("gen_random_uuid()")
    )
    tenant_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("tenants.id", ondelete="CASCADE")
    )
    run_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("af2_runs.id", ondelete="CASCADE")
    )
    user_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL")
    )
    texto: Mapped[str] = mapped_column(Text)
    magnitud: Mapped[Decimal | None] = mapped_column(Numeric(16, 2))
    unidad: Mapped[str | None] = mapped_column(String(10))
    fecha_referida: Mapped[date | None] = mapped_column(Date)
    alcance: Mapped[str] = mapped_column(String(20))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class Af2ForecastIssue(Base):
    """Una previsión tal como se emitió un día: lo que se esperaba con lo que entonces se sabía.

    Solo crece. Al vencer cada periodo se compara con el real para medir el acierto (error medio
    y sesgo) sin reescribir la historia. `empresa_id` vacío: la previsión sumaba todas las empresas.
    """

    __tablename__ = "af2_forecast_issues"
    __table_args__ = (
        CheckConstraint("kind IN ('serie', 'tesoreria')", name="ck_af2_forecast_issues_kind"),
        CheckConstraint("grano IN ('semana', 'mes')", name="ck_af2_forecast_issues_grano"),
        CheckConstraint("length(huella) = 64", name="ck_af2_forecast_issues_huella"),
        Index("ix_af2_forecast_issues_serie", "tenant_id", "kind", "key", "corte"),
    )

    id: Mapped[int] = mapped_column(BigInteger, Identity(), primary_key=True)
    tenant_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("tenants.id", ondelete="CASCADE")
    )
    empresa_id: Mapped[int | None] = mapped_column(BigInteger)
    kind: Mapped[str] = mapped_column(String(20))  # serie | tesoreria
    key: Mapped[str] = mapped_column(String(100))
    escenario: Mapped[str | None] = mapped_column(String(40))
    # Fecha de emisión: lo que se sabía ese día.
    corte: Mapped[date] = mapped_column(Date)
    grano: Mapped[str] = mapped_column(String(10))
    horizonte: Mapped[int] = mapped_column(SmallInteger)
    metodo: Mapped[str | None] = mapped_column(String(60))
    # [{"periodo": "2027-01-31", "valor": "1234.56"}]: importes como cadenas.
    puntos: Mapped[list[dict[str, Any]]] = mapped_column(JSONB)
    detalle: Mapped[dict[str, Any]] = mapped_column(JSONB, server_default=text("'{}'::jsonb"))
    huella: Mapped[str] = mapped_column(String(64))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class Af2LiquidityItem(Base):
    """Dato de liquidez que Odoo no tiene: reserva operativa, línea de crédito o caja restringida.

    Lo introduce la administración del cliente, por empresa y con vigencia: una ejecución usa lo
    vigente en sus fechas. No se borra: se retira, para poder reproducir lo que se calculó antes.
    """

    __tablename__ = "af2_liquidity_items"
    __table_args__ = (
        CheckConstraint(
            "tipo IN ('reserva', 'linea', 'restringida')", name="ck_af2_liquidity_items_tipo"
        ),
        CheckConstraint("importe >= 0", name="ck_af2_liquidity_items_importe"),
        CheckConstraint(
            "dispuesto IS NULL OR (tipo = 'linea' AND dispuesto >= 0 AND dispuesto <= importe)",
            name="ck_af2_liquidity_items_dispuesto",
        ),
        CheckConstraint(
            "vigente_hasta IS NULL OR vigente_hasta >= vigente_desde",
            name="ck_af2_liquidity_items_vigencia",
        ),
        Index("ix_af2_liquidity_items_empresa", "tenant_id", "empresa_id", "tipo"),
    )

    id: Mapped[int] = mapped_column(BigInteger, Identity(), primary_key=True)
    tenant_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("tenants.id", ondelete="CASCADE")
    )
    empresa_id: Mapped[int] = mapped_column(BigInteger)
    tipo: Mapped[str] = mapped_column(String(20))
    nombre: Mapped[str] = mapped_column(String(120))
    # Reserva: caja mínima a conservar. Línea: límite comprometido. Restringida: caja no utilizable.
    importe: Mapped[Decimal] = mapped_column(Numeric(24, 2))
    # Solo en una línea: lo ya dispuesto. Lo disponible es el límite menos lo dispuesto.
    dispuesto: Mapped[Decimal | None] = mapped_column(Numeric(24, 2))
    # Solo en una línea: comprometida y desembolsable. Si no, no cuenta como liquidez.
    elegible: Mapped[bool] = mapped_column(Boolean, server_default=text("true"))
    vigente_desde: Mapped[date] = mapped_column(Date)
    vigente_hasta: Mapped[date | None] = mapped_column(Date)
    nota: Mapped[str | None] = mapped_column(String(300))
    created_by: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL")
    )
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    retirado_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    retirado_por: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL")
    )


class Af2AssumptionSet(Base):
    """Conjunto de supuestos de un escenario de «Análisis financiero II», con versión.

    Solo crece: editar un conjunto es guardar otra versión que apunta a la anterior. Así una
    ejecución o una consulta fijada siempre saben con qué supuestos se calcularon.
    """

    __tablename__ = "af2_assumption_sets"
    __table_args__ = (
        CheckConstraint("version >= 1", name="ck_af2_assumption_sets_version"),
        Index("ix_af2_assumption_sets_empresa", "tenant_id", "empresa_id", "id"),
    )

    id: Mapped[int] = mapped_column(BigInteger, Identity(), primary_key=True)
    tenant_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("tenants.id", ondelete="CASCADE")
    )
    empresa_id: Mapped[int] = mapped_column(BigInteger)
    nombre: Mapped[str] = mapped_column(String(120))
    version: Mapped[int] = mapped_column(Integer)
    # Versión de la que sale esta. Vacío en la primera.
    origen_id: Mapped[int | None] = mapped_column(BigInteger)
    # [{"tipo": "mover", "clave": "factura:123", "a_fecha": "2027-03-21", "importe": "60000.00"}]
    supuestos: Mapped[list[dict[str, Any]]] = mapped_column(JSONB)
    user_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL")
    )
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class Af2PinnedQuery(Base):
    """Consulta de «Análisis financiero II» fijada en el panel de un usuario.

    Guarda la definición (qué plantilla, qué empresa, qué corte y qué supuestos), validada contra
    `consulta_fija.schema.json`; nunca cifras, SQL ni texto del modelo. El resultado vive aparte,
    en la última ejecución (`ultimo_run_id`), y se rehace sin IA al actualizar.
    """

    __tablename__ = "af2_pinned_queries"
    __table_args__ = (
        UniqueConstraint(
            "tenant_id", "user_id", "clave_idempotencia", name="uq_af2_pinned_queries_clave"
        ),
        CheckConstraint("length(huella) = 64", name="ck_af2_pinned_queries_huella"),
        CheckConstraint("revision >= 1", name="ck_af2_pinned_queries_revision"),
        Index("ix_af2_pinned_queries_usuario", "tenant_id", "user_id", "orden"),
    )

    id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), primary_key=True, server_default=text("gen_random_uuid()")
    )
    tenant_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("tenants.id", ondelete="CASCADE")
    )
    user_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE")
    )
    # La empresa queda fijada: el panel no cambia de empresa con el selector de la cabecera.
    empresa_id: Mapped[int] = mapped_column(BigInteger)
    plantilla: Mapped[str] = mapped_column(String(60))
    titulo: Mapped[str] = mapped_column(String(140))
    definicion: Mapped[dict[str, Any]] = mapped_column(JSONB)
    huella: Mapped[str] = mapped_column(String(64))
    # Sube con cada edición: quien edita dice sobre qué revisión, para detectar conflictos.
    revision: Mapped[int] = mapped_column(Integer, server_default="1")
    # Repetir el mismo clic devuelve la misma tarjeta, no otra.
    clave_idempotencia: Mapped[str] = mapped_column(String(80))
    ultimo_run_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("af2_runs.id", ondelete="SET NULL")
    )
    orden: Mapped[int] = mapped_column(Integer, server_default="0")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
