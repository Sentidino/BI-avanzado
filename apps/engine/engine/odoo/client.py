"""Cliente de Odoo con una interfaz única y dos adaptadores.

- `Json2Client`: API JSON-2 (`/json/2/<modelo>/<método>`, token Bearer), Odoo 19 y posteriores.
- `JsonRpcClient`: API clásica JSON-RPC (`/jsonrpc`, `execute_kw`), Odoo 18 y anteriores.

Contrastado con la documentación de la API externa de Odoo 19 y con su código fuente
(noviembre de 2026). La API clásica está anunciada para retirarse en Odoo 22.
"""

import re
from abc import ABC, abstractmethod
from collections.abc import Iterator, Sequence
from dataclasses import dataclass, field
from typing import Any, Literal

import httpx

from engine.odoo import errors
from engine.odoo.transport import OdooTransport, parse_json

Domain = Sequence[Any]
ApiFlavor = Literal["json2", "jsonrpc"]

# Regla del producto: la app jamás escribe en el ERP. Solo se pueden llamar estos métodos.
READ_ONLY_METHODS = frozenset(
    {
        "context_get",
        "fields_get",
        "formatted_read_group",
        "read",
        "read_group",
        "search",
        "search_count",
        "search_read",
    }
)

FIRST_JSON2_MAJOR = 19


@dataclass(frozen=True)
class OdooVersion:
    label: str
    major: int

    @classmethod
    def parse(cls, label: object, info: object = None) -> "OdooVersion":
        text = str(label or "")
        candidates = [text]
        if isinstance(info, list | tuple) and info:
            candidates.insert(0, str(info[0]))
        for candidate in candidates:
            match = re.search(r"\d+", candidate)
            if match:
                return cls(label=text or candidate, major=int(match.group()))
        raise errors.not_odoo()


@dataclass(frozen=True)
class OdooCredentials:
    database: str
    login: str
    # Fuera del repr: una traza o un registro nunca enseñan la clave.
    api_key: str = field(repr=False)


class OdooClient(ABC):
    """Interfaz común. Todos los métodos son de solo lectura."""

    api: ApiFlavor

    def __init__(
        self, transport: OdooTransport, credentials: OdooCredentials, version: OdooVersion
    ) -> None:
        self._transport = transport
        self._credentials = credentials
        self.version = version
        self.uid: int | None = None

    def close(self) -> None:
        self._transport.close()

    # --- Operaciones -------------------------------------------------------------------

    @abstractmethod
    def authenticate(self) -> int:
        """Valida las credenciales y devuelve el id del usuario de Odoo."""

    @abstractmethod
    def _call(
        self, model: str, method: str, ids: Sequence[int] | None, kwargs: dict[str, Any]
    ) -> Any:
        """Ejecuta un método público del modelo."""

    def call(self, model: str, method: str, ids: Sequence[int] | None = None, **kwargs: Any) -> Any:
        if method not in READ_ONLY_METHODS:
            raise PermissionError(f"Método no permitido: {method}. El conector es de solo lectura.")
        return self._call(model, method, ids, kwargs)

    def search_read(
        self,
        model: str,
        domain: Domain,
        fields: Sequence[str],
        *,
        offset: int = 0,
        limit: int | None = None,
        order: str | None = None,
        context: dict[str, Any] | None = None,
    ) -> list[dict[str, Any]]:
        kwargs: dict[str, Any] = {"domain": list(domain), "fields": list(fields), "offset": offset}
        if limit is not None:
            kwargs["limit"] = limit
        if order is not None:
            kwargs["order"] = order
        if context:
            kwargs["context"] = context
        result = self.call(model, "search_read", **kwargs)
        return _expect_list(result)

    def search_count(self, model: str, domain: Domain) -> int:
        result = self.call(model, "search_count", domain=list(domain))
        if isinstance(result, bool) or not isinstance(result, int):
            raise errors.server_error(None, "Respuesta inesperada de search_count.")
        return result

    def fields_get(
        self, model: str, attributes: Sequence[str] = ("string", "type", "relation", "store")
    ) -> dict[str, dict[str, Any]]:
        result = self.call(model, "fields_get", attributes=list(attributes))
        if not isinstance(result, dict):
            raise errors.server_error(None, "Respuesta inesperada de fields_get.")
        return result

    @abstractmethod
    def read_group(
        self, model: str, domain: Domain, groupby: Sequence[str], aggregates: Sequence[str]
    ) -> list[dict[str, Any]]:
        """Agrega en Odoo. Cada fila lleva las claves de `groupby` y las de `aggregates`
        (por ejemplo «debit:sum»), con los importes como Decimal."""

    def iter_search_read(
        self, model: str, domain: Domain, fields: Sequence[str], *, page_size: int = 1000
    ) -> Iterator[list[dict[str, Any]]]:
        """Recorre todos los registros por páginas, ordenados por id.

        Pagina por cursor de id y no por desplazamiento: así una carga larga no se salta ni
        repite filas aunque en Odoo se creen o borren registros mientras tanto.
        """
        if "id" not in fields:
            fields = [*fields, "id"]
        last_id = 0
        while True:
            page = self.search_read(
                model, [*domain, ("id", ">", last_id)], fields, limit=page_size, order="id"
            )
            if not page:
                return
            yield page
            if len(page) < page_size:
                return
            last_id = int(page[-1]["id"])

    # --- Utilidades --------------------------------------------------------------------

    def _safe_detail(self, message: object) -> str:
        """Mensaje de Odoo recortado y sin la API key, por si el servidor la devolviera."""
        text = str(message or "").replace(self._credentials.api_key, "•••")
        return text.strip().splitlines()[0][:300] if text.strip() else ""


def _expect_list(result: Any) -> list[dict[str, Any]]:
    if not isinstance(result, list):
        raise errors.server_error(None, "Respuesta inesperada de Odoo.")
    return result


def _error_for_exception(
    name: str, message: str, model: str, database: str
) -> errors.OdooError | None:
    """Traduce el nombre de la excepción de Odoo, común a las dos API."""
    short = name.rsplit(".", 1)[-1]
    lowered = message.lower()
    if short == "AccessDenied":
        return errors.bad_credentials()
    if short == "AccessError":
        return errors.access_denied(model)
    if short == "OperationalError" and "database" in lowered:
        return errors.database_not_found(database)
    if short == "KeyError" or "does not exist" in lowered or "doesn't exist" in lowered:
        if "database" in lowered:
            return errors.database_not_found(database)
        return errors.model_not_found(model)
    return None


class Json2Client(OdooClient):
    api: ApiFlavor = "json2"

    def _headers(self) -> dict[str, str]:
        headers = {
            "Authorization": f"bearer {self._credentials.api_key}",
            "Content-Type": "application/json; charset=utf-8",
        }
        if self._credentials.database:
            headers["X-Odoo-Database"] = self._credentials.database
        return headers

    def _call(
        self, model: str, method: str, ids: Sequence[int] | None, kwargs: dict[str, Any]
    ) -> Any:
        body = dict(kwargs)
        if ids:
            body["ids"] = list(ids)
        response = self._transport.request(
            "POST", f"/json/2/{model}/{method}", json_body=body, headers=self._headers()
        )
        if response.status_code == 200:
            return parse_json(response)
        raise self._error(response, model)

    def _error(self, response: httpx.Response, model: str) -> errors.OdooError:
        status = response.status_code
        name = message = ""
        try:
            body = parse_json(response)
        except errors.OdooError:
            body = None
        if isinstance(body, dict):
            name, message = str(body.get("name", "")), str(body.get("message", ""))

        known = _error_for_exception(name, message, model, self._credentials.database)
        if status == 401:
            return errors.bad_credentials()
        if known is not None:
            return known
        if status == 403:
            # Odoo responde 403 sin excepción de permisos cuando el plan no incluye la API.
            return errors.api_not_available()
        if status == 404:
            if body is not None:
                return errors.model_not_found(model)
            # Ya se sabe que es un Odoo (respondió su versión). Un 404 en HTML en /json/2
            # significa que no se ha podido seleccionar la base de datos.
            database = self._credentials.database
            return errors.database_not_found(database) if database else errors.database_required()
        if status == 429:
            return errors.rate_limited()
        return errors.server_error(status, self._safe_detail(message))

    def authenticate(self) -> int:
        context = self.call("res.users", "context_get")
        uid = context.get("uid") if isinstance(context, dict) else None
        if isinstance(uid, bool) or not isinstance(uid, int):
            raise errors.bad_credentials()
        self.uid = uid
        # En JSON-2 la clave identifica al usuario: se comprueba que es el que se ha escrito.
        users = self.call("res.users", "read", ids=[uid], fields=["login"])
        actual = str(users[0].get("login", "")) if isinstance(users, list) and users else ""
        expected = self._credentials.login.strip()
        if expected and actual and actual.lower() != expected.lower():
            raise errors.user_mismatch(actual)
        return uid

    def read_group(
        self, model: str, domain: Domain, groupby: Sequence[str], aggregates: Sequence[str]
    ) -> list[dict[str, Any]]:
        rows = _expect_list(
            self.call(
                model,
                "formatted_read_group",
                domain=list(domain),
                groupby=list(groupby),
                aggregates=list(aggregates),
            )
        )
        wanted = {*groupby, *aggregates}
        return [{key: value for key, value in row.items() if key in wanted} for row in rows]


class JsonRpcClient(OdooClient):
    api: ApiFlavor = "jsonrpc"

    def _rpc(self, service: str, method: str, args: list[Any], model: str = "") -> Any:
        response = self._transport.request(
            "POST",
            "/jsonrpc",
            json_body={
                "jsonrpc": "2.0",
                "method": "call",
                "params": {"service": service, "method": method, "args": args},
                "id": 1,
            },
            headers={"Content-Type": "application/json"},
        )
        status = response.status_code
        if status == 404:
            raise errors.not_odoo()
        if status == 429:
            raise errors.rate_limited()
        if status == 403:
            raise errors.api_not_available()
        if status != 200:
            raise errors.server_error(status)
        body = parse_json(response)
        if not isinstance(body, dict):
            raise errors.not_odoo()
        error = body.get("error")
        if error:
            data = error.get("data") if isinstance(error, dict) else None
            data = data if isinstance(data, dict) else {}
            name, message = str(data.get("name", "")), str(data.get("message", ""))
            known = _error_for_exception(name, message, model, self._credentials.database)
            raise known or errors.server_error(None, self._safe_detail(message))
        return body.get("result")

    def authenticate(self) -> int:
        credentials = self._credentials
        uid = self._rpc(
            "common",
            "authenticate",
            [credentials.database, credentials.login, credentials.api_key, {}],
        )
        if isinstance(uid, bool) or not isinstance(uid, int):
            raise errors.bad_credentials()
        self.uid = uid
        return uid

    def _call(
        self, model: str, method: str, ids: Sequence[int] | None, kwargs: dict[str, Any]
    ) -> Any:
        if self.uid is None:
            self.authenticate()
        credentials = self._credentials
        # La API key ocupa el lugar de la contraseña en execute_kw.
        return self._rpc(
            "object",
            "execute_kw",
            [
                credentials.database,
                self.uid,
                credentials.api_key,
                model,
                method,
                [list(ids)] if ids else [],
                kwargs,
            ],
            model=model,
        )

    def read_group(
        self, model: str, domain: Domain, groupby: Sequence[str], aggregates: Sequence[str]
    ) -> list[dict[str, Any]]:
        rows = _expect_list(
            self.call(
                model,
                "read_group",
                domain=list(domain),
                fields=[a for a in aggregates if a != "__count"],
                groupby=list(groupby),
                lazy=False,
            )
        )
        # La API clásica devuelve «debit» para «debit:sum»: se normaliza a la clave pedida.
        result = []
        for row in rows:
            item = {key: row.get(key) for key in groupby}
            for aggregate in aggregates:
                item[aggregate] = row.get(aggregate.split(":", 1)[0])
            result.append(item)
        return result


def detect_version(transport: OdooTransport) -> OdooVersion:
    """Odoo 19+ publica /web/version; las versiones anteriores, el servicio «common»."""
    response = transport.request("GET", "/web/version")
    if response.status_code == 200:
        try:
            body = parse_json(response)
        except errors.OdooError:
            body = None
        if isinstance(body, dict) and "version" in body:
            return OdooVersion.parse(body.get("version"), body.get("version_info"))

    response = transport.request(
        "POST",
        "/jsonrpc",
        json_body={
            "jsonrpc": "2.0",
            "method": "call",
            "params": {"service": "common", "method": "version", "args": []},
            "id": 1,
        },
        headers={"Content-Type": "application/json"},
    )
    if response.status_code != 200:
        raise errors.not_odoo()
    body = parse_json(response)
    result = body.get("result") if isinstance(body, dict) else None
    if not isinstance(result, dict):
        raise errors.not_odoo()
    return OdooVersion.parse(result.get("server_version"), result.get("server_version_info"))


def connect(transport: OdooTransport, credentials: OdooCredentials) -> OdooClient:
    """Detecta la versión del servidor y devuelve el adaptador que le corresponde."""
    version = detect_version(transport)
    if version.major >= FIRST_JSON2_MAJOR:
        return Json2Client(transport, credentials, version)
    return JsonRpcClient(transport, credentials, version)
