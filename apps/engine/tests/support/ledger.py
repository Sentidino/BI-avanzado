"""Libro contable pequeño y conocido para probar las métricas.

Cada test compara el motor con una cifra calculada a mano a partir de estos asientos.
Empresa 1 (EUR), ejercicio natural. Resumen de la empresa 1:

  Enero 2026    ingresos 1.400 (1.000 + 500 - 100 de abono) · coste de ventas 320 (400 - 80)
                personal 350 · otros gastos 150 · amortización 50 · intereses 20
                EBITDA 580 · resultado neto 510
  Febrero 2026  ingresos 2.000 · otros ingresos 30 · impuesto 25 · EBITDA 2.030 · neto 2.005
  Marzo 2026    sin ventas · inversión de 600 en un equipo · préstamo de 2.000 · amortización 10
  Enero 2025    ingresos 1.000 · otros gastos 300 · EBITDA 700

  Bancos        11.210 a fin de 2025 · 10.840 a fin de enero · 11.475 a fin de febrero
                12.875 a fin de marzo

  Flujo de caja (empresa 1)       enero    febrero    marzo    trimestre
    EBITDA                          580      2.030        0        2.610
    - impuesto sobre beneficios       0         25        0           25
    - variación del circulante      930      1.370        0        2.300
    = flujo de caja operativo      -350        635        0          285
    - inversiones                     0          0      600          600
    = flujo de caja libre          -350        635     -600         -315
    + resultado financiero          -20          0        0          -20
    + financiación neta               0          0    2.000        2.000
    = variación de caja            -370        635    1.400        1.665
  Clientes      1.694 a fin de enero · 3.025 a fin de febrero
  Proveedores   363 a fin de 2025 · 1.028,50 a fin de enero · 544,50 a fin de febrero
"""

import uuid
from datetime import date, timedelta
from decimal import Decimal
from typing import Any

from sqlalchemy import Engine, text
from sqlalchemy.orm import Session

from engine.metrics.catalog import get_catalog
from engine.metrics.mapping import ensure_account_lines
from engine.sync.mart import MART_VIEWS, refresh_view

A, B, C, P = 10, 11, 12, 20  # clientes A, B y C (empresa 2); proveedor P

ACCOUNTS = {
    100000: ("Capital social", "equity"),
    217000: ("Equipos informáticos", "asset_fixed"),
    281000: ("Amortización acumulada", "asset_fixed"),
    300000: ("Mercaderías", "asset_current"),
    400000: ("Proveedores", "liability_payable"),
    430000: ("Clientes", "asset_receivable"),
    472000: ("IVA soportado", "asset_current"),
    477000: ("IVA repercutido", "liability_current"),
    170000: ("Deudas a largo plazo con entidades de crédito", "liability_non_current"),
    475200: ("Hacienda Pública, acreedora por impuesto sobre sociedades", "liability_current"),
    572000: ("Bancos", "asset_cash"),
    600000: ("Compras de mercaderías", "expense_direct_cost"),
    610000: ("Variación de existencias", "expense_direct_cost"),
    621000: ("Arrendamientos", "expense"),
    630000: ("Impuesto sobre beneficios", "expense"),
    640000: ("Sueldos y salarios", "expense"),
    662000: ("Intereses de deudas", "expense"),
    681000: ("Amortización del inmovilizado", "expense_depreciation"),
    700000: ("Ventas de mercaderías", "income"),
    705000: ("Prestaciones de servicios", "income"),
    759000: ("Ingresos por servicios diversos", "income_other"),
}

# (fecha, empresa, estado, [(cuenta, debe, haber, contacto)])
ENTRIES: list[tuple[str, int, str, list[tuple[int, str, str, int | None]]]] = [
    ("2025-06-01", 1, "posted", [(572000, "10000", "0", None), (100000, "0", "10000", None)]),
    (
        "2025-01-20",
        1,
        "posted",
        [(430000, "1210", "0", A), (700000, "0", "1000", A), (477000, "0", "210", A)],
    ),
    ("2025-02-10", 1, "posted", [(572000, "1210", "0", A), (430000, "0", "1210", A)]),
    (
        "2025-01-25",
        1,
        "posted",
        [(621000, "300", "0", P), (472000, "63", "0", P), (400000, "0", "363", P)],
    ),
    # --- 2026 ---
    (
        "2026-01-15",
        1,
        "posted",
        [(430000, "1210", "0", A), (700000, "0", "1000", A), (477000, "0", "210", A)],
    ),
    (
        "2026-01-20",
        1,
        "posted",
        [(430000, "605", "0", B), (705000, "0", "500", B), (477000, "0", "105", B)],
    ),
    # Abono a A: reduce ingresos.
    (
        "2026-01-22",
        1,
        "posted",
        [(700000, "100", "0", A), (477000, "21", "0", A), (430000, "0", "121", A)],
    ),
    (
        "2026-01-10",
        1,
        "posted",
        [(600000, "400", "0", P), (472000, "84", "0", P), (400000, "0", "484", P)],
    ),
    ("2026-01-31", 1, "posted", [(640000, "350", "0", None), (572000, "0", "350", None)]),
    (
        "2026-01-31",
        1,
        "posted",
        [(621000, "150", "0", P), (472000, "31.50", "0", P), (400000, "0", "181.50", P)],
    ),
    ("2026-01-31", 1, "posted", [(681000, "50", "0", None), (281000, "0", "50", None)]),
    ("2026-01-31", 1, "posted", [(662000, "20", "0", None), (572000, "0", "20", None)]),
    ("2026-01-31", 1, "posted", [(300000, "80", "0", None), (610000, "0", "80", None)]),
    ("2026-02-05", 1, "posted", [(572000, "1089", "0", A), (430000, "0", "1089", A)]),
    (
        "2026-02-10",
        1,
        "posted",
        [(430000, "2420", "0", A), (700000, "0", "2000", A), (477000, "0", "420", A)],
    ),
    ("2026-02-15", 1, "posted", [(400000, "484", "0", P), (572000, "0", "484", P)]),
    ("2026-02-28", 1, "posted", [(572000, "30", "0", None), (759000, "0", "30", None)]),
    ("2026-02-28", 1, "posted", [(630000, "25", "0", None), (475200, "0", "25", None)]),
    # Marzo: se compra un equipo, se recibe un préstamo a largo plazo y se amortiza.
    ("2026-03-05", 1, "posted", [(217000, "600", "0", None), (572000, "0", "600", None)]),
    ("2026-03-15", 1, "posted", [(572000, "2000", "0", None), (170000, "0", "2000", None)]),
    ("2026-03-31", 1, "posted", [(681000, "10", "0", None), (281000, "0", "10", None)]),
    # Borrador: no cuenta en nada.
    ("2026-03-10", 1, "draft", [(430000, "999", "0", A), (700000, "0", "999", A)]),
    # Empresa 2.
    (
        "2026-01-18",
        2,
        "posted",
        [(430000, "121", "0", C), (700000, "0", "100", C), (477000, "0", "21", C)],
    ),
]


def _today(offset: int) -> date:
    return date.today() + timedelta(days=offset)


def invoices() -> list[dict[str, Any]]:
    """Facturas. Los vencimientos abiertos son relativos a hoy, para probar la antigüedad."""
    return [
        # tipo, fecha, empresa, contacto, base y total firmados como en Odoo, pendiente, vencimiento
        dict(
            id=1,
            t="out_invoice",
            f="2026-01-15",
            c=1,
            p=A,
            base="1000",
            total="1210",
            res="0",
            due=date(2026, 2, 14),
        ),
        # Factura en dólares: los importes firmados ya vienen en la moneda de la empresa.
        dict(
            id=2,
            t="out_invoice",
            f="2026-01-20",
            c=1,
            p=B,
            base="500",
            total="605",
            res="605",
            due=_today(-10),
            cur=2,
        ),
        dict(
            id=3,
            t="out_refund",
            f="2026-01-22",
            c=1,
            p=A,
            base="-100",
            total="-121",
            res="0",
            due=date(2026, 1, 22),
        ),
        dict(
            id=4,
            t="in_invoice",
            f="2026-01-10",
            c=1,
            p=P,
            base="-400",
            total="-484",
            res="0",
            due=date(2026, 2, 9),
        ),
        dict(
            id=6,
            t="in_invoice",
            f="2026-01-31",
            c=1,
            p=P,
            base="-150",
            total="-181.50",
            res="-181.50",
            due=_today(20),
        ),
        dict(
            id=10,
            t="out_invoice",
            f="2026-02-10",
            c=1,
            p=A,
            base="2000",
            total="2420",
            res="2420",
            due=_today(5),
        ),
        dict(
            id=14,
            t="out_invoice",
            f="2026-03-10",
            c=1,
            p=A,
            base="999",
            total="999",
            res="999",
            due=_today(30),
            state="draft",
        ),
        dict(
            id=20,
            t="out_invoice",
            f="2026-01-18",
            c=2,
            p=C,
            base="100",
            total="121",
            res="121",
            due=_today(-100),
        ),
        dict(
            id=25,
            t="out_invoice",
            f="2025-01-20",
            c=1,
            p=A,
            base="1000",
            total="1210",
            res="0",
            due=date(2025, 2, 19),
        ),
        dict(
            id=26,
            t="in_invoice",
            f="2025-01-25",
            c=1,
            p=P,
            base="-300",
            total="-363",
            res="-363",
            due=_today(-45),
        ),
        # Un asiento normal no es una factura.
        dict(
            id=30, t="entry", f="2026-01-31", c=1, p=None, base="0", total="350", res="0", due=None
        ),
    ]


def load_ledger(engine: Engine, tenant: str) -> None:
    """Escribe el libro directamente en `raw`, refresca `mart` y asigna las cuentas."""
    t = uuid.UUID(tenant)
    with Session(engine) as db:

        def run(sql: str, rows: list[dict[str, Any]]) -> None:
            db.execute(text(sql), [{"t": t, **row} for row in rows])

        run(
            "INSERT INTO raw.res_company (tenant_id, odoo_id, name, currency_id, currency_id_name) "
            "VALUES (:t, :id, :name, 1, 'EUR')",
            [{"id": 1, "name": "Empresa Demo"}, {"id": 2, "name": "Filial Lisboa"}],
        )
        run(
            "INSERT INTO raw.res_partner (tenant_id, odoo_id, name, customer_rank, supplier_rank) "
            "VALUES (:t, :id, :name, :cr, :sr)",
            [
                {"id": A, "name": "Cliente A", "cr": 1, "sr": 0},
                {"id": B, "name": "Cliente B", "cr": 1, "sr": 0},
                {"id": C, "name": "Cliente C", "cr": 1, "sr": 0},
                {"id": P, "name": "Proveedor P", "cr": 0, "sr": 1},
            ],
        )
        run(
            "INSERT INTO raw.account_account (tenant_id, odoo_id, code, name, account_type) "
            "VALUES (:t, :id, :code, :name, :type)",
            [{"id": c, "code": str(c), "name": n, "type": ty} for c, (n, ty) in ACCOUNTS.items()],
        )
        run(
            "INSERT INTO raw.account_journal (tenant_id, odoo_id, company_id, code, name, type) "
            "VALUES (:t, 1, 1, 'GEN', 'General', 'general')",
            [{}],
        )
        lines = []
        line_id = 0
        for move_id, (day, company, state, entries) in enumerate(ENTRIES, start=1000):
            for account, debit, credit, partner in entries:
                line_id += 1
                lines.append(
                    {
                        "id": line_id,
                        "move": move_id,
                        "day": date.fromisoformat(day),
                        "c": company,
                        "state": state,
                        "acc": account,
                        "partner": partner,
                        "debit": Decimal(debit),
                        "credit": Decimal(credit),
                        "balance": Decimal(debit) - Decimal(credit),
                    }
                )
        run(
            "INSERT INTO raw.account_move_line (tenant_id, odoo_id, move_id, date, company_id, "
            "parent_state, account_id, partner_id, journal_id, debit, credit, balance, display_type) "
            "VALUES (:t, :id, :move, :day, :c, :state, :acc, :partner, 1, :debit, :credit, :balance, 'product')",
            lines,
        )
        run(
            "INSERT INTO raw.account_move (tenant_id, odoo_id, name, move_type, state, date, "
            "invoice_date, invoice_date_due, company_id, partner_id, commercial_partner_id, "
            "currency_id, amount_untaxed_signed, amount_total_signed, amount_residual_signed, "
            "invoice_user_id, invoice_user_id_name) "
            "VALUES (:t, :id, :name, :type, :state, :day, :day, :due, :c, :p, :p, :cur, :base, "
            ":total, :res, 7, 'Comercial Uno')",
            [
                {
                    "id": i["id"],
                    "name": f"F{i['id']:04d}",
                    "type": i["t"],
                    "state": i.get("state", "posted"),
                    "day": date.fromisoformat(i["f"]),
                    "due": i["due"],
                    "c": i["c"],
                    "p": i["p"],
                    "cur": i.get("cur", 1),
                    "base": Decimal(i["base"]),
                    "total": Decimal(i["total"]),
                    "res": Decimal(i["res"]),
                }
                for i in invoices()
            ],
        )
        # --- Ventas ---
        run(
            "INSERT INTO raw.product_category (tenant_id, odoo_id, name, complete_name) "
            "VALUES (:t, :id, :name, :name)",
            [{"id": 1, "name": "Tornillería"}, {"id": 2, "name": "Servicios"}],
        )
        run(
            "INSERT INTO raw.product_product (tenant_id, odoo_id, name, categ_id) "
            "VALUES (:t, :id, :name, :cat)",
            [{"id": 1, "name": "Tornillo X", "cat": 1}, {"id": 2, "name": "Montaje Y", "cat": 2}],
        )
        run(
            "INSERT INTO raw.sale_order (tenant_id, odoo_id, name, state, date_order, partner_id, "
            "company_id, currency_id, currency_rate, user_id, user_id_name) "
            "VALUES (:t, :id, :name, :state, :day, :p, 1, :cur, :rate, 7, 'Comercial Uno')",
            [
                {
                    "id": 1,
                    "name": "S0001",
                    "state": "sale",
                    "day": "2026-01-12 10:00:00+00",
                    "p": A,
                    "cur": 1,
                    "rate": 1,
                },
                {
                    "id": 2,
                    "name": "S0002",
                    "state": "draft",
                    "day": "2026-01-25 10:00:00+00",
                    "p": A,
                    "cur": 1,
                    "rate": 1,
                },
                # Pedido en dólares a 1,25 USD por euro: 250 USD son 200 EUR.
                {
                    "id": 3,
                    "name": "S0003",
                    "state": "done",
                    "day": "2026-02-03 10:00:00+00",
                    "p": B,
                    "cur": 2,
                    "rate": Decimal("1.25"),
                },
            ],
        )
        run(
            "INSERT INTO raw.sale_order_line (tenant_id, odoo_id, order_id, company_id, product_id, "
            "product_uom_qty, price_subtotal, price_total, margin, display_type) "
            "VALUES (:t, :id, :o, 1, :prod, :qty, :base, :base, :margin, :dt)",
            [
                {"id": 1, "o": 1, "prod": 1, "qty": 10, "base": 1000, "margin": 400, "dt": None},
                {"id": 2, "o": 1, "prod": 2, "qty": 1, "base": 500, "margin": 100, "dt": None},
                {"id": 3, "o": 2, "prod": 1, "qty": 9, "base": 999, "margin": 300, "dt": None},
                {"id": 4, "o": 3, "prod": 1, "qty": 2, "base": 250, "margin": 50, "dt": None},
                {
                    "id": 5,
                    "o": 1,
                    "prod": None,
                    "qty": 0,
                    "base": 0,
                    "margin": 0,
                    "dt": "line_section",
                },
            ],
        )
        # --- Pedidos de compra: uno confirmado en enero y un borrador que no cuenta ---
        run(
            "INSERT INTO raw.purchase_order (tenant_id, odoo_id, name, state, date_order, "
            "partner_id, company_id, currency_rate) VALUES (:t, :id, :name, :state, :day, 3, 1, 1)",
            [
                {"id": 1, "name": "P0001", "state": "purchase", "day": "2026-01-12"},
                {"id": 2, "name": "P0002", "state": "draft", "day": "2026-01-20"},
            ],
        )
        run(
            "INSERT INTO raw.purchase_order_line (tenant_id, odoo_id, order_id, company_id, "
            "product_id, product_qty, price_subtotal, price_total) "
            "VALUES (:t, :id, :o, 1, :prod, :qty, :base, :base)",
            [
                {"id": 1, "o": 1, "prod": 1, "qty": 30, "base": 300},
                {"id": 2, "o": 1, "prod": 2, "qty": 1, "base": 100},
                {"id": 3, "o": 2, "prod": 1, "qty": 99, "base": 999},
            ],
        )
        run(
            "INSERT INTO raw.stock_quant (tenant_id, odoo_id, company_id, product_id, quantity, value) "
            "VALUES (:t, :id, 1, :prod, :qty, :value)",
            [
                {"id": 1, "prod": 1, "qty": 100, "value": 300},
                {"id": 2, "prod": 2, "qty": 1, "value": 50},
            ],
        )
        # --- CRM ---
        run(
            "INSERT INTO raw.crm_lead (tenant_id, odoo_id, name, type, company_id, probability, "
            "expected_revenue, prorated_revenue, active, won_status, date_closed, create_date) "
            "VALUES (:t, :id, :name, :type, 1, :prob, :exp, :pro, :active, :won, :closed, "
            "'2025-12-01 09:00:00+00')",
            [
                {
                    "id": 1,
                    "name": "Abierta",
                    "type": "opportunity",
                    "prob": 40,
                    "exp": 10000,
                    "pro": 4000,
                    "active": True,
                    "won": "pending",
                    "closed": None,
                },
                {
                    "id": 2,
                    "name": "Ganada",
                    "type": "opportunity",
                    "prob": 100,
                    "exp": 5000,
                    "pro": 5000,
                    "active": True,
                    "won": "won",
                    "closed": "2026-01-20 12:00:00+00",
                },
                {
                    "id": 3,
                    "name": "Perdida en enero",
                    "type": "opportunity",
                    "prob": 0,
                    "exp": 3000,
                    "pro": 0,
                    "active": False,
                    "won": "lost",
                    "closed": "2026-01-25 12:00:00+00",
                },
                {
                    "id": 4,
                    "name": "Perdida en febrero",
                    "type": "opportunity",
                    "prob": 0,
                    "exp": 2000,
                    "pro": 0,
                    "active": False,
                    "won": "lost",
                    "closed": "2026-02-02 12:00:00+00",
                },
                {
                    "id": 5,
                    "name": "Solo un contacto",
                    "type": "lead",
                    "prob": 10,
                    "exp": 999,
                    "pro": 99,
                    "active": True,
                    "won": "pending",
                    "closed": None,
                },
            ],
        )
        for view in MART_VIEWS:
            refresh_view(db, view)
        ensure_account_lines(db, t, get_catalog())
        db.commit()
