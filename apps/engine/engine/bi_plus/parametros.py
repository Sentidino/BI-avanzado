"""Parámetros fiscales en dos capas (decisión D9).

Capa 1, común: `packages/catalog/fiscal/parametros.yaml`. Llega a todos los clientes con el
despliegue (hay una base de datos por cliente, así que «propagar» no puede ser una escritura).
Capa 2, del cliente: `tax_parameter_overrides`, un ajuste manual con motivo, autor y fechas.

Qué valor se usa para calcular, para un parámetro, una empresa y una fecha:

1. El ajuste manual del cliente vigente en esa fecha (el de la empresa antes que el de todas).
2. Si no hay, el del catálogo que esté **verificado**, en vigor y sea de su territorio.
3. Si no hay, ninguno: el control que lo necesite queda «pendiente de regla». Un borrador se
   enseña, pero nunca calcula.

Ningún valor se escribe aquí: los del catálogo se copian de la fuente oficial y los del cliente
los introduce una persona, que responde de ellos.
"""

import uuid
from datetime import date
from decimal import Decimal
from functools import lru_cache
from typing import Any, Literal

import yaml
from pydantic import BaseModel, ConfigDict, Field, model_validator
from sqlalchemy import text
from sqlalchemy.orm import Session

from engine.bi_plus import fiscal
from engine.bi_plus.errors import AuditError, Conflict, NotFound
from engine.metrics.catalog import catalog_dir

Unit = Literal["porcentaje", "moneda", "dias", "unidades"]
Tax = Literal["iva", "is", "retenciones", "irpf", "otros"]
Territory = Literal[
    "peninsula_baleares", "canarias", "ceuta_melilla", "alava", "bizkaia", "gipuzkoa", "navarra"
]
ID_PATTERN = r"^[a-z][a-z0-9_]*(\.[a-z0-9_]+)+$"
# Un parámetro propio del cliente no puede confundirse con uno del catálogo común.
CUSTOM_PREFIX = "cliente."
OFFICIAL_HOSTS = ("https://www.boe.es/", "https://sede.agenciatributaria.gob.es/")


class Parameter(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)
    id: str = Field(pattern=ID_PATTERN, max_length=80)
    impuesto: Tax
    nombre: str = Field(min_length=3, max_length=200)
    # Decimal exacto como texto: nunca coma flotante.
    valor: str = Field(pattern=r"^-?\d+(\.\d+)?$")
    unidad: Unit
    jurisdicciones: list[Territory] = Field(min_length=1)
    base_legal: str = Field(min_length=5)
    articulo: str = Field(min_length=3)
    url_oficial: str
    vigente_desde: date | None = None
    vigente_hasta: date | None = None
    notas: str | None = None
    estado: Literal["draft", "verified"]
    revisor: str | None = None
    verificado: date | None = None

    @model_validator(mode="after")
    def _checks(self) -> "Parameter":
        if self.id.startswith(CUSTOM_PREFIX):
            raise ValueError(f"{self.id}: el prefijo «{CUSTOM_PREFIX}» es de los clientes.")
        if not self.url_oficial.startswith(OFFICIAL_HOSTS):
            raise ValueError(f"{self.id}: la fuente tiene que ser el BOE o la sede de la AEAT.")
        if self.vigente_desde and self.vigente_hasta and self.vigente_hasta < self.vigente_desde:
            raise ValueError(f"{self.id}: la vigencia termina antes de empezar.")
        if self.estado == "verified" and not (
            self.revisor and self.verificado and self.vigente_desde
        ):
            raise ValueError(
                f"{self.id}: un parámetro verificado necesita revisor, fecha de verificación"
                " y fecha de entrada en vigor."
            )
        return self

    def in_force(self, day: date) -> bool:
        return (
            self.vigente_desde is not None
            and self.vigente_desde <= day
            and (self.vigente_hasta is None or self.vigente_hasta >= day)
        )


class ParameterCatalog(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)
    version: int
    parametros: list[Parameter]

    @model_validator(mode="after")
    def _no_overlap(self) -> "ParameterCatalog":
        """Dos versiones del mismo parámetro no pueden estar en vigor a la vez en un territorio."""
        seen: dict[tuple[str, str], list[Parameter]] = {}
        for item in self.parametros:
            for territory in item.jurisdicciones:
                for other in seen.setdefault((item.id, territory), []):
                    start, end = item.vigente_desde, item.vigente_hasta
                    o_start, o_end = other.vigente_desde, other.vigente_hasta
                    if start is None or o_start is None:
                        raise ValueError(f"{item.id}: hay dos versiones y una no tiene fecha.")
                    if (end is None or o_start <= end) and (o_end is None or start <= o_end):
                        raise ValueError(f"{item.id}: dos versiones se solapan en {territory}.")
                seen[(item.id, territory)].append(item)
        return self


class CommonRule(BaseModel):
    """Regla normativa del catálogo común: activa una obligación en todos los clientes."""

    model_config = ConfigDict(extra="forbid", frozen=True)
    regla: str = Field(pattern=r"^[a-z0-9][a-z0-9_.-]{1,39}$")
    version: int = Field(ge=1)
    jurisdiccion: Territory
    impuesto: Tax
    base_legal: str = Field(min_length=5)
    articulo: str = Field(min_length=3)
    url_oficial: str
    vigente_desde: date | None = None
    vigente_hasta: date | None = None
    estado: Literal["draft", "verified"]
    revisor: str | None = None
    verificado: date | None = None

    @model_validator(mode="after")
    def _checks(self) -> "CommonRule":
        if not self.url_oficial.startswith(OFFICIAL_HOSTS):
            raise ValueError(f"{self.regla}: la fuente tiene que ser el BOE o la sede de la AEAT.")
        if self.estado == "verified" and not (
            self.revisor and self.verificado and self.vigente_desde
        ):
            raise ValueError(
                f"{self.regla}: una regla verificada necesita revisor, fecha de verificación"
                " y fecha de entrada en vigor."
            )
        return self

    def active(self, territory: str | None, day: date) -> bool:
        return (
            self.estado == "verified"
            and self.jurisdiccion == territory
            and self.vigente_desde is not None
            and self.vigente_desde <= day
            and (self.vigente_hasta is None or self.vigente_hasta >= day)
        )


class CommonRuleCatalog(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)
    version: int
    reglas: list[CommonRule]


@lru_cache(maxsize=1)
def load_common_rules() -> CommonRuleCatalog:
    path = catalog_dir() / "fiscal" / "reglas.yaml"
    catalog = CommonRuleCatalog.model_validate(yaml.safe_load(path.read_text(encoding="utf-8")))
    keys = [(r.regla, r.version) for r in catalog.reglas]
    if len(keys) != len(set(keys)):
        raise ValueError("Hay reglas comunes repetidas (misma regla y versión).")
    return catalog


def common_rules_view(today: date) -> list[dict[str, Any]]:
    return [
        {
            **rule.model_dump(mode="json"),
            "vigente": rule.active(rule.jurisdiccion, today),
        }
        for rule in load_common_rules().reglas
    ]


@lru_cache(maxsize=1)
def load_parameters() -> ParameterCatalog:
    path = catalog_dir() / "fiscal" / "parametros.yaml"
    return ParameterCatalog.model_validate(yaml.safe_load(path.read_text(encoding="utf-8")))


def _catalog_view(item: Parameter, today: date) -> dict[str, Any]:
    return {
        "valor": item.valor,
        "estado": item.estado,
        "base_legal": item.base_legal,
        "articulo": item.articulo,
        "url_oficial": item.url_oficial,
        "vigente_desde": item.vigente_desde.isoformat() if item.vigente_desde else None,
        "vigente_hasta": item.vigente_hasta.isoformat() if item.vigente_hasta else None,
        "notas": item.notas,
        "revisor": item.revisor,
        "verificado": item.verificado.isoformat() if item.verificado else None,
        "utilizable": item.estado == "verified" and item.in_force(today),
    }


OVERRIDE_COLUMNS = (
    "o.id, o.parametro, o.empresa_id, o.nombre, o.unidad, o.valor, o.vigente_desde, "
    "o.vigente_hasta, o.motivo, u.name, o.creado"
)


def _override(row: Any) -> dict[str, Any]:
    return {
        "id": int(row[0]),
        "parametro": row[1],
        "empresa_id": row[2],
        "nombre": row[3],
        "unidad": row[4],
        "valor": format(Decimal(row[5]).normalize(), "f"),
        "vigente_desde": row[6].isoformat(),
        "vigente_hasta": row[7].isoformat() if row[7] else None,
        "motivo": row[8],
        "autor": row[9],
        "creado": row[10].isoformat(),
    }


def overrides(db: Session, tenant: uuid.UUID) -> list[dict[str, Any]]:
    """Ajustes manuales del cliente que no se han anulado, del más reciente al más antiguo."""
    rows = db.execute(
        text(
            f"SELECT {OVERRIDE_COLUMNS} FROM tax_parameter_overrides o "  # noqa: S608
            "LEFT JOIN users u ON u.id = o.creado_por "
            "WHERE o.tenant_id = :t AND o.anulado IS NULL "
            "ORDER BY o.parametro, o.vigente_desde DESC, o.id DESC"
        ),
        {"t": tenant},
    ).all()
    return [_override(r) for r in rows]


def _client_value(
    manual: list[dict[str, Any]], parameter: str, company: int, day: date
) -> dict[str, Any] | None:
    iso = day.isoformat()
    live = [
        o
        for o in manual
        if o["parametro"] == parameter
        and o["empresa_id"] in (company, None)
        and o["vigente_desde"] <= iso
        and (o["vigente_hasta"] is None or o["vigente_hasta"] >= iso)
    ]
    # El de la empresa gana al de todas; a igualdad, el que empezó más tarde.
    live.sort(key=lambda o: (o["empresa_id"] is not None, o["vigente_desde"]), reverse=True)
    return live[0] if live else None


def resolve(
    db: Session, tenant: uuid.UUID, parameter: str, company: int, day: date
) -> dict[str, Any]:
    """Valor que se puede usar para calcular, o por qué no hay ninguno."""
    manual = _client_value(overrides(db, tenant), parameter, company, day)
    if manual:
        return {"valor": manual["valor"], "origen": "cliente", "ajuste_id": manual["id"]}
    territory = fiscal.profile_at(db, tenant, company, day)["territorio"]
    if territory is None:
        return {"valor": None, "origen": None, "motivo": "La empresa no tiene territorio fiscal."}
    versions = [
        p
        for p in load_parameters().parametros
        if p.id == parameter and territory in p.jurisdicciones
    ]
    if not versions:
        return {
            "valor": None,
            "origen": None,
            "motivo": "No hay ningún parámetro para este territorio.",
        }
    for item in versions:
        if item.estado == "verified" and item.in_force(day):
            return {"valor": item.valor, "origen": "catalogo", "articulo": item.articulo}
    return {
        "valor": None,
        "origen": None,
        "motivo": "El parámetro del catálogo está en borrador o fuera de vigencia: pendiente"
        " de regla.",
    }


def listing(db: Session, tenant: uuid.UUID, today: date, company: int | None) -> dict[str, Any]:
    """Parámetros de una empresa: el del catálogo para su territorio y el ajuste del cliente."""
    available = fiscal.companies(db, tenant)
    chosen = next((c for c in available if c["id"] == company), None) if company else None
    if company and chosen is None:
        raise NotFound("Esa empresa no existe.")
    if chosen is None and available:
        chosen = available[0]
    base = {"empresas": available, "empresa": chosen, "version_catalogo": load_parameters().version}
    if chosen is None:
        return {**base, "territorio": None, "parametros": [], "ajustes": []}
    territory = fiscal.profile_at(db, tenant, chosen["id"], today)["territorio"]
    manual = overrides(db, tenant)
    rows: dict[str, dict[str, Any]] = {}
    for item in load_parameters().parametros:
        if territory not in item.jurisdicciones:
            continue
        # Con varias versiones se enseña la que está en vigor; si ninguna, la más reciente.
        current = rows.get(item.id)
        if current and current["catalogo"]["utilizable"]:
            continue
        if current and not item.in_force(today):
            continue
        rows[item.id] = {
            "id": item.id,
            "impuesto": item.impuesto,
            "nombre": item.nombre,
            "unidad": item.unidad,
            "catalogo": _catalog_view(item, today),
        }
    for entry in manual:
        if entry["parametro"] not in rows and entry["parametro"].startswith(CUSTOM_PREFIX):
            rows[entry["parametro"]] = {
                "id": entry["parametro"],
                "impuesto": "otros",
                "nombre": entry["nombre"] or entry["parametro"],
                "unidad": entry["unidad"] or "porcentaje",
                "catalogo": None,
            }
    out = []
    for row in rows.values():
        client = _client_value(manual, row["id"], chosen["id"], today)
        catalog = row["catalogo"]
        if client:
            used, source = client["valor"], "cliente"
        elif catalog and catalog["utilizable"]:
            used, source = catalog["valor"], "catalogo"
        else:
            used, source = None, None
        out.append({**row, "ajuste": client, "valor_aplicado": used, "origen": source})
    out.sort(key=lambda r: (r["impuesto"], r["id"]))
    return {
        **base,
        "territorio": territory,
        "parametros": out,
        "ajustes": [o for o in manual if o["empresa_id"] in (chosen["id"], None)],
    }


def save_override(
    db: Session,
    tenant: uuid.UUID,
    *,
    parameter: str,
    company: int | None,
    value: Decimal,
    since: date,
    until: date | None,
    reason: str,
    actor: uuid.UUID | None,
    name: str | None = None,
    unit: str | None = None,
) -> dict[str, Any]:
    """Ajuste manual del cliente. Uno propio (`cliente.…`) necesita nombre y unidad."""
    known = {p.id for p in load_parameters().parametros}
    custom = parameter.startswith(CUSTOM_PREFIX)
    if not custom and parameter not in known:
        raise AuditError(
            f"Ese parámetro no existe en el catálogo. Uno propio empieza por «{CUSTOM_PREFIX}»."
        )
    if custom and not (name and unit):
        raise AuditError("Un parámetro propio necesita nombre y unidad.")
    if until is not None and until < since:
        raise AuditError("La vigencia termina antes de empezar.")
    if company is not None and company not in {c["id"] for c in fiscal.companies(db, tenant)}:
        raise NotFound("Esa empresa no existe.")
    clash = db.execute(
        text(
            "SELECT 1 FROM tax_parameter_overrides WHERE tenant_id = :t AND parametro = :p "
            "AND empresa_id IS NOT DISTINCT FROM :e AND anulado IS NULL "
            "AND vigente_desde <= COALESCE(CAST(:u AS date), DATE 'infinity') "
            "AND COALESCE(vigente_hasta, DATE 'infinity') >= :d"
        ),
        {"t": tenant, "p": parameter, "e": company, "d": since, "u": until},
    ).first()
    if clash:
        raise Conflict(
            "Ya hay un ajuste de ese parámetro vigente en esas fechas. Anúlalo o ciérralo antes."
        )
    new_id = db.execute(
        text(
            "INSERT INTO tax_parameter_overrides (tenant_id, parametro, empresa_id, nombre, "
            "unidad, valor, vigente_desde, vigente_hasta, motivo, creado_por) "
            "VALUES (:t, :p, :e, :n, :un, :v, :d, :u, :m, :a) RETURNING id"
        ),
        {
            "t": tenant,
            "p": parameter,
            "e": company,
            "n": name if custom else None,
            "un": unit if custom else None,
            "v": value,
            "d": since,
            "u": until,
            "m": reason,
            "a": actor,
        },
    ).scalar_one()
    return next(o for o in overrides(db, tenant) if o["id"] == int(new_id))


def cancel_override(
    db: Session, tenant: uuid.UUID, override_id: int, actor: uuid.UUID | None
) -> None:
    """Anula un ajuste: deja de aplicarse, pero no se borra (queda quién y cuándo)."""
    done = db.execute(
        text(
            "UPDATE tax_parameter_overrides SET anulado = now(), anulado_por = :a "
            "WHERE tenant_id = :t AND id = :i AND anulado IS NULL"
        ),
        {"t": tenant, "i": override_id, "a": actor},
    )
    if done.rowcount == 0:  # type: ignore[attr-defined]
        raise NotFound("Ese ajuste no existe o ya está anulado.")
