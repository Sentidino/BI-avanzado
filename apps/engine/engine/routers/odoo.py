"""Conexión al Odoo del cliente: consultar, probar, guardar y borrar la clave."""

import logging
import uuid
from collections.abc import Callable
from datetime import UTC, datetime
from typing import Annotated, Any

from fastapi import APIRouter, Depends, Header, HTTPException, status
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from engine.config import get_settings
from engine.crypto import CryptoError, decrypt_api_key, encrypt_api_key
from engine.db import get_session
from engine.models import OdooConnection
from engine.odoo import errors
from engine.odoo.client import OdooClient, OdooCredentials, connect
from engine.odoo.inspect import inspect_connection
from engine.odoo.transport import OdooTransport
from engine.odoo.urlcheck import OdooUrl, parse_odoo_url

router = APIRouter(prefix="/odoo", tags=["odoo"])
logger = logging.getLogger(__name__)

ClientFactory = Callable[[OdooUrl, OdooCredentials], OdooClient]


def default_client_factory(url: OdooUrl, credentials: OdooCredentials) -> OdooClient:
    settings = get_settings()
    transport = OdooTransport(
        url,
        timeout=settings.odoo_timeout_seconds,
        max_retries=settings.odoo_max_retries,
        requests_per_second=settings.odoo_requests_per_second,
    )
    try:
        return connect(transport, credentials)
    except BaseException:
        transport.close()
        raise


def get_client_factory() -> ClientFactory:
    return default_client_factory


def tenant_id(x_tenant_id: Annotated[str | None, Header()] = None) -> uuid.UUID:
    """La interfaz, ya autenticada con el secreto compartido, indica el tenant de la sesión."""
    try:
        return uuid.UUID(x_tenant_id or "")
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail="Falta la cabecera X-Tenant-Id."
        ) from exc


TenantId = Annotated[uuid.UUID, Depends(tenant_id)]
Db = Annotated[Session, Depends(get_session)]
Factory = Annotated[ClientFactory, Depends(get_client_factory)]


class ConnectionInput(BaseModel):
    url: str = Field(min_length=1, max_length=2000)
    database: str = Field(default="", max_length=200)
    login: str = Field(default="", max_length=320)
    # Vacía significa «usar la clave ya guardada».
    api_key: str = Field(default="", max_length=500)


class ErrorOut(BaseModel):
    code: str
    message: str
    hint: str


class ConnectionOut(BaseModel):
    """Nunca incluye la API key: solo sus cuatro últimos caracteres."""

    configured: bool
    url: str | None = None
    database: str | None = None
    login: str | None = None
    has_api_key: bool = False
    api_key_last4: str | None = None
    api: str | None = None
    odoo_version: str | None = None
    last_test_at: datetime | None = None
    last_test_ok: bool | None = None
    summary: dict[str, Any] | None = None
    error: ErrorOut | None = None


class ResultOut(BaseModel):
    ok: bool
    saved: bool = False
    summary: dict[str, Any] | None = None
    error: ErrorOut | None = None
    connection: ConnectionOut | None = None
    # Al cambiar a otro Odoo se borra la copia del anterior para no mezclar los dos.
    copia_borrada: bool = False


def _server(address: str) -> str:
    """Servidor de una dirección de Odoo (nombre y puerto), en minúsculas."""
    from urllib.parse import urlsplit

    parts = urlsplit(address if "://" in address else f"https://{address}")
    return (parts.hostname or "").lower() + (f":{parts.port}" if parts.port else "")


def _load(db: Session, tenant: uuid.UUID) -> OdooConnection | None:
    return db.execute(
        select(OdooConnection).where(OdooConnection.tenant_id == tenant)
    ).scalar_one_or_none()


def _view(row: OdooConnection | None) -> ConnectionOut:
    if row is None:
        return ConnectionOut(configured=False)
    result = row.last_test_result or {}
    return ConnectionOut(
        configured=True,
        url=row.url,
        database=row.database,
        login=row.login,
        has_api_key=row.api_key_encrypted is not None,
        api_key_last4=row.api_key_last4,
        api=row.api,
        odoo_version=row.odoo_version,
        last_test_at=row.last_test_at,
        last_test_ok=row.last_test_ok,
        summary=result.get("summary"),
        error=result.get("error"),
    )


def _resolve_api_key(
    payload: ConnectionInput, row: OdooConnection | None, tenant: uuid.UUID, url: OdooUrl
) -> str:
    key = payload.api_key.strip()
    if key:
        return key
    if row is None or row.api_key_encrypted is None:
        raise errors.OdooError(
            "falta_clave", "Falta la API key.", "Escribe la API key del usuario de Odoo."
        )
    # La clave guardada solo viaja al servidor, la base de datos y el usuario con los que se
    # guardó. Si cambia cualquiera de los tres hay que volver a escribirla: de otro modo, quien
    # pueda abrir el formulario podría hacer que se enviara a un servidor suyo.
    same_target = (
        row.url == url.base
        and row.database == payload.database.strip()
        and row.login == payload.login.strip()
    )
    if not same_target:
        raise errors.OdooError(
            "falta_clave",
            "Has cambiado el servidor, la base de datos o el usuario.",
            "Vuelve a escribir la API key: la guardada solo vale para la conexión anterior.",
        )
    return _saved_api_key(row, tenant)


def _saved_api_key(row: OdooConnection, tenant: uuid.UUID) -> str:
    if row.api_key_encrypted is None:
        raise errors.OdooError(
            "falta_clave", "Falta la API key.", "Escribe la API key del usuario de Odoo."
        )
    try:
        return decrypt_api_key(row.api_key_encrypted, str(tenant))
    except CryptoError as exc:
        raise errors.OdooError(
            "clave_ilegible",
            "No se pudo leer la API key guardada.",
            "Vuelve a escribir la API key y guarda la conexión.",
        ) from exc


def _run_test(
    payload: ConnectionInput, row: OdooConnection | None, tenant: uuid.UUID, factory: ClientFactory
) -> tuple[OdooUrl, str, dict[str, Any]]:
    """Valida, conecta e inspecciona. Devuelve la URL normalizada, la clave y el resumen."""
    url = parse_odoo_url(payload.url)
    api_key = _resolve_api_key(payload, row, tenant, url)
    credentials = OdooCredentials(
        database=payload.database.strip(), login=payload.login.strip(), api_key=api_key
    )
    # En el registro solo entran el servidor y el resultado; nunca las credenciales.
    try:
        client = factory(url, credentials)
        try:
            summary = inspect_connection(client).to_dict()
        finally:
            client.close()
    except errors.OdooError as exc:
        logger.warning("Prueba de conexión a Odoo fallida: host=%s motivo=%s", url.host, exc.code)
        raise
    logger.info(
        "Prueba de conexión a Odoo correcta: host=%s api=%s version=%s",
        url.host,
        summary["api"],
        summary["version"],
    )
    return url, api_key, summary


def _record_test(row: OdooConnection, ok: bool, result: dict[str, Any]) -> None:
    row.last_test_at = datetime.now(UTC)
    row.last_test_ok = ok
    row.last_test_result = result
    if ok:
        row.api = result["summary"]["api"]
        row.odoo_version = result["summary"]["version"]


@router.get("/connection")
def get_connection(tenant: TenantId, db: Db) -> ConnectionOut:
    return _view(_load(db, tenant))


@router.post("/connection/test")
def test_connection(
    payload: ConnectionInput, tenant: TenantId, db: Db, factory: Factory
) -> ResultOut:
    """Prueba los datos del formulario sin guardarlos."""
    row = _load(db, tenant)
    try:
        _, _, summary = _run_test(payload, row, tenant, factory)
    except errors.OdooError as exc:
        return ResultOut(ok=False, error=ErrorOut(**exc.to_dict()))
    return ResultOut(ok=True, summary=summary)


@router.put("/connection")
def save_connection(
    payload: ConnectionInput, tenant: TenantId, db: Db, factory: Factory
) -> ResultOut:
    """Guarda la conexión solo si la prueba sale bien."""
    row = _load(db, tenant)
    try:
        url, api_key, summary = _run_test(payload, row, tenant, factory)
        encrypted = encrypt_api_key(api_key, str(tenant))
    except errors.OdooError as exc:
        return ResultOut(ok=False, error=ErrorOut(**exc.to_dict()))
    except CryptoError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=str(exc)
        ) from exc

    # Otro Odoo (otra dirección u otra base de datos): la copia del anterior no vale y se borra.
    # Si no, sus registros se mezclarían con los nuevos porque los identificadores coinciden.
    # Se compara el servidor y la base de datos, no la dirección escrita: añadir «/web» o quitar
    # «https://» no es cambiar de Odoo y no debe borrar nada.
    changed = row is not None and (
        _server(row.url or "") != _server(url.base)
        or (row.database or "") != payload.database.strip()
    )
    if changed:
        from engine.tenant_data import reset_odoo_copy

        deleted = reset_odoo_copy(db, tenant)
        logger.warning(
            "Cambio de Odoo en el cliente %s: copia anterior borrada (%d filas)",
            tenant,
            sum(deleted.values()),
        )
    if row is None:
        row = OdooConnection(tenant_id=tenant)
        db.add(row)
    row.url = url.base
    row.database = payload.database.strip()
    row.login = payload.login.strip()
    row.api_key_encrypted = encrypted
    row.api_key_last4 = api_key[-4:]
    _record_test(row, True, {"summary": summary})
    db.commit()
    return ResultOut(
        ok=True, saved=True, summary=summary, connection=_view(row), copia_borrada=changed
    )


@router.post("/connection/check")
def check_saved_connection(tenant: TenantId, db: Db, factory: Factory) -> ResultOut:
    """Vuelve a probar la conexión guardada y anota el resultado."""
    row = _load(db, tenant)
    if row is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="No hay conexión guardada."
        )
    payload = ConnectionInput(url=row.url, database=row.database, login=row.login)
    try:
        _, _, summary = _run_test(payload, row, tenant, factory)
    except errors.OdooError as exc:
        error = exc.to_dict()
        _record_test(row, False, {"error": error})
        db.commit()
        return ResultOut(ok=False, error=ErrorOut(**error), connection=_view(row))
    _record_test(row, True, {"summary": summary})
    db.commit()
    return ResultOut(ok=True, summary=summary, connection=_view(row))


@router.delete("/connection/api-key")
def delete_api_key(tenant: TenantId, db: Db) -> ConnectionOut:
    """Borra la API key guardada. El resto de datos de la conexión se conserva."""
    row = _load(db, tenant)
    if row is not None:
        row.api_key_encrypted = None
        row.api_key_last4 = None
        row.last_test_ok = None
        row.last_test_result = None
        db.commit()
    return _view(row)


def open_saved_client(db: Session, tenant: uuid.UUID, factory: ClientFactory) -> OdooClient:
    """Cliente de Odoo con la conexión guardada del tenant. Lo usa la sincronización."""
    row = _load(db, tenant)
    if row is None or row.api_key_encrypted is None:
        raise errors.OdooError(
            "sin_conexion",
            "No hay una conexión a Odoo guardada.",
            "Configura la conexión en Ajustes > Conexión.",
        )
    credentials = OdooCredentials(
        database=row.database, login=row.login, api_key=_saved_api_key(row, tenant)
    )
    return factory(parse_odoo_url(row.url), credentials)
