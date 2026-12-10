"""Ejecutar una plantilla y guardar su paquete de resultados; leer una ejecución ya hecha.

El motor resuelve aquí lo que no puede decidir ni la IA ni el navegador: la empresa (una sola),
su moneda, la fecha de corte y el estado de los datos. Después llama al cálculo de la plantilla
y guarda el paquete tal cual: una ejecución no se modifica.
"""

import uuid
from datetime import date, datetime
from typing import Any
from zoneinfo import ZoneInfo

from pydantic import ValidationError
from sqlalchemy import select, text
from sqlalchemy.orm import Session

from engine.af2.paquete import Limit, Result, body, fingerprint, status_of
from engine.af2.plantillas import Context, Template, registry
from engine.db import limit_statement_time
from engine.models import Af2Run

MADRID = ZoneInfo("Europe/Madrid")


class RunError(ValueError):
    """Petición que no se puede atender. `status` es el código HTTP que le corresponde."""

    def __init__(self, message: str, status: int = 422) -> None:
        super().__init__(message)
        self.status = status


def find_template(template_id: str) -> Template:
    template = registry().get(template_id)
    if template is None:
        raise RunError("Plantilla desconocida.", 404)
    return template


def _company(db: Session, tenant: uuid.UUID, empresa: int) -> tuple[str, str]:
    row = db.execute(
        text(
            "SELECT nombre, moneda FROM mart.dim_empresa WHERE tenant_id = :t AND empresa_id = :e"
        ),
        {"t": tenant, "e": empresa},
    ).one_or_none()
    if row is None:
        raise RunError("Esa empresa no existe en la copia de Odoo de este cliente.", 404)
    return row[0] or f"Empresa {empresa}", row[1] or "EUR"


def _data_state(db: Session, tenant: uuid.UUID) -> tuple[datetime | None, bool]:
    """Última sincronización correcta y si todos los periodos cuadran con Odoo."""
    last = db.execute(
        text(
            "SELECT max(finished_at) FROM sync_runs"
            " WHERE tenant_id = :t AND status IN ('correcta', 'con_avisos')"
        ),
        {"t": tenant},
    ).scalar_one_or_none()
    failed = db.execute(
        text("SELECT count(*) FROM reconciliations WHERE tenant_id = :t AND NOT ok"),
        {"t": tenant},
    ).scalar_one()
    return last, failed == 0


def _with_data_limits(
    result: Result, corte: date, synced: datetime | None, reliable: bool
) -> Result:
    """Añade las limitaciones que no dependen de la plantilla: datos atrasados o sin cuadrar."""
    present = {limit.codigo for limit in result.limitaciones}
    extra: list[Limit] = []
    synced_day = synced.astimezone(MADRID).date() if synced else None
    if synced_day is not None and synced_day < corte and "datos_desactualizados" not in present:
        extra.append(Limit("datos_desactualizados", detalle=synced_day.isoformat()))
    if not reliable and "cuadre_pendiente" not in present:
        extra.append(Limit("cuadre_pendiente"))
    if not extra:
        return result
    return Result(
        hechos=result.hechos,
        series=result.series,
        graficas=result.graficas,
        evidencias=result.evidencias,
        limitaciones=(*result.limitaciones, *extra),
        fuentes=result.fuentes,
        periodo_comparable=result.periodo_comparable,
        supuestos_version=result.supuestos_version,
        conciliacion=result.conciliacion,
    )


def execute(
    db: Session,
    tenant: uuid.UUID,
    template_id: str,
    empresa: int,
    params: dict[str, Any],
    corte: date | None = None,
    user: uuid.UUID | None = None,
) -> dict[str, Any]:
    """Ejecuta una plantilla para una empresa y guarda el paquete. No hace commit."""
    template = find_template(template_id)
    if template.calculo is None:
        raise RunError(
            f"«{template.titulo}» todavía no está disponible: su cálculo no se ha activado.", 409
        )
    try:
        parsed = template.parametros.model_validate(params)
    except ValidationError as error:
        fields = ", ".join(".".join(str(part) for part in item["loc"]) for item in error.errors())
        raise RunError(
            f"Parámetros no válidos para esta plantilla: {fields or 'formato'}."
        ) from error
    limit_statement_time(db)
    name, currency = _company(db, tenant, empresa)
    synced, reliable = _data_state(db, tenant)
    if synced is None:
        raise RunError("Todavía no hay ninguna sincronización correcta con Odoo.", 409)
    # Sin fecha, el último corte válido: el día de la última sincronización correcta.
    cutoff = corte or synced.astimezone(MADRID).date()
    result = template.calculo(Context(db, tenant, empresa, currency, cutoff, parsed))
    result = _with_data_limits(result, cutoff, synced, reliable)
    run_id = uuid.uuid4()
    package: dict[str, Any] = {
        "run_id": str(run_id),
        "plantilla": template.id,
        "version_plantilla": template.version,
        "informe": template.informe,
        "estado": status_of(result),
        "perimetro": {"tipo": "company", "empresa_id": empresa, "empresa": name},
        "corte": cutoff.isoformat(),
        "moneda": currency,
        "sincronizado": synced.isoformat(),
        "parametros": parsed.model_dump(mode="json"),
        **body(result),
    }
    digest = fingerprint(package)
    # El mismo resultado para la misma petición es la misma ejecución: no se guarda otra copia.
    same = db.execute(
        select(Af2Run)
        .where(
            Af2Run.tenant_id == tenant,
            Af2Run.empresa_id == empresa,
            Af2Run.plantilla == template.id,
            Af2Run.version_plantilla == template.version,
            Af2Run.corte == cutoff,
            Af2Run.huella == digest,
        )
        .order_by(Af2Run.created_at.desc())
        .limit(1)
    ).scalar_one_or_none()
    if same is not None:
        return _response(same)
    row = Af2Run(
        id=run_id,
        tenant_id=tenant,
        empresa_id=empresa,
        plantilla=template.id,
        version_plantilla=template.version,
        parametros=package["parametros"],
        corte=cutoff,
        supuestos_version=result.supuestos_version,
        estado=package["estado"],
        codigos=sorted({limit.codigo for limit in result.limitaciones}),
        paquete=package,
        huella=digest,
        user_id=user,
    )
    db.add(row)
    db.flush()
    db.refresh(row)
    return _response(row)


def _response(row: Af2Run) -> dict[str, Any]:
    return {**row.paquete, "huella": row.huella, "creado": row.created_at.isoformat()}


def get_run(
    db: Session, tenant: uuid.UUID, run_id: uuid.UUID, empresa: int | None = None
) -> dict[str, Any]:
    """Una ejecución de este cliente. Con `empresa`, solo si es de esa empresa.

    Quien no deba verla recibe lo mismo que si no existiera: conocer el identificador no basta.
    """
    query = select(Af2Run).where(Af2Run.tenant_id == tenant, Af2Run.id == run_id)
    if empresa is not None:
        query = query.where(Af2Run.empresa_id == empresa)
    row = db.execute(query).scalar_one_or_none()
    if row is None:
        raise RunError("Ejecución no encontrada.", 404)
    return _response(row)
