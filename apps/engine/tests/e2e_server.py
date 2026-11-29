"""Motor para las pruebas de extremo a extremo.

Es el motor de verdad, con su base de datos y sus migraciones; lo único simulado es Odoo, que
se sustituye por el mismo servidor falso de los tests. Así el recorrido completo de la interfaz
(conexión, sincronización, cuadre e informes) se prueba sin depender de un Odoo real.

    uv run python -m tests.e2e_server
"""

import os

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
    fake = FakeOdoo(models=models)
    app.dependency_overrides[get_client_factory] = lambda: fake.factory
    uvicorn.run(
        app, host="127.0.0.1", port=int(os.environ.get("PORT", "8012")), log_level="warning"
    )


if __name__ == "__main__":
    main()
