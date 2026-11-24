"""Datos de prueba del módulo de CRM: oportunidades, pedidos y objetivos en las tablas raw."""

from datetime import date
from decimal import Decimal
from typing import Any

from sqlalchemy import Engine, text

BEA, LUIS = 7, 8


def insert(engine: Engine, table: str, **row: Any) -> None:
    columns = ", ".join(row)
    params = ", ".join(f":{key}" for key in row)
    with engine.begin() as conn:
        conn.execute(text(f"INSERT INTO {table} ({columns}) VALUES ({params})"), row)  # noqa: S608


def opportunity(engine: Engine, tenant: str, odoo_id: int, **values: Any) -> None:
    insert(
        engine,
        "raw.crm_lead",
        **{
            "tenant_id": tenant,
            "odoo_id": odoo_id,
            "name": f"Oportunidad {odoo_id}",
            "type": "opportunity",
            "user_id": BEA,
            "user_id_name": "Beatriz",
            "probability": Decimal(50),
            "expected_revenue": Decimal(0),
            "active": True,
            "won_status": "pending",
            "company_id": 1,
            **values,
        },
    )


def order(engine: Engine, tenant: str, odoo_id: int, amount: str, day: date, **values: Any) -> None:
    insert(
        engine,
        "raw.sale_order",
        tenant_id=tenant,
        odoo_id=odoo_id,
        name=f"S{odoo_id}",
        state=values.pop("state", "sale"),
        date_order=day,
        user_id=values.pop("user_id", BEA),
        user_id_name=values.pop("user_id_name", "Beatriz"),
        company_id=1,
        currency_rate=Decimal(1),
        **values,
    )
    insert(
        engine,
        "raw.sale_order_line",
        tenant_id=tenant,
        odoo_id=odoo_id * 10,
        order_id=odoo_id,
        price_subtotal=Decimal(amount),
        company_id=1,
    )


def target(engine: Engine, tenant: str, person: int, month: date, amount: str) -> None:
    insert(
        engine,
        "sales_targets",
        tenant_id=tenant,
        comercial_id=person,
        mes=month,
        importe=Decimal(amount),
    )
