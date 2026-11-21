"""Plan de cuentas: asigna cada cuenta contable a una línea de informe.

La asignación por defecto sigue el Plan General Contable español por prefijo de código y, si
el código no encaja, el tipo de cuenta de Odoo. Lo que el usuario cambia a mano no se toca.
"""

import uuid

from sqlalchemy import text
from sqlalchemy.orm import Session

from engine.metrics.catalog import Catalog


def default_line(code: str | None, account_type: str | None, catalog: Catalog) -> str | None:
    """Línea por defecto de una cuenta, o None si no se puede deducir."""
    digits = (code or "").strip()
    if digits[:1].isdigit():
        # Gana el prefijo más largo.
        for length in range(len(digits), 0, -1):
            line = catalog.pgc.get(digits[:length])
            if line is not None:
                return line
    return catalog.tipos_odoo.get(account_type or "")


def ensure_account_lines(db: Session, tenant_id: uuid.UUID, catalog: Catalog) -> int:
    """Crea o actualiza las asignaciones por defecto. Devuelve cuántas cuentas quedan sin línea."""
    accounts = db.execute(
        text(
            "SELECT a.odoo_id, a.code, a.account_type, l.linea, l.origen "
            "FROM raw.account_account a "
            "LEFT JOIN account_lines l ON l.tenant_id = a.tenant_id AND l.cuenta_id = a.odoo_id "
            "WHERE a.tenant_id = :tenant"
        ),
        {"tenant": tenant_id},
    ).all()
    rows = []
    unassigned = 0
    for account_id, code, account_type, current, origin in accounts:
        if origin == "manual":
            unassigned += current is None
            continue
        line = default_line(code, account_type, catalog)
        unassigned += line is None
        if origin is None or current != line:
            rows.append({"tenant": tenant_id, "cuenta": account_id, "linea": line})
    if rows:
        db.execute(
            text(
                "INSERT INTO account_lines (tenant_id, cuenta_id, linea, origen) "
                "VALUES (:tenant, :cuenta, :linea, 'defecto') "
                "ON CONFLICT (tenant_id, cuenta_id) DO UPDATE "
                "SET linea = EXCLUDED.linea, updated_at = now() "
                "WHERE account_lines.origen = 'defecto'"
            ),
            rows,
        )
    # Cuentas borradas en Odoo.
    db.execute(
        text(
            "DELETE FROM account_lines l WHERE l.tenant_id = :tenant AND NOT EXISTS ("
            "SELECT 1 FROM raw.account_account a "
            "WHERE a.tenant_id = l.tenant_id AND a.odoo_id = l.cuenta_id)"
        ),
        {"tenant": tenant_id},
    )
    return unassigned
