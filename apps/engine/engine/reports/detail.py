"""Detalle de apuntes: las líneas contables que componen una cifra de un informe.

El SQL se compone solo con fragmentos fijos de este archivo. Lo que llega en la petición elige
entre ellos o viaja como parámetro; nunca se inserta en la consulta.
"""

import uuid
from decimal import Decimal
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import text
from sqlalchemy.orm import Session

from engine.db import limit_statement_time
from engine.metrics.catalog import Catalog
from engine.metrics.periods import Period
from engine.metrics.query import PeriodIn
from engine.metrics.sources import AGING_LABELS, AGING_SQL

MAX_ROWS = 1000

# Filtro -> (expresión SQL, tipo del valor).
_FILTERS: dict[str, tuple[str, type]] = {
    "empresa": ("f.empresa_id", int),
    "cuenta": ("f.cuenta_id", int),
    "contacto": ("f.contacto_id", int),
    "diario": ("f.diario_id", int),
    "linea": ("al.linea", str),
}
_ORDER = {
    "fecha": "f.fecha",
    "importe": "abs(f.saldo)",
    "cuenta": "dc.codigo",
    "contacto": "p.name",
}


class DetailError(ValueError):
    pass


def like_pattern(search: str) -> str:
    """Patrón «contiene» con los comodines del usuario desactivados."""
    escaped = search.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
    return f"%{escaped}%"


class EntriesIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    periodo: PeriodIn
    filtros: dict[str, list[int | str]] = Field(default_factory=dict)
    busqueda: str | None = Field(default=None, max_length=100)
    orden: Literal["fecha", "importe", "cuenta", "contacto"] = "fecha"
    sentido: Literal["asc", "desc"] = "desc"
    limite: int = Field(default=200, gt=0, le=MAX_ROWS)
    desplazamiento: int = Field(default=0, ge=0, le=1_000_000)


def _text(value: Decimal | None) -> str:
    return format((value or Decimal(0)).normalize(), "f")


def entries(db: Session, tenant: uuid.UUID, catalog: Catalog, request: EntriesIn) -> dict[str, Any]:
    limit_statement_time(db)
    period = Period(request.periodo.desde, request.periodo.hasta)
    where = ["f.tenant_id = :t", "f.fecha BETWEEN :desde AND :hasta"]
    params: dict[str, Any] = {"t": tenant, "desde": period.start, "hasta": period.end}
    for name, values in request.filtros.items():
        if name not in _FILTERS:
            raise DetailError(f"No se puede filtrar el detalle por «{name}».")
        column, kind = _FILTERS[name]
        if not values or len(values) > 500:
            raise DetailError("Cada filtro debe tener entre 1 y 500 valores.")
        if any(not isinstance(v, kind) or isinstance(v, bool) for v in values):
            raise DetailError(f"El filtro «{name}» tiene un valor de tipo incorrecto.")
        if name == "linea" and any(v not in catalog.lineas for v in values):
            raise DetailError("Hay una línea de informe que no existe.")
        names = []
        for index, value in enumerate(values):
            key = f"{name}_{index}"
            params[key] = value
            names.append(f":{key}")
        where.append(f"{column} IN ({', '.join(names)})")
    if request.busqueda and request.busqueda.strip():
        params["q"] = like_pattern(request.busqueda.strip())
        where.append(
            "(f.asiento ILIKE :q OR f.concepto ILIKE :q OR f.referencia ILIKE :q "
            "OR p.name ILIKE :q OR dc.codigo ILIKE :q OR dc.nombre ILIKE :q)"
        )

    joins = (
        "FROM mart.fact_asientos f "
        "JOIN account_lines al ON al.tenant_id = f.tenant_id AND al.cuenta_id = f.cuenta_id "
        "LEFT JOIN mart.dim_cuenta dc ON dc.tenant_id = f.tenant_id AND dc.cuenta_id = f.cuenta_id "
        "LEFT JOIN raw.res_partner p ON p.tenant_id = f.tenant_id AND p.odoo_id = f.contacto_id "
        "LEFT JOIN mart.dim_empresa de ON de.tenant_id = f.tenant_id AND de.empresa_id = f.empresa_id "
    )
    condition = " AND ".join(where)
    direction = "ASC" if request.sentido == "asc" else "DESC"
    order = f"{_ORDER[request.orden]} {direction} NULLS LAST, f.apunte_id {direction}"

    totals = db.execute(
        text(
            f"SELECT count(*), COALESCE(sum(f.debe), 0), COALESCE(sum(f.haber), 0), "
            f"COALESCE(sum(f.saldo), 0) {joins} WHERE {condition}"
        ),
        params,
    ).one()
    rows = db.execute(
        text(
            f"SELECT f.apunte_id, f.asiento_id, f.asiento, f.fecha, dc.codigo, dc.nombre, al.linea, "
            f"f.contacto_id, p.name, f.concepto, f.debe, f.haber, f.saldo, de.nombre "
            f"{joins} WHERE {condition} ORDER BY {order} LIMIT :limite OFFSET :desplazamiento"
        ),
        {**params, "limite": request.limite, "desplazamiento": request.desplazamiento},
    ).all()

    base = db.execute(
        text("SELECT url FROM odoo_connections WHERE tenant_id = :t"), {"t": tenant}
    ).scalar_one_or_none()
    base = base.rstrip("/") if base else None

    return {
        "filas": [
            {
                "apunte_id": row[0],
                "asiento_id": row[1],
                "asiento": row[2],
                "fecha": row[3].isoformat(),
                "cuenta_codigo": row[4],
                "cuenta": row[5],
                "linea": row[6],
                "linea_nombre": catalog.lineas[row[6]].nombre
                if row[6] in catalog.lineas
                else row[6],
                "contacto_id": row[7],
                "contacto": row[8],
                "concepto": row[9],
                "debe": _text(row[10]),
                "haber": _text(row[11]),
                "saldo": _text(row[12]),
                "empresa": row[13],
                # Enlace al asiento en Odoo. Solo abre; la app nunca escribe en el ERP.
                "url_odoo": f"{base}/web#id={row[1]}&model=account.move&view_type=form"
                if base and row[1]
                else None,
            }
            for row in rows
        ],
        "total": {
            "filas": int(totals[0]),
            "debe": _text(totals[1]),
            "haber": _text(totals[2]),
            "saldo": _text(totals[3]),
        },
        "metadatos": {
            "periodo": period.to_dict(),
            "limite": request.limite,
            "desplazamiento": request.desplazamiento,
            "truncado": int(totals[0]) > request.desplazamiento + len(rows),
        },
    }


# --- Facturas -------------------------------------------------------------------------------

_INVOICE_FILTERS: dict[str, str] = {
    "empresa": "f.empresa_id",
    "contacto": "f.contacto_id",
    "comercial": "f.comercial_id",
}
_INVOICE_ORDER = {
    "fecha": "f.fecha",
    "vencimiento": "f.vencimiento",
    "importe": "abs(f.base)",
    "pendiente": "abs(f.pendiente)",
    "contacto": "p.name",
}


AgingBucket = Literal["0_no_vencido", "1_0_30", "2_31_60", "3_61_90", "4_mas_90"]


def _invoice_filters(
    filters: dict[str, list[int]], buckets: list[str], where: list[str], params: dict[str, Any]
) -> None:
    """Añade al WHERE los filtros de una petición de facturas. Los valores van como parámetros."""
    for name, values in filters.items():
        if name not in _INVOICE_FILTERS:
            raise DetailError(f"No se pueden filtrar las facturas por «{name}».")
        if not values or len(values) > 500:
            raise DetailError("Cada filtro debe tener entre 1 y 500 valores.")
        names = []
        for index, value in enumerate(values):
            key = f"{name}_{index}"
            params[key] = value
            names.append(f":{key}")
        where.append(f"{_INVOICE_FILTERS[name]} IN ({', '.join(names)})")
    if buckets:
        names = []
        for index, bucket in enumerate(buckets):
            params[f"tramo_{index}"] = bucket
            names.append(f":tramo_{index}")
        where.append(f"({AGING_SQL}) IN ({', '.join(names)})")


class InvoicesIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    tipo: Literal["venta", "compra"]
    periodo: PeriodIn
    # Solo facturas con saldo pendiente, de cualquier fecha: es una foto de hoy.
    pendientes: bool = False
    filtros: dict[str, list[int]] = Field(default_factory=dict)
    # Tramos de antigüedad del vencimiento, respecto a hoy.
    tramos: list[AgingBucket] = Field(default_factory=list, max_length=5)
    busqueda: str | None = Field(default=None, max_length=100)
    orden: Literal["fecha", "vencimiento", "importe", "pendiente", "contacto"] = "fecha"
    sentido: Literal["asc", "desc"] = "desc"
    limite: int = Field(default=200, gt=0, le=MAX_ROWS)
    desplazamiento: int = Field(default=0, ge=0, le=1_000_000)


def invoices(db: Session, tenant: uuid.UUID, request: InvoicesIn) -> dict[str, Any]:
    limit_statement_time(db)
    period = Period(request.periodo.desde, request.periodo.hasta)
    where = ["f.tenant_id = :t", "f.tipo = :tipo"]
    params: dict[str, Any] = {"t": tenant, "tipo": request.tipo}
    if request.pendientes:
        where.append("f.pendiente <> 0")
    else:
        where.append("f.fecha BETWEEN :desde AND :hasta")
        params.update(desde=period.start, hasta=period.end)
    _invoice_filters(request.filtros, list(request.tramos), where, params)
    if request.busqueda and request.busqueda.strip():
        params["q"] = like_pattern(request.busqueda.strip())
        where.append("(f.numero ILIKE :q OR p.name ILIKE :q OR f.comercial ILIKE :q)")

    joins = (
        "FROM mart.fact_facturas f "
        "LEFT JOIN raw.res_partner p ON p.tenant_id = f.tenant_id AND p.odoo_id = f.contacto_id "
    )
    condition = " AND ".join(where)
    direction = "ASC" if request.sentido == "asc" else "DESC"
    order = f"{_INVOICE_ORDER[request.orden]} {direction} NULLS LAST, f.factura_id {direction}"

    totals = db.execute(
        text(
            f"SELECT count(*), COALESCE(sum(f.base), 0), COALESCE(sum(f.total), 0), "
            f"COALESCE(sum(f.pendiente), 0) {joins} WHERE {condition}"
        ),
        params,
    ).one()
    rows = db.execute(
        text(
            f"SELECT f.factura_id, f.numero, f.rectificativa, f.fecha, f.vencimiento, f.contacto_id, "
            f"p.name, f.comercial, f.base, f.total, f.pendiente, "
            f"CASE WHEN f.pendiente <> 0 AND f.vencimiento < CURRENT_DATE "
            f"THEN CURRENT_DATE - f.vencimiento ELSE 0 END "
            f"{joins} WHERE {condition} ORDER BY {order} LIMIT :limite OFFSET :desplazamiento"
        ),
        {**params, "limite": request.limite, "desplazamiento": request.desplazamiento},
    ).all()

    base = db.execute(
        text("SELECT url FROM odoo_connections WHERE tenant_id = :t"), {"t": tenant}
    ).scalar_one_or_none()
    base = base.rstrip("/") if base else None

    return {
        "filas": [
            {
                "factura_id": row[0],
                "numero": row[1],
                "rectificativa": bool(row[2]),
                "fecha": row[3].isoformat() if row[3] else None,
                "vencimiento": row[4].isoformat() if row[4] else None,
                "contacto_id": row[5],
                "contacto": row[6],
                "comercial": row[7],
                "base": _text(row[8]),
                "total": _text(row[9]),
                "pendiente": _text(row[10]),
                "dias_vencida": int(row[11] or 0),
                "url_odoo": f"{base}/web#id={row[0]}&model=account.move&view_type=form"
                if base
                else None,
            }
            for row in rows
        ],
        "total": {
            "filas": int(totals[0]),
            "base": _text(totals[1]),
            "total": _text(totals[2]),
            "pendiente": _text(totals[3]),
        },
        "metadatos": {
            "limite": request.limite,
            "desplazamiento": request.desplazamiento,
            "truncado": int(totals[0]) > request.desplazamiento + len(rows),
        },
    }


# --- Facturas pendientes: resumen para decidir ------------------------------------------------


class PendingIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    tipo: Literal["venta", "compra"]
    filtros: dict[str, list[int]] = Field(default_factory=dict)
    tramos: list[AgingBucket] = Field(default_factory=list, max_length=5)
    contactos: int = Field(default=10, gt=0, le=50)


def pending_summary(db: Session, tenant: uuid.UUID, request: PendingIn) -> dict[str, Any]:
    limit_statement_time(db)
    """Foto de hoy de lo pendiente de cobro o de pago: totales, antigüedad y contactos."""
    params: dict[str, Any] = {"t": tenant, "tipo": request.tipo}
    base = ["f.tenant_id = :t", "f.tipo = :tipo", "f.pendiente <> 0"]
    # El desglose por antigüedad no se filtra por tramo: sirve para elegirlo.
    scope = list(base)
    _invoice_filters(request.filtros, [], scope, params)
    narrowed = list(base)
    narrowed_params = dict(params)
    _invoice_filters(request.filtros, list(request.tramos), narrowed, narrowed_params)
    condition = " AND ".join(narrowed)

    totals = db.execute(
        text(
            "SELECT count(*), COALESCE(sum(f.pendiente), 0), "
            "COALESCE(sum(f.pendiente) FILTER (WHERE f.vencimiento < CURRENT_DATE), 0), "
            "count(*) FILTER (WHERE f.vencimiento < CURRENT_DATE), "
            "COALESCE(sum(f.pendiente) FILTER (WHERE f.vencimiento BETWEEN CURRENT_DATE "
            "                                   AND CURRENT_DATE + 7), 0), "
            "count(*) FILTER (WHERE f.vencimiento BETWEEN CURRENT_DATE AND CURRENT_DATE + 7), "
            "count(DISTINCT f.contacto_id), "
            "COALESCE(max(CURRENT_DATE - f.vencimiento) "
            "         FILTER (WHERE f.vencimiento < CURRENT_DATE AND f.pendiente > 0), 0) "
            f"FROM mart.fact_facturas f WHERE {condition}"
        ),
        narrowed_params,
    ).one()
    buckets = {
        row[0]: (row[1], int(row[2]))
        for row in db.execute(
            text(
                f"SELECT {AGING_SQL}, COALESCE(sum(f.pendiente), 0), count(*) "
                f"FROM mart.fact_facturas f WHERE {' AND '.join(scope)} GROUP BY 1"
            ),
            params,
        )
    }
    contacts = db.execute(
        text(
            "SELECT f.contacto_id, COALESCE(p.name, 'Sin contacto'), sum(f.pendiente), "
            "COALESCE(sum(f.pendiente) FILTER (WHERE f.vencimiento < CURRENT_DATE), 0), "
            "count(*), "
            "COALESCE(max(CURRENT_DATE - f.vencimiento) "
            "         FILTER (WHERE f.vencimiento < CURRENT_DATE), 0) "
            "FROM mart.fact_facturas f "
            "LEFT JOIN raw.res_partner p "
            "       ON p.tenant_id = f.tenant_id AND p.odoo_id = f.contacto_id "
            f"WHERE {condition} GROUP BY 1, 2 ORDER BY 3 DESC, 1 LIMIT :n"
        ),
        {**narrowed_params, "n": request.contactos},
    ).all()
    return {
        "tipo": request.tipo,
        "total": {
            "facturas": int(totals[0]),
            "pendiente": _text(totals[1]),
            "vencido": _text(totals[2]),
            "facturas_vencidas": int(totals[3]),
            "vence_en_7_dias": _text(totals[4]),
            "facturas_en_7_dias": int(totals[5]),
            "contactos": int(totals[6]),
            "max_dias_vencida": int(totals[7] or 0),
        },
        "tramos": [
            {
                "id": bucket,
                "nombre": label,
                "pendiente": _text(buckets.get(bucket, (Decimal(0), 0))[0]),
                "facturas": buckets.get(bucket, (Decimal(0), 0))[1],
            }
            for bucket, label in AGING_LABELS.items()
        ],
        "contactos": [
            {
                "id": row[0],
                "nombre": row[1],
                "pendiente": _text(row[2]),
                "vencido": _text(row[3]),
                "facturas": int(row[4]),
                "max_dias_vencida": int(row[5] or 0),
            }
            for row in contacts
        ],
    }


# --- Valores de una dimensión ----------------------------------------------------------------

# Dimensión -> (tabla, columna del identificador, expresión del nombre). SQL fijo, nunca de la petición.
_DIMENSION_VALUES: dict[str, tuple[str, str, str]] = {
    "empresa": ("mart.dim_empresa", "empresa_id", "nombre"),
    "cuenta": ("mart.dim_cuenta", "cuenta_id", "codigo || ' ' || nombre"),
    "diario": ("mart.dim_diario", "diario_id", "nombre"),
    "cliente": ("mart.dim_cliente", "cliente_id", "nombre"),
    "proveedor": ("mart.dim_proveedor", "proveedor_id", "nombre"),
    "contacto": ("raw.res_partner", "odoo_id", "name"),
    "producto": ("mart.dim_producto", "producto_id", "nombre"),
    "categoria": ("mart.dim_producto", "categoria_id", "COALESCE(categoria_completa, categoria)"),
    "comercial": ("mart.dim_cliente", "comercial_id", "comercial"),
}


class DimensionValuesIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    dimension: str = Field(max_length=40)
    busqueda: str = Field(default="", max_length=100)
    limite: int = Field(default=10, gt=0, le=50)


def dimension_values(
    db: Session, tenant: uuid.UUID, catalog: Catalog, request: DimensionValuesIn
) -> dict[str, Any]:
    """Resuelve un nombre («el cliente Acme») al identificador con el que se filtra."""
    limit_statement_time(db)
    search = request.busqueda.strip()
    if request.dimension == "linea":
        lines = [
            {"id": line.id, "nombre": line.nombre}
            for line in catalog.lineas.values()
            if search.lower() in line.nombre.lower() or search.lower() in line.id
        ]
        return {"dimension": "linea", "valores": lines[: request.limite]}
    if request.dimension not in _DIMENSION_VALUES:
        raise DetailError(f"No se pueden buscar valores de la dimensión «{request.dimension}».")
    table, id_column, label = _DIMENSION_VALUES[request.dimension]
    rows = db.execute(
        text(
            f"SELECT DISTINCT {id_column}, {label} AS nombre FROM {table} "
            f"WHERE tenant_id = :t AND {id_column} IS NOT NULL AND {label} IS NOT NULL "
            f"AND ({label}) ILIKE :q ORDER BY nombre LIMIT :limite"
        ),
        {"t": tenant, "q": like_pattern(search), "limite": request.limite},
    ).all()
    return {
        "dimension": request.dimension,
        "valores": [{"id": row[0], "nombre": row[1]} for row in rows],
    }
