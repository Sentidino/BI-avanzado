"""Motor para las pruebas de extremo a extremo.

Es el motor de verdad, con su base de datos y sus migraciones; lo único simulado es Odoo, que
se sustituye por el mismo servidor falso de los tests. Así el recorrido completo de la interfaz
(conexión, sincronización, cuadre e informes) se prueba sin depender de un Odoo real.

    uv run python -m tests.e2e_server
"""

import os
from typing import Any

import uvicorn
from alembic import command
from sqlalchemy import text

from engine.db import get_engine
from engine.main import app
from engine.migrate import alembic_config
from engine.routers.odoo import get_client_factory
from tests.support.dataset import accounting_models
from tests.support.fake_odoo import FakeOdoo


def reset_database() -> None:
    """Cada ejecución empieza con la base vacía: el recorrido incluye la instalación inicial."""
    with get_engine().begin() as conn:
        for schema in ("mart", "raw", "public"):
            conn.execute(text(f"DROP SCHEMA IF EXISTS {schema} CASCADE"))
        conn.execute(text("CREATE SCHEMA public"))
    command.upgrade(alembic_config(), "head")


def _add_opening_cash(models: dict[str, list[dict[str, Any]]], stamp: str) -> None:
    """Asiento de apertura de Empresa Demo: 20.000 € en el banco contra capital.

    Sin saldo de bancos, la tesorería a 13 semanas no tiene de dónde partir y el recorrido solo
    vería la salida «sin datos».
    """
    eur = [125, "EUR"]
    company = [1, "Empresa Demo"]
    journal = [2, "Banco"]
    models["account.account"].append(
        {"id": 100, "code": "100000", "name": "Capital social", "account_type": "equity"}
    )
    models["account.move"].append(
        {
            "id": 90,
            "name": "APE/0001",
            "move_type": "entry",
            "state": "posted",
            "date": "2026-01-02",
            "invoice_date": False,
            "partner_id": False,
            "journal_id": journal,
            "company_id": company,
            "currency_id": eur,
            "amount_untaxed": 0.0,
            "amount_tax": 0.0,
            "amount_total": 20000.0,
            "payment_state": "not_paid",
            "create_date": stamp,
            "write_date": stamp,
        }
    )
    for line_id, account, debit, credit in ((900, 572, 20000.0, 0.0), (901, 100, 0.0, 20000.0)):
        models["account.move.line"].append(
            {
                "id": line_id,
                "move_id": [90, "APE/0001"],
                "move_name": "APE/0001",
                "date": "2026-01-02",
                "parent_state": "posted",
                "account_id": [account, str(account)],
                "partner_id": False,
                "journal_id": journal,
                "company_id": company,
                "currency_id": eur,
                "company_currency_id": eur,
                "debit": debit,
                "credit": credit,
                "balance": debit - credit,
                "amount_currency": debit - credit,
                "name": "Apertura",
                "display_type": "product",
                "analytic_distribution": False,
                "tax_ids": [],
                "tax_tag_ids": [],
                "tax_line_id": False,
                "tax_base_amount": 0.0,
                "subscription_id": False,
                "sale_line_ids": [],
                "create_date": stamp,
                "write_date": stamp,
            }
        )


def main() -> None:
    url = os.environ.get("DATABASE_URL", "")
    # Borra todo: solo se admite una base cuyo nombre diga que es de pruebas.
    if not url.rsplit("/", 1)[-1].split("?")[0].endswith("_e2e"):
        raise SystemExit("DATABASE_URL debe apuntar a una base de datos que termine en «_e2e».")
    reset_database()
    models = accounting_models()
    # Un proyecto de Cliente Uno con un gasto, para ver los costes de proyecto en el ranking.
    stamp = "2026-02-20 10:00:00"
    models["account.account"].append(
        {"id": 620, "code": "620000", "name": "Servicios", "account_type": "expense"}
    )
    for account in models["account.analytic.account"]:
        account["partner_id"] = [10, "Cliente Uno"]
    models["account.analytic.line"] = [
        {
            "id": 1,
            "name": "Subcontrata",
            "date": "2026-02-20",
            "amount": -400.0,
            "account_id": [7, "Proyecto A"],
            "general_account_id": [620, "620000 Servicios"],
            # En Odoo todo apunte analítico lleva su empresa (campo obligatorio).
            "company_id": [1, "Empresa Demo"],
            "partner_id": False,
            "create_date": stamp,
            "write_date": stamp,
        }
    ]
    _add_opening_cash(models, stamp)
    fake = FakeOdoo(models=models)
    app.dependency_overrides[get_client_factory] = lambda: fake.factory
    uvicorn.run(
        app, host="127.0.0.1", port=int(os.environ.get("PORT", "8012")), log_level="warning"
    )


if __name__ == "__main__":
    main()
