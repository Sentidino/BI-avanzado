"""Orquesta una sincronización completa repartida en invocaciones de duración acotada.

Las funciones de Vercel tienen un límite de duración. Cada invocación trabaja hasta agotar
su presupuesto de tiempo, confirma lo hecho y deja el resto para la siguiente:

    cargar (modelo a modelo, con sus borrados) -> transformar (mart) -> cuadrar -> prever -> fin
"""

import logging
import time
import uuid
from collections.abc import Callable
from datetime import UTC, date, datetime
from typing import Any

from sqlalchemy import select, text
from sqlalchemy.orm import Session
from sqlalchemy.orm.attributes import flag_modified

from engine.crm.snapshots import take_snapshot
from engine.db import get_engine
from engine.forecast import store as forecast_store
from engine.metrics.catalog import get_catalog
from engine.metrics.mapping import ensure_account_lines
from engine.models import SyncRun, SyncState
from engine.odoo import errors
from engine.odoo.client import OdooClient
from engine.sync import reconcile
from engine.sync.loader import ModelLoader
from engine.sync.mart import MART_VIEWS, refresh_view
from engine.sync.spec import MODELS, MODELS_BY_NAME

logger = logging.getLogger(__name__)

DEFAULT_BUDGET_SECONDS = 45.0
MAX_CONSECUTIVE_FAILURES = 5
PENDING_STATUSES = ("pendiente", "cargando", "borrados")


class SyncBusyError(RuntimeError):
    """Otra invocación está sincronizando este tenant."""


def _lock_key(tenant_id: uuid.UUID) -> int:
    return int.from_bytes(tenant_id.bytes[:8], "big", signed=True)


class SyncRunner:
    def __init__(
        self,
        db: Session,
        tenant_id: uuid.UUID,
        client_factory: Callable[[], OdooClient],
        clock: Callable[[], float] = time.monotonic,
    ) -> None:
        self.db = db
        self.tenant_id = tenant_id
        self._client_factory = client_factory
        self._client: OdooClient | None = None
        self._clock = clock

    @property
    def client(self) -> OdooClient:
        if self._client is None:
            self._client = self._client_factory()
        return self._client

    # --- Entrada ----------------------------------------------------------------------

    def run(
        self, trigger: str = "manual", budget_seconds: float = DEFAULT_BUDGET_SECONDS
    ) -> SyncRun:
        """Avanza la sincronización en curso (o empieza una) durante `budget_seconds`."""
        started = self._clock()
        # El bloqueo vive en una transacción propia, abierta durante toda la invocación:
        # así funciona también a través del pooler de Neon.
        lock = get_engine().connect()
        try:
            acquired = lock.execute(
                text("SELECT pg_try_advisory_xact_lock(:key)"), {"key": _lock_key(self.tenant_id)}
            ).scalar_one()
            if not acquired:
                raise SyncBusyError
            run = self._current_run() or self._start_run(trigger)
            run.invocations += 1
            self.db.commit()
            try:
                # Cada invocación da al menos un paso: así siempre hay avance, por corto
                # que sea el presupuesto.
                while run.status == "en_curso":
                    self._step(run)
                    self._reset_failures(run)
                    self.db.commit()
                    if self._clock() - started >= budget_seconds:
                        break
            except errors.OdooError as exc:
                self.db.rollback()
                self._on_failure(run, exc)
            except Exception as exc:
                # Un dato inesperado de Odoo no puede dejar la sincronización «en curso» para
                # siempre: se cierra con error y la siguiente empieza de cero ese paso.
                self.db.rollback()
                logger.error("Sincronización %s: fallo inesperado (%s)", run.id, type(exc).__name__)
                self._on_failure(
                    run,
                    errors.OdooError(
                        "error_interno",
                        "La sincronización ha encontrado un dato que no esperaba.",
                        "Avisa a Sentidiño: hay que revisar el registro del motor.",
                    ),
                )
            finally:
                run.work_seconds = float(run.work_seconds) + (self._clock() - started)
                self.db.commit()
                if self._client is not None:
                    self._client.close()
            return run
        finally:
            lock.rollback()
            lock.close()

    # --- Ciclo de vida ----------------------------------------------------------------

    def _current_run(self) -> SyncRun | None:
        return self.db.execute(
            select(SyncRun)
            .where(SyncRun.tenant_id == self.tenant_id, SyncRun.status == "en_curso")
            .order_by(SyncRun.id.desc())
            .limit(1)
        ).scalar_one_or_none()

    def _states(self) -> dict[str, SyncState]:
        rows = self.db.execute(
            select(SyncState).where(SyncState.tenant_id == self.tenant_id)
        ).scalars()
        return {row.model: row for row in rows}

    def _start_run(self, trigger: str) -> SyncRun:
        states = self._states()
        for spec in MODELS:
            state = states.get(spec.model)
            if state is None:
                state = SyncState(tenant_id=self.tenant_id, model=spec.model)
                self.db.add(state)
                self.db.flush()
            ModelLoader(self.db, self.client, self.tenant_id, spec, state).start_pass()
        run = SyncRun(tenant_id=self.tenant_id, trigger=trigger, stage_cursor={})
        self.db.add(run)
        self.db.flush()
        logger.info("Sincronización %s iniciada (%s)", run.id, trigger)
        return run

    def _reset_failures(self, run: SyncRun) -> None:
        if run.stage_cursor.get("fallos"):
            run.stage_cursor = {**run.stage_cursor, "fallos": 0}

    def _on_failure(self, run: SyncRun, exc: errors.OdooError) -> None:
        failures = int(run.stage_cursor.get("fallos", 0)) + 1
        run.stage_cursor = {**run.stage_cursor, "fallos": failures}
        run.error = exc.message
        logger.warning("Sincronización %s: fallo %s (%s)", run.id, exc.code, failures)
        # Un fallo temporal se reintenta en la siguiente invocación; uno definitivo, no.
        if not exc.retryable or failures >= MAX_CONSECUTIVE_FAILURES:
            run.status = "error"
            run.finished_at = datetime.now(UTC)

    def _finish(self, run: SyncRun) -> None:
        states = self._states()
        warnings = list(run.warnings)
        for state in states.values():
            if state.status == "sin_permiso":
                warnings.append(
                    f"Sin permiso de lectura en {MODELS_BY_NAME[state.model].label.lower()} "
                    f"({state.model})."
                )
        run.warnings = warnings
        run.rows_synced = sum(s.rows_last_run for s in states.values())
        run.rows_deleted = sum(s.deleted_last_run for s in states.values())
        run.status = "con_avisos" if warnings else "correcta"
        run.stage = "fin"
        run.error = None
        run.finished_at = datetime.now(UTC)
        logger.info(
            "Sincronización %s terminada: %s, %s filas, %s borradas",
            run.id,
            run.status,
            run.rows_synced,
            run.rows_deleted,
        )

    # --- Etapas -----------------------------------------------------------------------

    def _step(self, run: SyncRun) -> None:
        if run.stage == "cargar":
            self._load_step(run)
        elif run.stage == "transformar":
            self._transform_step(run)
        elif run.stage == "cuadrar":
            self._reconcile_step(run)
        elif run.stage == "prever":
            self._forecast_step(run)
        else:
            self._finish(run)

    def _set_stage(self, run: SyncRun, stage: str, cursor: dict[str, Any] | None = None) -> None:
        run.stage = stage
        run.stage_cursor = cursor or {}
        flag_modified(run, "stage_cursor")

    def _load_step(self, run: SyncRun) -> None:
        states = self._states()
        for spec in MODELS:
            state = states[spec.model]
            if state.status in PENDING_STATUSES:
                ModelLoader(self.db, self.client, self.tenant_id, spec, state).step()
                return
        self._set_stage(run, "transformar", {"i": 0})

    def _transform_step(self, run: SyncRun) -> None:
        index = int(run.stage_cursor.get("i", 0))
        if index < len(MART_VIEWS):
            refresh_view(self.db, MART_VIEWS[index])
            self._set_stage(run, "transformar", {"i": index + 1})
            return
        # Con las cuentas ya copiadas, se asigna cada una a su línea de informe.
        unassigned = ensure_account_lines(self.db, self.tenant_id, get_catalog())
        if unassigned:
            run.warnings = [
                *run.warnings,
                f"{unassigned} cuenta(s) contable(s) sin línea de informe asignada.",
            ]
        self._set_stage(run, "cuadrar")

    def _reconcile_step(self, run: SyncRun) -> None:
        cursor = dict(run.stage_cursor)
        if "periodos" not in cursor:
            plan = self._plan_reconciliation()
            if plan is None:
                self._set_stage(run, "prever", {"i": 0})
            else:
                self._set_stage(run, "cuadrar", plan)
            return

        pending: list[list[Any]] = cursor["periodos"]
        position = int(cursor["i"])
        if position >= len(pending):
            reconcile.clear_stale(self.db, self.tenant_id, run.id)
            failed = int(cursor.get("descuadres", 0))
            if failed:
                run.warnings = [
                    *run.warnings,
                    f"La prueba de cuadre no coincide con Odoo en {failed} periodo(s).",
                ]
            self._set_stage(run, "prever", {"i": 0})
            return

        company_id, period = pending[position]
        ok = reconcile.reconcile_period(
            self.db,
            self.client,
            self.tenant_id,
            run.id,
            int(company_id),
            date.fromisoformat(period),
        )
        cursor["i"] = position + 1
        cursor["descuadres"] = int(cursor.get("descuadres", 0)) + (0 if ok else 1)
        self._set_stage(run, "cuadrar", cursor)

    def _forecast_step(self, run: SyncRun) -> None:
        """Rehace una previsión por paso, para que las pantallas no esperen a los modelos."""
        cursor = dict(run.stage_cursor)
        try:
            # En un punto de guardado: si el cálculo falla, la sincronización sigue en pie.
            with self.db.begin_nested():
                if "tareas" not in cursor:
                    cursor = {"tareas": forecast_store.plan(self.db, self.tenant_id), "i": 0}
                position = int(cursor["i"])
                tasks: list[list[Any]] = cursor["tareas"]
                if position < len(tasks):
                    forecast_store.compute(self.db, self.tenant_id, tasks[position], position)
                    cursor["i"] = position + 1
                    self._set_stage(run, "prever", cursor)
                    return
                forecast_store.clear_stale(self.db, self.tenant_id, tasks)
        except Exception:
            logger.exception("Sincronización %s: no se han podido rehacer las previsiones", run.id)
            run.warnings = [*run.warnings, "No se han podido recalcular las previsiones."]
        self._snapshot(run)
        self._finish(run)

    def _snapshot(self, run: SyncRun) -> None:
        """Foto semanal de la cartera. Si falla, la sincronización termina igual, con aviso."""
        try:
            with self.db.begin_nested():
                take_snapshot(self.db, self.tenant_id, datetime.now(UTC))
        except Exception:
            logger.exception(
                "Sincronización %s: no se ha podido guardar la foto de la cartera", run.id
            )
            run.warnings = [*run.warnings, "No se ha podido guardar la foto semanal de la cartera."]

    def _plan_reconciliation(self) -> dict[str, Any] | None:
        """Lista de (empresa, mes) a comprobar, o None si no hay contabilidad."""
        lines = self._states()["account.move.line"]
        if lines.status != "al_dia":
            return None
        bounds = reconcile.odoo_date_bounds(self.client)
        companies = [
            int(row[0])
            for row in self.db.execute(
                text("SELECT odoo_id FROM raw.res_company WHERE tenant_id = :t ORDER BY odoo_id"),
                {"t": self.tenant_id},
            )
        ]
        if bounds is None or not companies:
            return None
        months = reconcile.month_range(*reconcile.sane_bounds(*bounds))
        return {
            "periodos": [[company, month.isoformat()] for company in companies for month in months],
            "i": 0,
            "descuadres": 0,
        }
