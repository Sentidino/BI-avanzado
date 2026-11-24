"""Prueba de cuadre: el balance de sumas y saldos de `mart` frente al de Odoo.

Para cada empresa y cada mes se compara, cuenta a cuenta, el debe y el haber de los apuntes
contabilizados. Deben coincidir al céntimo.
"""

import uuid
from datetime import date
from decimal import Decimal
from typing import Any

from sqlalchemy import delete, text
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session

from engine.models import Reconciliation
from engine.odoo.client import OdooClient

CENT = Decimal("0.01")
MAX_DIFFERENCES = 50


def next_month(period: date) -> date:
    return date(period.year + (period.month == 12), period.month % 12 + 1, 1)


def month_range(first: date, last: date) -> list[date]:
    months, current = [], first.replace(day=1)
    while current <= last:
        months.append(current)
        current = next_month(current)
    return months


# Un apunte con el año mal tecleado (0202, 2203) no puede generar miles de meses que cuadrar.
EARLIEST_PERIOD = date(1990, 1, 1)
YEARS_AHEAD = 5


def sane_bounds(first: date, last: date) -> tuple[date, date]:
    latest = date(date.today().year + YEARS_AHEAD, 12, 31)
    return max(first, EARLIEST_PERIOD), min(last, latest)


def _cents(value: Any) -> Decimal:
    return Decimal(str(value or 0)).quantize(CENT)


def odoo_date_bounds(client: OdooClient) -> tuple[date, date] | None:
    """Primera y última fecha con apuntes contabilizados en Odoo."""
    domain = [("parent_state", "=", "posted")]
    first = client.search_read("account.move.line", domain, ["date"], limit=1, order="date asc")
    last = client.search_read("account.move.line", domain, ["date"], limit=1, order="date desc")
    if not first or not last or not first[0].get("date"):
        return None
    return date.fromisoformat(first[0]["date"]), date.fromisoformat(last[0]["date"])


def odoo_trial_balance(
    client: OdooClient, company_id: int, period: date
) -> dict[int, tuple[Decimal, Decimal]]:
    rows = client.read_group(
        "account.move.line",
        [
            ("parent_state", "=", "posted"),
            ("company_id", "=", company_id),
            ("date", ">=", period.isoformat()),
            ("date", "<", next_month(period).isoformat()),
        ],
        ["account_id"],
        ["debit:sum", "credit:sum"],
    )
    result: dict[int, tuple[Decimal, Decimal]] = {}
    for row in rows:
        account = row.get("account_id")
        account_id = int(account[0]) if isinstance(account, list | tuple) and account else 0
        result[account_id] = (_cents(row.get("debit:sum")), _cents(row.get("credit:sum")))
    return result


def mart_trial_balance(
    db: Session, tenant_id: uuid.UUID, company_id: int, period: date
) -> dict[int, tuple[Decimal, Decimal]]:
    rows = db.execute(
        text(
            "SELECT COALESCE(cuenta_id, 0), SUM(debe), SUM(haber) FROM mart.agg_asientos_mes "
            "WHERE tenant_id = :tenant AND empresa_id = :company AND mes = :period "
            "GROUP BY 1"
        ),
        {"tenant": tenant_id, "company": company_id, "period": period},
    ).all()
    return {int(account): (_cents(debit), _cents(credit)) for account, debit, credit in rows}


def reconcile_period(
    db: Session,
    client: OdooClient,
    tenant_id: uuid.UUID,
    run_id: int,
    company_id: int,
    period: date,
) -> bool:
    """Compara un mes de una empresa y guarda el resultado. Devuelve si cuadra."""
    odoo = odoo_trial_balance(client, company_id, period)
    mart = mart_trial_balance(db, tenant_id, company_id, period)
    zero = (Decimal(0), Decimal(0))
    differences = [
        {
            "account_id": account,
            "odoo_debit": str(odoo.get(account, zero)[0]),
            "odoo_credit": str(odoo.get(account, zero)[1]),
            "mart_debit": str(mart.get(account, zero)[0]),
            "mart_credit": str(mart.get(account, zero)[1]),
        }
        for account in sorted({*odoo, *mart})
        if odoo.get(account, zero) != mart.get(account, zero)
    ]
    values = {
        "tenant_id": tenant_id,
        "company_id": company_id,
        "period": period,
        "run_id": run_id,
        "ok": not differences,
        "odoo_debit": sum((v[0] for v in odoo.values()), Decimal(0)),
        "odoo_credit": sum((v[1] for v in odoo.values()), Decimal(0)),
        "mart_debit": sum((v[0] for v in mart.values()), Decimal(0)),
        "mart_credit": sum((v[1] for v in mart.values()), Decimal(0)),
        "differences": differences[:MAX_DIFFERENCES],
    }
    statement = insert(Reconciliation).values(**values)
    db.execute(
        statement.on_conflict_do_update(
            index_elements=["tenant_id", "company_id", "period"],
            set_={
                **{
                    k: v
                    for k, v in values.items()
                    if k not in ("tenant_id", "company_id", "period")
                },
                "checked_at": text("now()"),
            },
        )
    )
    return not differences


def clear_stale(db: Session, tenant_id: uuid.UUID, run_id: int) -> None:
    """Quita los resultados de periodos que ya no existen (de pasadas anteriores)."""
    db.execute(
        delete(Reconciliation).where(
            Reconciliation.tenant_id == tenant_id, Reconciliation.run_id != run_id
        )
    )
