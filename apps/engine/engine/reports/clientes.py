"""Buscador de clientes (CLI-1): quién ha facturado, con lo justo para elegir uno.

Lee de la copia de PostgreSQL (`mart.fact_facturas`, las facturas de venta publicadas), nunca de
Odoo en vivo. El cliente es el contacto comercial de la factura, el mismo identificador que usan
las métricas con el filtro de cliente: lo que se elige aquí es lo que filtra después la ficha.

La búsqueda no distingue mayúsculas ni tildes, y cada palabra tiene que aparecer en el nombre. El
NIF se busca sin espacios, puntos ni guiones. Solo aparecen contactos con facturas de venta: un
contacto sin facturar no tiene informe que enseñar. No hay referencia interna del contacto porque
la sincronización no la copia.
"""

import re
import unicodedata
import uuid
from datetime import date, timedelta
from decimal import ROUND_HALF_EVEN, Decimal
from typing import Any

from sqlalchemy import text
from sqlalchemy.orm import Session

MAX_LIMIT = 50
MAX_WORDS = 5
MIN_VAT = 3
# Letras con tilde que la búsqueda trata como su letra base (en SQL y en Python por igual).
ACCENTED = "áàäâãéèëêíìïîóòöôõúùüûñç"
PLAIN = "aaaaaeeeeiiiiooooouuuunc"


def plain(value: str) -> str:
    """Minúsculas y sin tildes: lo que se compara."""
    folded = unicodedata.normalize("NFC", value).casefold()
    return folded.translate(str.maketrans(ACCENTED, PLAIN))


def like_escaped(value: str) -> str:
    """Texto literal para `LIKE ... ESCAPE '\\'`: `%`, `_` y la barra no son comodines."""
    return value.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")


def money(value: Decimal) -> str:
    """Importe a céntimos como texto: los importes nunca viajan como número."""
    return format(value.quantize(Decimal("0.01"), rounding=ROUND_HALF_EVEN), "f")


def tax_id(value: str) -> str:
    """NIF sin separadores y en mayúsculas: «b-70.555 461» -> «B70555461»."""
    return re.sub(r"[^A-Z0-9]", "", value.upper())


def search_clients(
    db: Session,
    tenant: uuid.UUID,
    query: str,
    limit: int,
    today: date,
    salesperson: int | None = None,
    only: int | None = None,
) -> dict[str, Any]:
    """Clientes con facturas de venta que encajan con la búsqueda; sin búsqueda, los de más
    facturación. `salesperson` limita a las facturas de un comercial (ámbito de su cartera)."""
    limit = max(1, min(limit, MAX_LIMIT))
    words = [w for w in plain(query).split() if w][:MAX_WORDS]
    vat = tax_id(query)
    params: dict[str, Any] = {
        "t": tenant,
        "since": today - timedelta(days=365),
        "sales": salesperson,
        "only": only,
        "limit": limit,
        "vat": f"%{vat}%",
        "first": f"{like_escaped(words[0])}%" if words else "",
    }
    name_sql = f"translate(lower(coalesce(p.name, '')), '{ACCENTED}', '{PLAIN}')"
    vat_sql = "regexp_replace(upper(coalesce(p.vat, '')), '[^A-Z0-9]', '', 'g')"
    clauses = []
    for index, word in enumerate(words):
        params[f"w{index}"] = f"%{like_escaped(word)}%"
        clauses.append(f"{name_sql} LIKE :w{index} ESCAPE '\\'")
    conditions = []
    if words:
        by_name = " AND ".join(clauses)
        by_vat = f" OR {vat_sql} LIKE :vat" if len(vat) >= MIN_VAT else ""
        conditions.append(f"(({by_name}){by_vat})")
    if only is not None:
        conditions.append("p.odoo_id = :only")
    match = f"WHERE {' AND '.join(conditions)}" if conditions else ""
    rows = db.execute(
        text(
            "WITH v AS ("  # noqa: S608
            "  SELECT f.contacto_id, count(*) AS facturas, max(f.fecha) AS ultima,"
            "         sum(CASE WHEN f.fecha > :since THEN f.base ELSE 0 END) AS facturacion,"
            "         sum(f.pendiente) AS pendiente"
            "    FROM mart.fact_facturas f"
            "   WHERE f.tenant_id = :t AND f.tipo = 'venta' AND f.contacto_id IS NOT NULL"
            "     AND (CAST(:sales AS bigint) IS NULL OR f.comercial_id = :sales)"
            "   GROUP BY f.contacto_id) "
            "SELECT p.odoo_id, p.name, p.vat, v.facturas, v.ultima, v.facturacion, v.pendiente,"
            "       count(*) OVER () AS total "
            "  FROM v JOIN raw.res_partner p ON p.tenant_id = :t AND p.odoo_id = v.contacto_id "
            f"{match} "
            f"ORDER BY ({name_sql} LIKE :first ESCAPE '\\') DESC, v.facturacion DESC, "
            "p.name, p.odoo_id "
            "LIMIT :limit"
        ),
        params,
    ).all()
    return {
        "consulta": query.strip(),
        "limite": limit,
        "total": int(rows[0][7]) if rows else 0,
        "clientes": [
            {
                "id": int(r[0]),
                "nombre": r[1] or f"Contacto {int(r[0])}",
                "nif": r[2] or None,
                "facturas": int(r[3]),
                "ultima_factura": r[4].isoformat() if r[4] else None,
                "facturacion_12m": money(r[5]),
                "pendiente": money(r[6]),
            }
            for r in rows
        ],
        "nota": "Solo contactos con facturas de venta publicadas. Facturación de los últimos 12"
        " meses sin impuestos; pendiente de cobro a hoy.",
    }


def client_summary(
    db: Session, tenant: uuid.UUID, client: int, today: date, salesperson: int | None = None
) -> dict[str, Any] | None:
    """Cabecera de un cliente (el mismo resumen que da la búsqueda), o None si no ha facturado o
    no está en el ámbito del usuario."""
    found = search_clients(db, tenant, "", 1, today, salesperson, only=client)
    rows: list[dict[str, Any]] = found["clientes"]
    return rows[0] if rows else None
