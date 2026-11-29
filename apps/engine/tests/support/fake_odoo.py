"""Odoo simulado para los tests: habla JSON-2 (19+) o JSON-RPC clásico según la versión."""

import json
from dataclasses import dataclass, field
from decimal import Decimal
from typing import Any

import httpx

from engine.odoo.client import OdooClient, OdooCredentials, connect
from engine.odoo.transport import OdooTransport
from engine.odoo.urlcheck import OdooUrl, parse_odoo_url

PUBLIC_IP = "93.184.216.34"
API_KEY = "clave-secreta-de-odoo-0123456789abcd"
LOGIN = "bi@example.com"
DATABASE = "empresa"


def fake_resolver(host: str, port: int) -> list[str]:
    return [PUBLIC_IP]


def default_models() -> dict[str, list[dict[str, Any]]]:
    return {
        "res.users": [
            {
                "id": 7,
                "name": "Usuario BI",
                "login": LOGIN,
                "company_id": [1, "Empresa Demo"],
                "company_ids": [1, 2],
            },
        ],
        "res.company": [
            {"id": 1, "name": "Empresa Demo", "currency_id": [125, "EUR"]},
            {"id": 2, "name": "Filial Lisboa", "currency_id": [125, "EUR"]},
        ],
        "res.partner": [{"id": i, "name": f"Cliente {i}"} for i in range(1, 8)],
        "res.currency": [{"id": 125, "name": "EUR"}],
        "res.currency.rate": [],
        "product.product": [],
        "product.category": [],
        "account.move": [],
        "account.move.line": [
            {"id": 1, "debit": 100.10, "credit": 0, "account_id": [10, "430000 Clientes"]},
            {"id": 2, "debit": 0.20, "credit": 0, "account_id": [10, "430000 Clientes"]},
            {"id": 3, "debit": 0, "credit": 100.30, "account_id": [20, "700000 Ventas"]},
        ],
        "account.account": [],
        "account.journal": [],
        "account.bank.statement.line": [],
        "account.analytic.account": [],
        "account.analytic.line": [],
        "sale.order": [],
        "sale.order.line": [],
        "crm.lead": [],
        "crm.stage": [],
        "mail.activity": [],
        "project.project": [],
        "project.milestone": [],
        "project.task": [],
        "project.update": [],
    }


@dataclass
class FakeOdoo:
    """Servidor simulado. `version` < 19 solo expone /jsonrpc; >= 19 expone además /json/2."""

    version: str = "19.0"
    version_info: list[Any] = field(default_factory=lambda: [19, 0, 0, "final", 0, ""])
    models: dict[str, list[dict[str, Any]]] = field(default_factory=default_models)
    denied_models: set[str] = field(default_factory=set)
    api_blocked: bool = False
    # Campos que esta versión de Odoo no tiene, por modelo.
    missing_fields: dict[str, set[str]] = field(default_factory=dict)
    requests: list[httpx.Request] = field(default_factory=list)

    @classmethod
    def v17(cls, **kwargs: Any) -> "FakeOdoo":
        return cls(version="17.0", version_info=[17, 0, 0, "final", 0, ""], **kwargs)

    @property
    def major(self) -> int:
        return int("".join(ch for ch in str(self.version_info[0]) if ch.isdigit()))

    # --- Entrada HTTP ---------------------------------------------------------------

    def handler(self, request: httpx.Request) -> httpx.Response:
        self.requests.append(request)
        path = request.url.path
        if path == "/web/version":
            if self.major < 19:
                return httpx.Response(404, text="<html>Not found</html>")
            return httpx.Response(
                200, json={"version": self.version, "version_info": self.version_info}
            )
        if path == "/jsonrpc":
            return self._jsonrpc(json.loads(request.content))
        if path.startswith("/json/2/") and self.major >= 19:
            return self._json2(request)
        return httpx.Response(404, text="<html>Not found</html>")

    def transport(self) -> httpx.MockTransport:
        return httpx.MockTransport(self.handler)

    def client(
        self,
        *,
        api_key: str = API_KEY,
        login: str = LOGIN,
        database: str = DATABASE,
        url: OdooUrl | None = None,
    ) -> OdooClient:
        transport = OdooTransport(
            url or parse_odoo_url("https://empresa.odoo.example"),
            resolver=fake_resolver,
            http_transport=self.transport(),
            sleep=lambda _seconds: None,
        )
        return connect(transport, OdooCredentials(database=database, login=login, api_key=api_key))

    def factory(self, url: OdooUrl, credentials: OdooCredentials) -> OdooClient:
        return self.client(
            api_key=credentials.api_key,
            login=credentials.login,
            database=credentials.database,
            url=url,
        )

    # --- ORM simulado ---------------------------------------------------------------

    def _execute(self, model: str, method: str, ids: list[int], kwargs: dict[str, Any]) -> Any:
        if model not in self.models:
            raise KeyError(model)
        if model in self.denied_models:
            raise PermissionError(model)
        rows = self.models[model]
        if method == "context_get":
            return {"lang": "es_ES", "tz": "Europe/Madrid", "uid": 7}
        if method == "read":
            wanted = kwargs.get("fields") or []
            return [
                {"id": r["id"], **{f: r.get(f) for f in wanted}} for r in rows if r["id"] in ids
            ]
        if method in ("search_read", "search_count"):
            matched = [r for r in rows if _matches(r, kwargs.get("domain") or [])]
            if method == "search_count":
                return len(matched)
            matched = _sorted(matched, kwargs.get("order") or "id")
            offset = kwargs.get("offset", 0)
            limit = kwargs.get("limit")
            matched = matched[offset : offset + limit if limit else None]
            wanted = kwargs.get("fields") or []
            # Como Odoo: un campo vacío se devuelve como False.
            return [
                {"id": r["id"], **{f: r.get(f, False) for f in wanted if f != "id"}}
                for r in matched
            ]
        if method == "fields_get":
            names = {key for row in rows for key in row} | {"name", "write_date", "create_date"}
            names -= self.missing_fields.get(model, set())
            return {name: {"string": name, "type": "char", "store": True} for name in names}
        if method in ("formatted_read_group", "read_group"):
            return self._group(rows, method, kwargs)
        raise AttributeError(method)

    def _group(
        self, rows: list[dict[str, Any]], method: str, kwargs: dict[str, Any]
    ) -> list[dict[str, Any]]:
        groupby = kwargs["groupby"]
        aggregates = kwargs["aggregates"] if method == "formatted_read_group" else kwargs["fields"]
        groups: dict[Any, list[dict[str, Any]]] = {}
        for row in [r for r in rows if _matches(r, kwargs.get("domain") or [])]:
            groups.setdefault(tuple(json.dumps(row.get(g)) for g in groupby), []).append(row)
        result = []
        for members in groups.values():
            item: dict[str, Any] = {g: members[0].get(g) for g in groupby}
            for aggregate in aggregates:
                name = aggregate.split(":", 1)[0]
                total = float(sum(Decimal(str(m.get(name) or 0)) for m in members))
                # La API clásica devuelve «debit»; la nueva, «debit:sum».
                item[aggregate if method == "formatted_read_group" else name] = total
            item["__count"] = len(members)
            item["__extra_domain" if method == "formatted_read_group" else "__domain"] = []
            result.append(item)
        return result

    # --- JSON-2 ---------------------------------------------------------------------

    def _json2(self, request: httpx.Request) -> httpx.Response:
        if self.api_blocked:
            return httpx.Response(403, text="Forbidden")
        if request.headers.get("authorization") != f"bearer {API_KEY}":
            return _json2_error(401, "werkzeug.exceptions.Unauthorized", "Invalid apikey")
        if request.headers.get("x-odoo-database") not in (DATABASE, None):
            # Odoo real: sin base de datos seleccionada responde un 404 en HTML.
            return httpx.Response(404, text="<h1>No database is selected</h1>")
        _, _, _, model, method = request.url.path.split("/")
        body = json.loads(request.content or b"{}")
        ids = body.pop("ids", [])
        try:
            return httpx.Response(200, json=self._execute(model, method, ids, body))
        except KeyError:
            return _json2_error(
                404, "werkzeug.exceptions.NotFound", f"the model '{model}' does not exist"
            )
        except PermissionError:
            return _json2_error(403, "odoo.exceptions.AccessError", "No tiene permiso")

    # --- JSON-RPC clásico -----------------------------------------------------------

    def _jsonrpc(self, payload: dict[str, Any]) -> httpx.Response:
        params = payload["params"]
        service, method, args = params["service"], params["method"], params["args"]
        if service == "common" and method == "version":
            return _rpc_result(
                {"server_version": self.version, "server_version_info": self.version_info}
            )
        if self.api_blocked:
            return httpx.Response(403, text="Forbidden")
        if service == "common" and method == "authenticate":
            database, login, key, _env = args
            if database != DATABASE:
                return _rpc_error(
                    "psycopg2.OperationalError", f'FATAL: database "{database}" does not exist'
                )
            return _rpc_result(7 if (login, key) == (LOGIN, API_KEY) else False)
        if service == "object" and method == "execute_kw":
            database, uid, key, model, orm_method, positional, kwargs = args
            if (database, uid, key) != (DATABASE, 7, API_KEY):
                return _rpc_error("odoo.exceptions.AccessDenied", "Access Denied")
            ids = positional[0] if positional else []
            try:
                return _rpc_result(self._execute(model, orm_method, ids, kwargs))
            except KeyError:
                return _rpc_error("builtins.KeyError", model)
            except PermissionError:
                return _rpc_error("odoo.exceptions.AccessError", "No tiene permiso")
        return _rpc_error("builtins.Exception", "servicio desconocido")


_COMPARE = {
    ">": lambda a, b: a > b,
    ">=": lambda a, b: a >= b,
    "<": lambda a, b: a < b,
    "<=": lambda a, b: a <= b,
}


def _value(row: dict[str, Any], name: str) -> Any:
    value = row.get(name, False)
    # Un many2one se compara por su id.
    return value[0] if isinstance(value, list) and len(value) == 2 else value


def _matches(row: dict[str, Any], domain: list[Any]) -> bool:
    for field_name, operator, value in domain:
        if "." in field_name:  # filtros por campos relacionados: el simulador no los evalúa
            continue
        actual = _value(row, field_name)
        if operator == "=":
            if (actual or False) != (value or False):
                return False
        elif operator == "in":
            if actual not in value:
                return False
        elif actual is False or actual is None:
            return False  # como en SQL: NULL no cumple ninguna comparación
        elif not _COMPARE[operator](actual, value):
            return False
    return True


def _sorted(rows: list[dict[str, Any]], order: str) -> list[dict[str, Any]]:
    result = list(rows)
    for term in reversed([t.strip() for t in order.split(",")]):
        name, _, direction = term.partition(" ")
        result.sort(key=lambda r: (_value(r, name) or 0,), reverse=direction.strip() == "desc")
    return result


def _json2_error(status: int, name: str, message: str) -> httpx.Response:
    return httpx.Response(
        status,
        json={
            "name": name,
            "message": message,
            "arguments": [message],
            "context": {},
            "debug": "Traceback (most recent call last): ...",
        },
    )


def _rpc_result(result: Any) -> httpx.Response:
    return httpx.Response(200, json={"jsonrpc": "2.0", "id": 1, "result": result})


def _rpc_error(name: str, message: str) -> httpx.Response:
    return httpx.Response(
        200,
        json={
            "jsonrpc": "2.0",
            "id": 1,
            "error": {
                "code": 200,
                "message": "Odoo Server Error",
                "data": {
                    "name": name,
                    "message": message,
                    "arguments": [message],
                    "debug": "Traceback (most recent call last): ...",
                },
            },
        },
    )
