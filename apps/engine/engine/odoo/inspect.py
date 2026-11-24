"""Prueba de conexión: qué Odoo es, qué tiene instalado y qué permisos faltan."""

from dataclasses import asdict, dataclass, field
from typing import Any

from engine.odoo import errors
from engine.odoo.client import OdooClient

# Modelos que la app lee de cada módulo de Odoo (fase 3).
MODELS_BY_MODULE: dict[str, tuple[str, ...]] = {
    "base": ("res.company", "res.partner", "res.currency", "res.currency.rate"),
    "product": ("product.product", "product.category"),
    "account": ("account.move", "account.move.line", "account.account", "account.journal"),
    "analytic": ("account.analytic.account", "account.analytic.line"),
    "sale": ("sale.order", "sale.order.line"),
    "purchase": ("purchase.order", "purchase.order.line"),
    "stock": ("stock.quant",),
    "crm": ("crm.lead", "crm.stage"),
}
# Los que se enseñan al usuario como «módulos relevantes».
REPORTED_MODULES = ("account", "sale", "purchase", "stock", "crm", "analytic")
MODULE_LABELS = {
    "account": "Contabilidad",
    "sale": "Ventas",
    "purchase": "Compras",
    "stock": "Inventario",
    "crm": "CRM",
    "analytic": "Contabilidad analítica",
}


@dataclass
class Company:
    id: int
    name: str
    currency: str | None


@dataclass
class ConnectionSummary:
    api: str
    version: str
    user_id: int
    user_name: str
    user_login: str
    companies: list[Company]
    currency: str | None
    modules: dict[str, bool]
    missing_permissions: list[str] = field(default_factory=list)
    warnings: list[str] = field(default_factory=list)

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)


def _many2one_name(value: Any) -> str | None:
    """Odoo devuelve los many2one como [id, nombre], o False si están vacíos."""
    if isinstance(value, list | tuple) and len(value) == 2:
        return str(value[1])
    return None


def _can_read(client: OdooClient, model: str) -> bool | None:
    """True si se puede leer, False si falta permiso, None si el modelo no existe."""
    try:
        client.search_read(model, [], ["id"], limit=1)
    except errors.OdooError as exc:
        if exc.code == "permisos":
            return False
        if exc.code == "modelo_no_existe":
            return None
        raise
    return True


def inspect_connection(client: OdooClient) -> ConnectionSummary:
    uid = client.authenticate()

    users = client.search_read(
        "res.users", [("id", "=", uid)], ["name", "login", "company_id", "company_ids"]
    )
    user = users[0] if users else {}
    company_ids = [int(c) for c in user.get("company_ids") or []]
    main_company = user.get("company_id")
    main_company_id = main_company[0] if isinstance(main_company, list | tuple) else None

    companies: list[Company] = []
    warnings: list[str] = []
    try:
        rows = client.search_read(
            "res.company", [("id", "in", company_ids)], ["name", "currency_id"], order="id"
        )
        companies = [
            Company(int(r["id"]), str(r.get("name", "")), _many2one_name(r.get("currency_id")))
            for r in rows
        ]
    except errors.OdooError as exc:
        if exc.code != "permisos":
            raise
    currency = next((c.currency for c in companies if c.id == main_company_id), None) or (
        companies[0].currency if companies else None
    )

    # Un modelo que no existe indica que su módulo no está instalado; uno que existe pero
    # no se puede leer es un permiso que falta. Así no hace falta acceso a la lista de módulos.
    modules: dict[str, bool] = {}
    missing: list[str] = []
    for module, models in MODELS_BY_MODULE.items():
        readable = {model: _can_read(client, model) for model in models}
        installed = any(state is not None for state in readable.values())
        if module in REPORTED_MODULES:
            modules[module] = installed
        if installed:
            missing.extend(model for model, state in readable.items() if state is False)

    if not companies:
        warnings.append("El usuario no puede leer los datos de su empresa (res.company).")
    if not modules.get("account"):
        warnings.append(
            "Contabilidad no está instalada o no es accesible: los informes financieros "
            "no tendrán datos."
        )
    if client.api == "json2":
        warnings.append(
            "Las API key de Odoo 19 y posteriores caducan como máximo a los tres meses. "
            "Habrá que sustituirla aquí antes de que caduque."
        )

    return ConnectionSummary(
        api=client.api,
        version=client.version.label,
        user_id=uid,
        user_name=str(user.get("name", "")),
        user_login=str(user.get("login", "")),
        companies=companies,
        currency=currency,
        modules=modules,
        missing_permissions=sorted(missing),
        warnings=warnings,
    )
