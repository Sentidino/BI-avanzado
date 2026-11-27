"""Detalle del cliente (CLI-2b): productos, abonos, peso y posición, y margen con su cobertura."""

from datetime import date, timedelta
from decimal import Decimal
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import Engine
from sqlalchemy.orm import Session

from engine.sync.mart import refresh_view
from tests.support.crm import insert

D = Decimal
RECENT = date.today() - timedelta(days=20)
START = (RECENT - timedelta(days=10)).isoformat()
END = date.today().isoformat()
A, B, C = 1, 2, 3
P1, P2 = 11, 12
INGRESOS, COSTE = 700, 600


class Book:
    def __init__(self, engine: Engine, tenant: str) -> None:
        self.engine, self.tenant, self.next_line = engine, tenant, 1

    def move(
        self, odoo_id: int, client: int, base: str, seller: int, kind: str = "out_invoice"
    ) -> None:
        signed = D(base) * (-1 if kind == "out_refund" else 1)
        insert(
            self.engine, "raw.account_move", tenant_id=self.tenant, odoo_id=odoo_id,
            name=f"F/{odoo_id}", move_type=kind, state="posted", date=RECENT, invoice_date=RECENT,
            invoice_date_due=RECENT, partner_id=client, commercial_partner_id=client, company_id=1,
            amount_untaxed_signed=signed, amount_total_signed=signed,
            amount_residual_signed=D(0), invoice_user_id=seller,
        )  # fmt: skip

    def line(self, move: int, account: int, balance: str, product: int | None, qty: str) -> None:
        insert(
            self.engine, "raw.account_move_line", tenant_id=self.tenant, odoo_id=self.next_line,
            move_id=move, date=RECENT, company_id=1, parent_state="posted", account_id=account,
            product_id=product, quantity=D(qty), balance=D(balance),
            debit=max(D(balance), D(0)), credit=max(-D(balance), D(0)), display_type="product",
        )  # fmt: skip
        self.next_line += 1


@pytest.fixture
def book(db: tuple[Engine, str]) -> Book:
    engine, tenant = db
    b = Book(engine, tenant)
    for odoo_id, name in ((A, "Cliente A"), (B, "Cliente B"), (C, "Cliente C")):
        insert(
            engine, "raw.res_partner", tenant_id=tenant, odoo_id=odoo_id, name=name,
            commercial_partner_id=odoo_id, customer_rank=1,
        )  # fmt: skip
    for odoo_id, name in ((P1, "Producto uno"), (P2, "Producto dos")):
        insert(engine, "raw.product_product", tenant_id=tenant, odoo_id=odoo_id, name=name)
    for account, line in ((INGRESOS, "ingresos"), (COSTE, "coste_ventas")):
        insert(
            engine, "account_lines", tenant_id=tenant, cuenta_id=account, linea=line, origen="manual"
        )  # fmt: skip
    # A (comercial 7): factura de 1.000 y abono de 100. B (comercial 8): 3.000. C (comercial 7): 500.
    b.move(1, A, "1000", 7)
    b.move(2, A, "100", 7, kind="out_refund")
    b.move(3, B, "3000", 8)
    b.move(4, C, "500", 7)
    b.line(1, INGRESOS, "-600", P1, "6")
    b.line(1, INGRESOS, "-400", P2, "4")
    b.line(1, COSTE, "300", P1, "6")  # coste vinculado solo al producto uno
    b.line(2, INGRESOS, "100", P1, "1")  # el abono resta ventas y cantidad
    b.line(3, INGRESOS, "-3000", P1, "30")
    b.line(4, INGRESOS, "-500", None, "1")  # sin producto y sin coste
    with Session(engine) as session:
        refresh_view(session, "fact_facturas")
        session.commit()
    return b


def detail(client: TestClient, book: Book, headers: dict[str, str], who: int, **extra: Any) -> Any:
    params = {"desde": START, "hasta": END, **extra}
    return client.get(
        f"/clientes/{who}/detalle", headers={**headers, "X-Tenant-Id": book.tenant}, params=params
    )


def test_peso_y_posicion_sobre_la_facturacion_neta(
    book: Book, client: TestClient, auth_headers: dict[str, str]
) -> None:
    body = detail(client, book, auth_headers, A).json()
    # Netos: A 1.000 - 100 = 900, B 3.000, C 500; total 4.400. A es la segunda de tres.
    assert body["ranking"] == {
        "facturacion": "900.00", "total_clientes": "4400.00", "peso_pct": "20.45",
        "posicion": 2, "de": 3,
    }  # fmt: skip


def test_los_abonos_se_cuentan_aparte_y_pesan_sobre_lo_facturado(
    book: Book, client: TestClient, auth_headers: dict[str, str]
) -> None:
    body = detail(client, book, auth_headers, A).json()
    assert body["abonos"] == {
        "facturas": 1, "importe": "-100.00", "facturado_bruto": "1000.00",
        "pct_sobre_facturado": "10.00",
    }  # fmt: skip
    clean = detail(client, book, auth_headers, B).json()["abonos"]
    assert clean["facturas"] == 0 and clean["pct_sobre_facturado"] is None


def test_productos_con_su_peso_y_margen_solo_donde_hay_coste(
    book: Book, client: TestClient, auth_headers: dict[str, str]
) -> None:
    products = detail(client, book, auth_headers, A).json()["productos"]
    assert products["total_ventas"] == "900.00" and products["otros"] is None
    one, two = products["filas"]
    # Producto uno: 600 - 100 del abono = 500 en 6 - 1 = 5 unidades, con coste 300.
    assert (one["producto"], one["ventas"], one["cantidad"], one["peso_pct"]) == (
        "Producto uno",
        "500.00",
        "5",
        "55.56",
    )
    assert (one["coste"], one["margen"], one["margen_pct"], one["con_coste"]) == (
        "300.00",
        "200.00",
        "40.00",
        True,
    )
    # Producto dos: 400 sin coste vinculado: no hay margen, nunca uno del 100 %.
    assert (two["producto"], two["ventas"], two["peso_pct"]) == ("Producto dos", "400.00", "44.44")
    assert (two["coste"], two["margen"], two["margen_pct"], two["con_coste"]) == (
        None,
        None,
        None,
        False,
    )


def test_el_margen_del_cliente_solo_cuenta_lo_que_tiene_coste_y_dice_la_cobertura(
    book: Book, client: TestClient, auth_headers: dict[str, str]
) -> None:
    margin = detail(client, book, auth_headers, A).json()["margen"]
    assert margin["evaluable"] is True and margin["motivo"] is None
    # Ventas 900, de las que 500 (producto uno) tienen coste 300: margen 200 sobre 500, no sobre 900.
    assert (margin["ventas"], margin["ventas_con_coste"], margin["cobertura_pct"]) == (
        "900.00",
        "500.00",
        "55.56",
    )
    assert (margin["coste"], margin["margen"], margin["margen_pct"]) == (
        "300.00",
        "200.00",
        "40.00",
    )


def test_sin_coste_vinculado_el_margen_no_es_evaluable(
    book: Book, client: TestClient, auth_headers: dict[str, str]
) -> None:
    body = detail(client, book, auth_headers, C).json()
    assert body["productos"]["filas"][0]["producto"] == "Sin producto"
    margin = body["margen"]
    assert (
        margin["evaluable"] is False and margin["margen"] is None and margin["margen_pct"] is None
    )
    assert margin["coste"] is None and margin["cobertura_pct"] == "0.00"
    assert "coste de ventas vinculado" in margin["motivo"]


def test_el_ambito_comercial_limita_el_ranking_a_su_cartera(
    book: Book, client: TestClient, auth_headers: dict[str, str]
) -> None:
    body = detail(client, book, auth_headers, A, comercial=7).json()
    # Cartera del comercial 7: A 900 y C 500 (B es del 8): A es la primera de dos.
    assert body["ranking"]["total_clientes"] == "1400.00"
    assert (body["ranking"]["posicion"], body["ranking"]["de"], body["ranking"]["peso_pct"]) == (
        1,
        2,
        "64.29",
    )
    assert detail(client, book, auth_headers, B, comercial=7).status_code == 404


def test_un_periodo_sin_facturas_no_inventa_posicion_ni_peso(
    book: Book, client: TestClient, auth_headers: dict[str, str]
) -> None:
    old = (date.today() - timedelta(days=400)).isoformat()
    older = (date.today() - timedelta(days=380)).isoformat()
    body = detail(client, book, auth_headers, A, desde=old, hasta=older).json()
    assert body["ranking"]["posicion"] is None and body["ranking"]["peso_pct"] is None
    assert body["productos"]["filas"] == [] and body["margen"]["evaluable"] is False
    assert body["margen"]["cobertura_pct"] is None


def test_validaciones_de_la_peticion(
    book: Book, client: TestClient, auth_headers: dict[str, str]
) -> None:
    assert detail(client, book, auth_headers, A, desde=END, hasta=START).status_code == 422
    headers = {**auth_headers, "X-Tenant-Id": book.tenant}
    assert client.get(f"/clientes/{A}/detalle", headers=headers).status_code == 422
    assert detail(client, book, auth_headers, 999).status_code == 404
