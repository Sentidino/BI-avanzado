"""Sincronización: lanzar un tramo de trabajo y consultar el estado de los datos."""

import logging
from datetime import UTC, datetime, timedelta
from typing import Any

from fastapi import APIRouter
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.dialects.postgresql import insert

from engine.models import Reconciliation, SyncRun, SyncSettings, SyncState
from engine.odoo import errors
from engine.routers.odoo import Db, ErrorOut, Factory, TenantId, open_saved_client
from engine.sync.mart import MART_VIEWS
from engine.sync.runner import DEFAULT_BUDGET_SECONDS, SyncBusyError, SyncRunner
from engine.sync.spec import MODELS

router = APIRouter(prefix="/sync", tags=["sync"])
logger = logging.getLogger(__name__)

STAGE_LABELS = {
    "cargar": "Copiando datos de Odoo",
    "transformar": "Preparando el modelo analítico",
    "cuadrar": "Comprobando el cuadre con Odoo",
    "fin": "Terminada",
}


class RunInput(BaseModel):
    trigger: str = Field(default="manual", pattern="^(manual|programada)$")
    budget_seconds: float = Field(default=DEFAULT_BUDGET_SECONDS, gt=0, le=240)
    # Solo para la tarea programada: no hace nada si aún no toca.
    only_if_due: bool = False


class ModelOut(BaseModel):
    model: str
    label: str
    status: str
    rows: int
    rows_last_run: int
    deleted_last_run: int
    last_change: datetime | None
    error: str | None


class RunOut(BaseModel):
    id: int
    trigger: str
    status: str
    stage: str
    stage_label: str
    progress: str | None
    started_at: datetime
    finished_at: datetime | None
    work_seconds: float
    invocations: int
    rows_synced: int
    rows_deleted: int
    warnings: list[str]
    error: str | None


class MismatchOut(BaseModel):
    company_id: int
    period: str
    # Importes como texto: en JSON el dinero no viaja como número.
    odoo_debit: str
    odoo_credit: str
    mart_debit: str
    mart_credit: str
    accounts: int


class ReconciliationOut(BaseModel):
    checked_periods: int
    failed_periods: int
    checked_at: datetime | None
    mismatches: list[MismatchOut]


class StatusOut(BaseModel):
    has_connection: bool
    running: bool
    # False si el último cuadre no coincide con Odoo: las métricas no son fiables.
    reliable: bool
    last_success_at: datetime | None
    interval_hours: int
    due: bool
    current: RunOut | None
    models: list[ModelOut]
    runs: list[RunOut]
    reconciliation: ReconciliationOut


class RunResult(BaseModel):
    ok: bool
    done: bool
    busy: bool = False
    skipped: bool = False
    error: ErrorOut | None = None
    status: StatusOut


class SettingsInput(BaseModel):
    interval_hours: int = Field(ge=1, le=168)


def _progress(run: SyncRun, states: dict[str, SyncState]) -> str | None:
    cursor = run.stage_cursor or {}
    if run.stage == "cargar":
        done = sum(
            1 for s in states.values() if s.status not in ("pendiente", "cargando", "borrados")
        )
        current = next(
            (
                spec.label
                for spec in MODELS
                if spec.model in states and states[spec.model].status in ("cargando", "borrados")
            ),
            None,
        )
        return f"{done} de {len(MODELS)} modelos" + (f" · {current}" if current else "")
    if run.stage == "transformar":
        return f"{cursor.get('i', 0)} de {len(MART_VIEWS)} vistas"
    if run.stage == "cuadrar" and "periodos" in cursor:
        return f"{cursor.get('i', 0)} de {len(cursor['periodos'])} periodos"
    return None


def _run_out(run: SyncRun, states: dict[str, SyncState]) -> RunOut:
    return RunOut(
        id=run.id,
        trigger=run.trigger,
        status=run.status,
        stage=run.stage,
        stage_label=STAGE_LABELS.get(run.stage, run.stage),
        progress=_progress(run, states) if run.status == "en_curso" else None,
        started_at=run.started_at,
        finished_at=run.finished_at,
        work_seconds=float(run.work_seconds),
        invocations=run.invocations,
        rows_synced=run.rows_synced,
        rows_deleted=run.rows_deleted,
        warnings=list(run.warnings or []),
        error=run.error,
    )


def build_status(db: Any, tenant: Any) -> StatusOut:
    from engine.models import OdooConnection

    states = {
        s.model: s
        for s in db.execute(select(SyncState).where(SyncState.tenant_id == tenant)).scalars()
    }
    runs = list(
        db.execute(
            select(SyncRun).where(SyncRun.tenant_id == tenant).order_by(SyncRun.id.desc()).limit(10)
        ).scalars()
    )
    current = next((r for r in runs if r.status == "en_curso"), None)
    last_success = next(
        (r.finished_at for r in runs if r.status in ("correcta", "con_avisos")), None
    )
    interval = (
        db.execute(
            select(SyncSettings.interval_hours).where(SyncSettings.tenant_id == tenant)
        ).scalar_one_or_none()
        or 24
    )
    has_connection = (
        db.execute(
            select(func.count())
            .select_from(OdooConnection)
            .where(OdooConnection.tenant_id == tenant, OdooConnection.api_key_encrypted.isnot(None))
        ).scalar_one()
        > 0
    )
    # Margen de 10 minutos para que una tarea diaria no se salte un día por segundos.
    due = has_connection and (
        current is not None
        or last_success is None
        or datetime.now(UTC) - last_success >= timedelta(hours=interval) - timedelta(minutes=10)
    )

    reconciliations = list(
        db.execute(
            select(Reconciliation)
            .where(Reconciliation.tenant_id == tenant)
            .order_by(Reconciliation.period.desc(), Reconciliation.company_id)
        ).scalars()
    )
    failed = [r for r in reconciliations if not r.ok]
    return StatusOut(
        has_connection=has_connection,
        running=current is not None,
        reliable=not failed,
        last_success_at=last_success,
        interval_hours=interval,
        due=due,
        current=_run_out(current, states) if current else None,
        models=[
            ModelOut(
                model=spec.model,
                label=spec.label,
                status=states[spec.model].status if spec.model in states else "pendiente",
                rows=states[spec.model].row_count if spec.model in states else 0,
                rows_last_run=states[spec.model].rows_last_run if spec.model in states else 0,
                deleted_last_run=states[spec.model].deleted_last_run if spec.model in states else 0,
                last_change=states[spec.model].cursor_write_date if spec.model in states else None,
                error=states[spec.model].error if spec.model in states else None,
            )
            for spec in MODELS
        ],
        runs=[_run_out(r, states) for r in runs],
        reconciliation=ReconciliationOut(
            checked_periods=len(reconciliations),
            failed_periods=len(failed),
            checked_at=max((r.checked_at for r in reconciliations), default=None),
            mismatches=[
                MismatchOut(
                    company_id=r.company_id,
                    period=r.period.isoformat(),
                    odoo_debit=str(r.odoo_debit),
                    odoo_credit=str(r.odoo_credit),
                    mart_debit=str(r.mart_debit),
                    mart_credit=str(r.mart_credit),
                    accounts=len(r.differences or []),
                )
                for r in failed[:50]
            ],
        ),
    )


@router.get("/status")
def get_status(tenant: TenantId, db: Db) -> StatusOut:
    return build_status(db, tenant)


@router.post("/run")
def run_sync(payload: RunInput, tenant: TenantId, db: Db, factory: Factory) -> RunResult:
    """Trabaja durante `budget_seconds`. Si `done` es False, hay que volver a llamar."""
    if payload.only_if_due and not build_status(db, tenant).due:
        return RunResult(ok=True, done=True, skipped=True, status=build_status(db, tenant))

    runner = SyncRunner(db, tenant, lambda: open_saved_client(db, tenant, factory))
    try:
        run = runner.run(payload.trigger, payload.budget_seconds)
    except SyncBusyError:
        return RunResult(ok=True, done=False, busy=True, status=build_status(db, tenant))
    except errors.OdooError as exc:
        # Fallo antes de empezar: no hay conexión guardada o no se puede abrir.
        db.rollback()
        return RunResult(
            ok=False, done=True, error=ErrorOut(**exc.to_dict()), status=build_status(db, tenant)
        )
    status = build_status(db, tenant)
    error = None
    if run.status == "error":
        error = ErrorOut(
            code="sincronizacion", message=run.error or "La sincronización ha fallado.", hint=""
        )
    return RunResult(
        ok=run.status != "error", done=run.status != "en_curso", error=error, status=status
    )


@router.put("/settings")
def save_settings(payload: SettingsInput, tenant: TenantId, db: Db) -> StatusOut:
    statement = insert(SyncSettings).values(tenant_id=tenant, interval_hours=payload.interval_hours)
    db.execute(
        statement.on_conflict_do_update(
            index_elements=["tenant_id"], set_={"interval_hours": payload.interval_hours}
        )
    )
    db.commit()
    return build_status(db, tenant)
