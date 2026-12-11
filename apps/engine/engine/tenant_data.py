"""Derechos sobre los datos de un cliente: exportarlos y borrarlos por completo.

Las tablas se descubren en la base de datos: cualquier tabla con `tenant_id` entra en el
borrado, también las que se añadan en el futuro. Así ninguna tabla nueva se queda atrás.
"""

import base64
import uuid
from datetime import date, datetime
from decimal import Decimal
from typing import Any

from sqlalchemy import text
from sqlalchemy.orm import Session

from engine.sync.mart import MART_SCHEMA, MART_VIEWS, refresh_view

# Columnas que nunca salen de la base de datos, ni siquiera hacia el propio cliente.
SECRET_COLUMNS: dict[str, frozenset[str]] = {
    "users": frozenset({"password_hash"}),
    "odoo_connections": frozenset({"api_key_encrypted"}),
}

# La copia de Odoo (esquemas raw y mart) no se exporta: es el contenido del propio Odoo del
# cliente, que ya lo tiene, y en un cliente grande son millones de filas.
EXPORT_SCHEMAS = ("public",)
DELETE_SCHEMAS = ("raw", "public")


# Tablas propias que solo tienen sentido con la copia de Odoo de la que salen: guardan
# identificadores de ese Odoo (cuentas, contactos, comerciales) o cifras calculadas con él.
ODOO_DERIVED_TABLES = (
    "sync_state",
    "sync_runs",
    "reconciliations",
    "account_lines",
    "forecasts",
    "pipeline_snapshots",
    # La revisión de BI+ y sus hallazgos se calcularon con la copia borrada (sus evidencias y
    # su historial caen en cascada); la siguiente revisión los vuelve a calcular.
    "audit_findings",
    "audit_runs",
    # Análisis financiero II: ejecuciones y previsiones emitidas con la copia borrada.
    "af2_runs",
    "af2_claims",
    "af2_statements",
    "af2_forecast_issues",
    # Los supuestos apuntan a facturas de la copia borrada.
    "af2_assumption_sets",
)
RESET_CONFIRMATION = "BORRAR"


class TenantDataError(ValueError):
    pass


def reset_odoo_copy(db: Session, tenant: uuid.UUID) -> dict[str, int]:
    """Borra la copia de Odoo del cliente y lo que se calculó con ella; conserva lo demás.

    Hace falta al cambiar a otro Odoo: los identificadores internos de dos Odoo distintos
    coinciden por casualidad (la cuenta 524 de uno no es la 524 del otro) y, si se mezclan,
    las cifras no son de nadie. Usuarios, informes, ajustes y el trabajo propio se quedan; la
    siguiente sincronización vuelve a copiar todo desde cero. No hace commit.
    """
    deleted: dict[str, int] = {}
    for schema, table in tenant_tables(db, ("raw",)):
        result = db.execute(
            text(f"DELETE FROM {_quoted(schema)}.{_quoted(table)} WHERE tenant_id = :t"),
            {"t": tenant},
        )
        deleted[f"{schema}.{table}"] = int(getattr(result, "rowcount", 0) or 0)
    existing = {table for schema, table in tenant_tables(db, ("public",))}
    for table in ODOO_DERIVED_TABLES:
        if table not in existing:
            continue
        result = db.execute(
            text(f"DELETE FROM public.{_quoted(table)} WHERE tenant_id = :t"), {"t": tenant}
        )
        deleted[f"public.{table}"] = int(getattr(result, "rowcount", 0) or 0)
    # El modelo analítico guarda sus cifras: sin recalcularlo seguiría enseñando lo borrado.
    for view in MART_VIEWS:
        refresh_view(db, view)
    return deleted


def tenant_tables(db: Session, schemas: tuple[str, ...]) -> list[tuple[str, str]]:
    """(esquema, tabla) de todas las tablas que guardan datos de un cliente."""
    rows = db.execute(
        text(
            "SELECT c.table_schema, c.table_name FROM information_schema.columns c "
            "JOIN information_schema.tables t "
            "  ON t.table_schema = c.table_schema AND t.table_name = c.table_name "
            "WHERE c.column_name = 'tenant_id' AND t.table_type = 'BASE TABLE' "
            "  AND c.table_schema = ANY(:schemas) "
            "ORDER BY c.table_schema, c.table_name"
        ),
        {"schemas": list(schemas)},
    ).all()
    return [(str(row[0]), str(row[1])) for row in rows]


def _columns(db: Session, schema: str, table: str) -> list[str]:
    rows = db.execute(
        text(
            "SELECT column_name FROM information_schema.columns "
            "WHERE table_schema = :s AND table_name = :t ORDER BY ordinal_position"
        ),
        {"s": schema, "t": table},
    ).all()
    hidden = SECRET_COLUMNS.get(table, frozenset())
    return [str(row[0]) for row in rows if row[0] not in hidden]


def _plain(value: Any) -> Any:
    """Valores que se pueden escribir en JSON. Los importes van como texto, nunca como float."""
    if isinstance(value, Decimal):
        return format(value, "f")
    if isinstance(value, datetime | date):
        return value.isoformat()
    if isinstance(value, uuid.UUID):
        return str(value)
    if isinstance(value, bytes | memoryview):
        return base64.b64encode(bytes(value)).decode()
    return value


def _quoted(name: str) -> str:
    """Los nombres salen de information_schema, no de la petición; aun así se entrecomillan."""
    return '"' + name.replace('"', '""') + '"'


def export_tenant(db: Session, tenant: uuid.UUID) -> dict[str, Any]:
    """Todo lo que la app guarda de un cliente, salvo contraseñas y claves cifradas."""
    exists = db.execute(text("SELECT name FROM tenants WHERE id = :t"), {"t": tenant}).scalar()
    if exists is None:
        raise TenantDataError("Ese cliente no existe.")
    tables: dict[str, list[dict[str, Any]]] = {}
    for schema, table in [("public", "tenants"), *tenant_tables(db, EXPORT_SCHEMAS)]:
        columns = _columns(db, schema, table)
        where = "id = :t" if table == "tenants" else "tenant_id = :t"
        rows = db.execute(
            text(
                f"SELECT {', '.join(_quoted(c) for c in columns)} "
                f"FROM {_quoted(schema)}.{_quoted(table)} WHERE {where}"
            ),
            {"t": tenant},
        ).all()
        tables[table] = [
            {column: _plain(value) for column, value in zip(columns, row, strict=True)}
            for row in rows
        ]
    return {
        "formato": "sentidino-bi/datos-cliente",
        "version": 1,
        "generado": datetime.now().astimezone().isoformat(),
        "cliente": str(exists),
        "omitido": {
            "copia_de_odoo": "Las tablas raw y mart son una copia del Odoo del cliente.",
            "secretos": {table: sorted(columns) for table, columns in SECRET_COLUMNS.items()},
        },
        "tablas": tables,
    }


def delete_tenant(db: Session, tenant: uuid.UUID, confirmation: str) -> dict[str, int]:
    """Borra todo lo del cliente: la copia de Odoo, sus datos propios y el propio cliente.

    Pide el nombre exacto del cliente para que no se pueda borrar por error. Devuelve cuántas
    filas se han borrado de cada tabla. Las vistas del modelo analítico se recalculan al final:
    si no, seguirían guardando sus cifras.
    """
    name = db.execute(text("SELECT name FROM tenants WHERE id = :t"), {"t": tenant}).scalar()
    if name is None:
        raise TenantDataError("Ese cliente no existe.")
    if confirmation.strip() != str(name):
        raise TenantDataError("Para borrar, escribe el nombre del cliente tal como aparece.")

    deleted: dict[str, int] = {}
    tables = tenant_tables(db, DELETE_SCHEMAS)
    # Primero la copia de Odoo, que no depende de nada; después lo propio de la app.
    for schema, table in tables:
        if schema == "raw":
            result = db.execute(
                text(f"DELETE FROM {_quoted(schema)}.{_quoted(table)} WHERE tenant_id = :t"),
                {"t": tenant},
            )
            deleted[f"{schema}.{table}"] = int(getattr(result, "rowcount", 0) or 0)
    for schema, table in tables:
        if schema == "public":
            count = db.execute(
                text(
                    f"SELECT count(*) FROM {_quoted(schema)}.{_quoted(table)} WHERE tenant_id = :t"
                ),
                {"t": tenant},
            ).scalar_one()
            deleted[f"{schema}.{table}"] = int(count)
    # Las tablas propias cuelgan del cliente con borrado en cascada.
    db.execute(text("DELETE FROM tenants WHERE id = :t"), {"t": tenant})
    deleted["public.tenants"] = 1

    left = [
        f"{schema}.{table}"
        for schema, table in tables
        if db.execute(
            text(f"SELECT 1 FROM {_quoted(schema)}.{_quoted(table)} WHERE tenant_id = :t LIMIT 1"),
            {"t": tenant},
        ).first()
    ]
    if left:
        db.rollback()
        raise TenantDataError("No se ha podido borrar todo: " + ", ".join(left))

    for view in MART_VIEWS:
        refresh_view(db, view)
    still = [
        view
        for view in MART_VIEWS
        if db.execute(
            text(f"SELECT 1 FROM {MART_SCHEMA}.{view} WHERE tenant_id = :t LIMIT 1"),
            {"t": tenant},
        ).first()
    ]
    if still:
        db.rollback()
        raise TenantDataError("Quedan datos en el modelo analítico: " + ", ".join(still))
    db.commit()
    return deleted
