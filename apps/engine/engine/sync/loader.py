"""Carga de un modelo de Odoo a su tabla `raw`: incremental, por páginas y reanudable.

El cursor es la fecha de modificación (`write_date`). Odoo la guarda con microsegundos pero
la devuelve con precisión de segundos, así que no se puede paginar por (fecha, id) con
igualdades. En su lugar:

- Modo normal: se piden los registros con `write_date >= cursor`, ordenados por fecha e id.
  El cursor avanza al segundo del último registro leído. Ese segundo se vuelve a leer en la
  página siguiente; como la escritura es un «upsert», repetir filas no duplica nada.
- Modo vaciado: si una página entera cae en el mismo segundo (cargas masivas), se recorre
  ese segundo por id hasta agotarlo y el cursor salta al segundo siguiente.
"""

import uuid
from collections.abc import Sequence
from dataclasses import dataclass
from datetime import UTC, date, datetime, timedelta
from decimal import Decimal
from typing import Any

from sqlalchemy import CursorResult, delete, func, select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session

from engine.models import SyncState
from engine.odoo import errors
from engine.odoo.client import OdooClient
from engine.sync.spec import Field, ModelSpec
from engine.sync.tables import RAW_TABLES

# Se incluyen los registros archivados: un cliente archivado sigue teniendo facturas.
ALL_RECORDS = {"active_test": False}
ODOO_DATETIME = "%Y-%m-%d %H:%M:%S"
# Al empezar una pasada incremental se retrocede este margen, por si una transacción larga
# de Odoo confirmó registros con una fecha anterior al cursor.
SAFETY_MARGIN = timedelta(minutes=10)
DELETE_PAGE_SIZE = 5000
EPOCH = datetime(1970, 1, 1, tzinfo=UTC)


def to_odoo(moment: datetime) -> str:
    return moment.astimezone(UTC).strftime(ODOO_DATETIME)


def parse_datetime(value: Any) -> datetime | None:
    if not value or not isinstance(value, str):
        return None
    return datetime.strptime(value[:19], ODOO_DATETIME).replace(tzinfo=UTC)


def _clean_text(value: str) -> str:
    return value.replace("\x00", "")  # PostgreSQL no admite el carácter nulo


def _json_safe(value: Any) -> Any:
    """Los decimales dentro de un JSON se guardan como texto, sin pasar por float."""
    if isinstance(value, Decimal):
        return str(value)
    if isinstance(value, dict):
        return {str(k): _json_safe(v) for k, v in value.items()}
    if isinstance(value, list | tuple):
        return [_json_safe(v) for v in value]
    return value


def convert(field: Field, value: Any) -> dict[str, Any]:
    """Valor de Odoo -> columnas de la tabla. Odoo usa False para «vacío»."""
    name, kind = field.name, field.kind
    empty = value is False or value is None
    if kind in ("m2o", "m2o_named"):
        pair = value if isinstance(value, list | tuple) and len(value) == 2 else None
        row: dict[str, Any] = {name: int(pair[0]) if pair else None}
        if kind == "m2o_named":
            row[f"{name}_name"] = _clean_text(str(pair[1])) if pair else None
        return row
    if kind == "m2m":
        # Odoo devuelve la lista de ids; vacía si no hay ninguno. Otra cosa es «sin dato».
        if not isinstance(value, list | tuple):
            return {name: None}
        return {name: [int(item) for item in value]}
    if kind == "bool":
        return {name: bool(value) if value is not None else None}
    if empty:
        return {name: None}
    if kind in ("money", "number"):
        # El transporte ya entrega Decimal; un entero se convierte sin pérdida.
        return {name: value if isinstance(value, Decimal) else Decimal(str(value))}
    if kind == "int":
        return {name: int(value)}
    if kind == "date":
        return {name: date.fromisoformat(str(value)[:10])}
    if kind == "datetime":
        return {name: parse_datetime(value)}
    if kind == "json":
        return {name: _json_safe(value)}
    return {name: _clean_text(str(value))}


def to_row(
    spec: ModelSpec, tenant_id: uuid.UUID, record: dict[str, Any], available: set[str]
) -> dict[str, Any]:
    company = record.get("company_id")
    row: dict[str, Any] = {
        "tenant_id": tenant_id,
        "odoo_id": int(record["id"]),
        "company_id": int(company[0]) if isinstance(company, list | tuple) and company else None,
        "create_date": parse_datetime(record.get("create_date")),
        "write_date": parse_datetime(record.get("write_date")),
    }
    for field in spec.fields:
        # Un campo que no existe en este Odoo deja su columna a NULL.
        row.update(convert(field, record.get(field.name) if field.name in available else None))
    return row


@dataclass
class LoadResult:
    rows: int = 0
    deleted: int = 0
    finished: bool = False


class ModelLoader:
    """Sincroniza un modelo. Cada llamada a `step` procesa una página y confirma su cursor."""

    def __init__(
        self,
        db: Session,
        client: OdooClient,
        tenant_id: uuid.UUID,
        spec: ModelSpec,
        state: SyncState,
    ) -> None:
        self.db = db
        self.client = client
        self.tenant_id = tenant_id
        self.spec = spec
        self.state = state
        self.table = RAW_TABLES[spec.model]
        self._fields: list[str] | None = None
        self._available: set[str] = set()

    # --- Campos -----------------------------------------------------------------------

    def _odoo_fields(self) -> list[str]:
        if self._fields is None:
            existing = set(self.client.fields_get(self.spec.model, attributes=["type"]))
            wanted = [
                "company_id",
                "create_date",
                "write_date",
                *(f.name for f in self.spec.fields),
            ]
            self._available = {name for name in wanted if name in existing}
            self._fields = sorted(self._available)
        return self._fields

    # --- Carga ------------------------------------------------------------------------

    def start_pass(self) -> None:
        """Prepara una pasada nueva sobre un modelo ya cargado."""
        state = self.state
        if state.initial_load_done and state.cursor_write_date is not None:
            state.cursor_write_date -= SAFETY_MARGIN
        state.status = "cargando"
        state.drain_id = None
        state.delete_cursor_id = None
        state.rows_last_run = 0
        state.deleted_last_run = 0
        state.error = None

    def step(self) -> LoadResult:
        """Lee y guarda una página. `finished` indica que el modelo ya está al día."""
        try:
            if self.state.status == "borrados":
                return self._delete_step()
            return self._load_step()
        except errors.OdooError as exc:
            if exc.code == "modelo_no_existe":
                self.state.status = "no_instalado"
            elif exc.code == "permisos":
                self.state.status = "sin_permiso"
                self.state.error = exc.message
            else:
                raise
            return LoadResult(finished=True)

    def _fetch(self, domain: Sequence[Any], order: str) -> list[dict[str, Any]]:
        return self.client.search_read(
            self.spec.model,
            [*self.spec.domain, *domain],
            self._odoo_fields(),
            limit=self.spec.page_size,
            order=order,
            context=ALL_RECORDS,
        )

    def _load_step(self) -> LoadResult:
        state, size = self.state, self.spec.page_size

        # 1. Registros sin fecha de modificación (importados por SQL): una sola vez, por id.
        if not state.null_dates_done:
            page = self._fetch([("write_date", "=", False), ("id", ">", state.drain_id or 0)], "id")
            self._upsert(page)
            if len(page) < size:
                state.null_dates_done, state.drain_id = True, None
            else:
                state.drain_id = int(page[-1]["id"])
            return LoadResult(rows=len(page))

        cursor = state.cursor_write_date or EPOCH

        # 2. Modo vaciado: se recorre por id el segundo que no cabía en una página.
        if state.drain_id is not None:
            page = self._fetch(
                [
                    ("write_date", ">=", to_odoo(cursor)),
                    ("write_date", "<", to_odoo(cursor + timedelta(seconds=1))),
                    ("id", ">", state.drain_id),
                ],
                "id",
            )
            self._upsert(page)
            if len(page) < size:
                state.cursor_write_date = cursor + timedelta(seconds=1)
                state.drain_id = None
            else:
                state.drain_id = int(page[-1]["id"])
            return LoadResult(rows=len(page))

        # 3. Modo normal.
        page = self._fetch([("write_date", ">=", to_odoo(cursor))], "write_date, id")
        self._upsert(page)
        if page:
            first = parse_datetime(page[0]["write_date"]) or cursor
            last = parse_datetime(page[-1]["write_date"]) or cursor
            if len(page) == size and first == last:
                # Toda la página en el mismo segundo: se vacía ese segundo por id.
                state.cursor_write_date, state.drain_id = last, 0
                return LoadResult(rows=len(page))
            state.cursor_write_date = last
        if len(page) < size:
            state.status = "borrados"
            state.delete_cursor_id = 0
        return LoadResult(rows=len(page))

    def _upsert(self, records: list[dict[str, Any]]) -> None:
        if not records:
            return
        self._odoo_fields()
        rows = [to_row(self.spec, self.tenant_id, record, self._available) for record in records]
        statement = insert(self.table)
        updates: dict[str, Any] = {
            column.name: statement.excluded[column.name]
            for column in self.table.columns
            if column.name not in ("tenant_id", "odoo_id", "synced_at")
        }
        updates["synced_at"] = func.now()
        self.db.execute(
            statement.on_conflict_do_update(index_elements=["tenant_id", "odoo_id"], set_=updates),
            rows,
        )
        self.state.rows_last_run += len(rows)

    # --- Borrados ---------------------------------------------------------------------

    def _delete_step(self) -> LoadResult:
        """Compara identificadores por tramos: lo que ya no está en Odoo se borra de `raw`."""
        state = self.state
        after = state.delete_cursor_id or 0
        page = self.client.search_read(
            self.spec.model,
            [*self.spec.domain, ("id", ">", after)],
            ["id"],
            limit=DELETE_PAGE_SIZE,
            order="id",
            context=ALL_RECORDS,
        )
        ids = [int(record["id"]) for record in page]
        last_page = len(ids) < DELETE_PAGE_SIZE
        table = self.table
        condition = [table.c.tenant_id == self.tenant_id, table.c.odoo_id > after]
        if not last_page:
            condition.append(table.c.odoo_id <= ids[-1])
        if ids:
            condition.append(table.c.odoo_id.notin_(ids))
        result: CursorResult[Any] = self.db.execute(delete(table).where(*condition))  # type: ignore[assignment]
        deleted = result.rowcount or 0
        state.deleted_last_run += deleted

        if last_page:
            state.status = "al_dia"
            state.initial_load_done = True
            state.delete_cursor_id = None
            state.row_count = self.db.execute(
                select(func.count()).select_from(table).where(table.c.tenant_id == self.tenant_id)
            ).scalar_one()
        else:
            state.delete_cursor_id = ids[-1]
        return LoadResult(deleted=deleted, finished=last_page)
