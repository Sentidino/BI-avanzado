"""Ranking de clientes: facturación y rentabilidad con las suscripciones de Odoo aparte."""

from datetime import date, timedelta
from decimal import Decimal
from typing import Any

import pytest
from fastapi.testclient import TestClient
from psycopg.types.json import Jsonb
from sqlalchemy import Engine, text
from sqlalchemy.orm import Session

from engine.sync.mart import refresh_view
from tests.support.crm import insert

D = Decimal
RECENT = date.today() - timedelta(days=20)
START = (RECENT - timedelta(days=10)).isoformat()
END = date.today().isoformat()
A, B, C = 1, 2, 3
SOFT, HORAS, CUOTA = 11, 12, 13  # licencia recurrente, horas puntuales, cuota recurrente
INGRESOS, COSTE = 700, 600


def _data(engine: Engine, tenant: str, *, subscriptions: bool = True) -> None:
    line_id = iter(range(1, 100))

    def move(odoo_id: int, client: int, base: str, seller: int, kind: str = "out_invoice") -> None:
        signed = D(base) * (-1 if kind == "out_refund" else 1)
        insert(
            engine, "raw.account_move", tenant_id=tenant, odoo_id=odoo_id, name=f"F/{odoo_id}",
            move_type=kind, state="posted", date=RECENT, invoice_date=RECENT,
            invoice_date_due=RECENT, partner_id=client, commercial_partner_id=client,
            company_id=1, amount_untaxed_signed=signed, amount_total_signed=signed,
            amount_residual_signed=D(0), invoice_user_id=seller,
        )  # fmt: skip

    def line(move_id: int, account: int, balance: str, product: int | None, **extra: Any) -> None:
        insert(
            engine, "raw.account_move_line", tenant_id=tenant, odoo_id=next(line_id),
            move_id=move_id, date=RECENT, company_id=1, parent_state="posted",
            account_id=account, product_id=product, quantity=D(1), balance=D(balance),
            debit=max(D(balance), D(0)), credit=max(-D(balance), D(0)),
            display_type="product", **extra,
        )  # fmt: skip

    for odoo_id, name in ((A, "Cliente A"), (B, "Cliente B"), (C, "Cliente C")):
        insert(
            engine, "raw.res_partner", tenant_id=tenant, odoo_id=odoo_id, name=name,
            commercial_partner_id=odoo_id, customer_rank=1,
        )  # fmt: skip
    for odoo_id, name, recurring in (
        (SOFT, "Licencia", True), (HORAS, "Horas", False), (CUOTA, "Cuota", True),
    ):  # fmt: skip
        insert(
            engine, "raw.product_product", tenant_id=tenant, odoo_id=odoo_id, name=name,
            recurring_invoice=recurring if subscriptions else None,
        )  # fmt: skip
    for account, name in ((INGRESOS, "ingresos"), (COSTE, "coste_ventas")):
        insert(
            engine, "account_lines", tenant_id=tenant, cuenta_id=account, linea=name,
            origen="manual",
        )  # fmt: skip
    if subscriptions:
        # A: contrato en curso (100 al mes). B: uno pausado y uno dado de baja. C: ninguno.
        for odoo_id, client, state, mrr, seller in (
            (50, A, "3_progress", "100", 7), (51, B, "4_paused", "40", 8),
            (52, B, "6_churn", "70", 8),
        ):  # fmt: skip
            insert(
                engine, "raw.sale_order", tenant_id=tenant, odoo_id=odoo_id, name=f"S{odoo_id}",
                state="sale", partner_id=client, user_id=seller, is_subscription=True,
                subscription_state=state, recurring_monthly=D(mrr),
            )  # fmt: skip
        insert(engine, "raw.sale_order", tenant_id=tenant, odoo_id=60, name="S60", state="sale",
               partner_id=C, user_id=7, is_subscription=False)  # fmt: skip
        insert(engine, "raw.sale_order_line", tenant_id=tenant, odoo_id=500, order_id=51)
        insert(engine, "raw.sale_order_line", tenant_id=tenant, odoo_id=600, order_id=60)
    sub = {"subscription_id": 50} if subscriptions else {}
    via_order = {"sale_line_ids": Jsonb([500])} if subscriptions else {}
    # A (comercial 7): 1.200 de suscripción (coste 200) y 800 puntuales (coste 600).
    move(1, A, "2000", 7)
    line(1, INGRESOS, "-1200", SOFT, **sub)
    line(1, INGRESOS, "-800", HORAS)
    line(1, COSTE, "200", SOFT)
    line(1, COSTE, "600", HORAS)
    # B (comercial 8): 3.000 puntuales con coste 2.900 y 500 de suscripción vía el pedido, sin coste.
    move(2, B, "3500", 8)
    line(2, INGRESOS, "-3000", HORAS)
    line(2, COSTE, "2900", HORAS)
    line(2, INGRESOS, "-500", CUOTA, **via_order)
    # C (comercial 7): 400 sin coste; producto recurrente pero de un pedido que no es suscripción.
    move(3, C, "400", 7)
    line(3, INGRESOS, "-400", CUOTA, **({"sale_line_ids": Jsonb([600])} if subscriptions else {}))
    with Session(engine) as session:
        refresh_view(session, "fact_facturas")
        session.commit()


@pytest.fixture
def data(db: tuple[Engine, str]) -> tuple[Engine, str]:
    _data(*db)
    return db


def _get(client: TestClient, headers: dict[str, str], tenant: str, **params: Any) -> dict[str, Any]:
    response = client.get(
        "/clientes/ranking",
        params={"desde": START, "hasta": END, **params},
        headers={**headers, "X-Tenant-Id": tenant},
    )
    assert response.status_code == 200, response.text
    body: dict[str, Any] = response.json()
    return body


def _by_id(body: dict[str, Any]) -> dict[int, dict[str, Any]]:
    return {row["id"]: row for row in body["clientes"]}


def test_facturacion_de_mas_a_menos_con_suscripciones_aparte(
    client: TestClient, auth_headers: dict[str, str], data: tuple[Engine, str]
) -> None:
    body = _get(client, auth_headers, data[1])
    assert [row["id"] for row in body["clientes"]] == [B, A, C]
    rows = _by_id(body)
    assert rows[A]["facturacion"] == "2000.00"
    assert rows[A]["suscripciones"] == {
        "facturacion": "1200.00", "peso_pct": "60.00", "margen": "1000.00", "activas": 1,
        "mrr": "100.00",
    }  # fmt: skip
    assert rows[A]["resto"] == {"facturacion": "800.00", "margen": "200.00"}
    # Por el pedido de suscripción y el producto recurrente, sin `subscription_id`.
    assert rows[B]["suscripciones"]["facturacion"] == "500.00"
    assert rows[B]["resto"]["facturacion"] == "3000.00"
    # Pausado cuenta como activo pero no suma ingreso recurrente; la baja no cuenta.
    assert rows[B]["suscripciones"]["activas"] == 1
    assert rows[B]["suscripciones"]["mrr"] == "0.00"
    # Producto recurrente de un pedido normal: venta puntual.
    assert rows[C]["suscripciones"]["facturacion"] == "0.00"
    assert rows[C]["resto"]["facturacion"] == "400.00"
    assert [rows[i]["posicion_facturacion"] for i in (B, A, C)] == [1, 2, 3]
    totals = body["totales"]
    assert totals["facturacion"] == "5900.00"
    assert totals["suscripciones"] == "1700.00"
    assert totals["resto"] == "4200.00"
    assert totals["clientes"] == 3
    assert totals["clientes_con_suscripcion"] == 2
    assert totals["mrr"] == "100.00"
    assert totals["suscripciones_activas"] == 2
    assert body["suscripciones_disponibles"] is True


def test_rentabilidad_solo_con_coste_vinculado(
    client: TestClient, auth_headers: dict[str, str], data: tuple[Engine, str]
) -> None:
    rows = _by_id(_get(client, auth_headers, data[1]))
    # A gana 1.200 (60 %); B solo 100 sobre lo que tiene coste; C no es evaluable.
    assert (rows[A]["coste"], rows[B]["coste"], rows[C]["coste"]) == ("800.00", "2900.00", None)
    assert rows[A]["margen"] == "1200.00"
    assert rows[A]["margen_pct"] == "60.00"
    assert rows[A]["cobertura_pct"] == "100.00"
    assert rows[B]["margen"] == "100.00"
    assert rows[B]["suscripciones"]["margen"] is None  # la cuota no tiene coste vinculado
    assert rows[B]["cobertura_pct"] == "85.71"
    assert rows[C]["margen"] is None
    assert rows[C]["evaluable"] is False
    assert rows[A]["posicion_rentabilidad"] == 1
    assert rows[B]["posicion_rentabilidad"] == 2
    assert rows[C]["posicion_rentabilidad"] is None
    totals = _get(client, auth_headers, data[1])["totales"]
    assert totals["margen"] == "1300.00"
    assert totals["coste"] == "3700.00"
    assert totals["margen_suscripciones"] == "1000.00"
    assert totals["margen_resto"] == "300.00"
    assert totals["clientes_evaluables"] == 2


def test_ambito_del_comercial(
    client: TestClient, auth_headers: dict[str, str], data: tuple[Engine, str]
) -> None:
    body = _get(client, auth_headers, data[1], comercial=7)
    assert [row["id"] for row in body["clientes"]] == [A, C]
    assert body["totales"]["suscripciones_activas"] == 1


def test_sin_modulo_de_suscripciones_todo_es_venta_puntual(
    client: TestClient, auth_headers: dict[str, str], db: tuple[Engine, str]
) -> None:
    _data(*db, subscriptions=False)
    body = _get(client, auth_headers, db[1])
    assert body["suscripciones_disponibles"] is False
    assert body["totales"]["suscripciones"] == "0.00"
    assert body["totales"]["facturacion"] == "5900.00"
    assert any("no ha enviado datos de suscripciones" in note for note in body["notas"])


def test_fechas_al_reves(
    client: TestClient, auth_headers: dict[str, str], db: tuple[Engine, str]
) -> None:
    response = client.get(
        "/clientes/ranking",
        params={"desde": END, "hasta": START},
        headers={**auth_headers, "X-Tenant-Id": db[1]},
    )
    assert response.status_code == 422


def test_el_buscador_ensena_las_suscripciones(
    client: TestClient, auth_headers: dict[str, str], data: tuple[Engine, str]
) -> None:
    body = client.get(
        "/clientes/buscar", params={"q": ""}, headers={**auth_headers, "X-Tenant-Id": data[1]}
    ).json()
    rows = {row["id"]: row for row in body["clientes"]}
    assert rows[A]["suscripciones"] == {"activas": 1, "mrr": "100.00", "facturacion_12m": "1200.00"}
    assert rows[B]["suscripciones"] == {"activas": 1, "mrr": "0.00", "facturacion_12m": "500.00"}
    assert rows[C]["suscripciones"] == {"activas": 0, "mrr": "0.00", "facturacion_12m": "0.00"}
    assert body["suscripciones_disponibles"] is True


def _projects(engine: Engine, tenant: str) -> None:
    """Proyectos (cuentas analíticas) del cliente B, que puede tener varios, y apuntes que NO cuentan."""
    old = RECENT - timedelta(days=400)
    insert(
        engine, "account_lines", tenant_id=tenant, cuenta_id=620, linea="otros_gastos_explotacion",
        origen="manual",
    )  # fmt: skip
    for odoo_id, name, partner in (
        (71, "Proyecto Uno", B),
        (72, "Proyecto Dos", B),
        (73, "Suelto", None),
    ):
        insert(
            engine, "raw.account_analytic_account", tenant_id=tenant, odoo_id=odoo_id, name=name,
            partner_id=partner,
        )  # fmt: skip
    # (cuenta, cuenta contable, importe con signo, fecha, apunte de factura)
    for odoo_id, (account, general, amount, day, move_line) in enumerate(
        [
            (71, 620, "-250", RECENT, None),  # gasto del proyecto uno
            (71, 600, "-50", RECENT, None),  # compra de coste de ventas
            (72, 620, "-100", RECENT, None),  # gasto del proyecto dos
            (72, 620, "20", RECENT, None),  # abono de proveedor: resta coste
            (71, 620, "-999", RECENT, 5),  # sale de una factura de venta de B: ya cuenta
            (73, 620, "-777", RECENT, None),  # proyecto sin cliente: no es de nadie
            (71, 620, "-555", old, None),  # fuera del periodo
            (71, INGRESOS, "1000", RECENT, None),  # un ingreso no es un coste
        ],
        start=1,
    ):
        insert(
            engine, "raw.account_analytic_line", tenant_id=tenant, odoo_id=odoo_id, company_id=1,
            account_id=account, general_account_id=general, amount=D(amount), date=day,
            move_line_id=move_line,
        )  # fmt: skip


def test_costes_de_proyecto_por_cliente(
    client: TestClient, auth_headers: dict[str, str], data: tuple[Engine, str]
) -> None:
    _projects(*data)
    rows = _by_id(_get(client, auth_headers, data[1]))
    b = rows[B]
    # 250 + 50 + 100 - 20 = 380 de dos proyectos; más 2.900 de coste de ventas de sus productos.
    assert b["coste_proyectos"] == "380.00"
    assert b["coste_producto"] == "2900.00"
    assert b["coste"] == "3280.00"
    assert [(p["nombre"], p["coste"]) for p in b["proyectos"]] == [
        ("Proyecto Uno", "300.00"),
        ("Proyecto Dos", "80.00"),
    ]
    # Con costes de proyecto el margen cubre todas sus ventas (3.500), no solo las con coste.
    assert b["margen"] == "220.00"
    assert b["margen_pct"] == "6.29"
    assert b["cobertura_pct"] == "100.00"
    # El coste de proyecto se reparte entre suscripción y puntual según sus ventas.
    assert b["suscripciones"]["margen"] == "445.71"
    assert b["resto"]["margen"] == "-225.71"
    # Quien no tiene proyectos no cambia.
    assert rows[A]["proyectos"] == [] and rows[A]["coste_proyectos"] is None
    assert rows[A]["coste"] == "800.00"
    assert rows[C]["margen"] is None


def test_totales_con_costes_de_proyecto(
    client: TestClient, auth_headers: dict[str, str], data: tuple[Engine, str]
) -> None:
    _projects(*data)
    totals = _get(client, auth_headers, data[1])["totales"]
    assert totals["coste_proyectos"] == "380.00"
    assert totals["coste_producto"] == "3700.00"
    assert totals["coste"] == "4080.00"
    assert totals["clientes_con_proyectos"] == 1
    # A: 2.000 - 800 = 1.200; B: 220.
    assert totals["margen"] == "1420.00"


def test_los_contratos_son_de_la_empresa_que_los_firma(
    client: TestClient, auth_headers: dict[str, str], data: tuple[Engine, str]
) -> None:
    """Con varias empresas, el contrato de la filial no cuenta al mirar la matriz (ni al revés)."""
    engine, tenant = data
    with engine.begin() as conn:
        # El contrato de A es de la empresa 1; los de B, de la empresa 2.
        conn.execute(
            text(
                "UPDATE raw.sale_order SET company_id = CASE WHEN odoo_id = 50 THEN 1 ELSE 2 END"
                " WHERE tenant_id = :t"
            ),
            {"t": tenant},
        )
    headers = {**auth_headers, "X-Tenant-Id": tenant}
    main = _get(client, auth_headers, tenant, empresa=1)
    rows = _by_id(main)
    assert rows[A]["suscripciones"]["activas"] == 1 and rows[A]["suscripciones"]["mrr"] == "100.00"
    # B factura en la empresa 1, pero su contrato vivo es de la 2: aquí no tiene ninguno.
    assert rows[B]["suscripciones"]["activas"] == 0
    assert main["totales"]["suscripciones_activas"] == 1
    # El buscador, lo mismo, empresa a empresa.
    found = client.get("/clientes/buscar", params={"q": "", "empresa": 1}, headers=headers).json()
    by_id = {row["id"]: row for row in found["clientes"]}
    assert by_id[A]["suscripciones"]["activas"] == 1
    assert by_id[B]["suscripciones"]["activas"] == 0
    # Sin empresa (todas) se ven todos los contratos, como antes.
    assert _get(client, auth_headers, tenant)["totales"]["suscripciones_activas"] == 2
