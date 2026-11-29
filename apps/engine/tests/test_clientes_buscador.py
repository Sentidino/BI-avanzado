"""Buscador de clientes (CLI-1): quién ha facturado, sin tildes ni mayúsculas, por nombre o NIF."""

from datetime import date, timedelta
from decimal import Decimal
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import Engine
from sqlalchemy.orm import Session

from engine.reports.clientes import plain, tax_id
from engine.sync.mart import refresh_view
from tests.support.crm import insert

URL = "/clientes/buscar"
TODAY = date.today()
RECENT = TODAY - timedelta(days=30)
OLD = TODAY - timedelta(days=500)
PANADERIA, RODRIGUEZ, LOLA, SIN_FACTURAS, HIJO = 1, 2, 3, 4, 5


class Book:
    def __init__(self, engine: Engine, tenant: str) -> None:
        self.engine, self.tenant, self.next_id = engine, tenant, 1

    def partner(
        self, odoo_id: int, name: str, vat: str | None = None, parent: int | None = None
    ) -> None:
        insert(
            self.engine, "raw.res_partner", tenant_id=self.tenant, odoo_id=odoo_id, name=name,
            vat=vat, commercial_partner_id=parent or odoo_id, customer_rank=1,
        )  # fmt: skip

    def invoice(
        self, partner: int, day: date, base: str, residual: str = "0", kind: str = "out_invoice",
        state: str = "posted", seller: int | None = None, contact: int | None = None,
        company: int = 1,
    ) -> None:  # fmt: skip
        sign = Decimal(-1) if kind in ("out_refund",) else Decimal(1)
        signed = Decimal(base) * sign
        insert(
            self.engine, "raw.account_move", tenant_id=self.tenant, odoo_id=self.next_id,
            name=f"F/{self.next_id}", move_type=kind, state=state, date=day, invoice_date=day,
            invoice_date_due=day, partner_id=contact or partner, commercial_partner_id=partner,
            company_id=company, amount_untaxed_signed=signed, amount_total_signed=signed,
            amount_residual_signed=Decimal(residual) * sign, invoice_user_id=seller,
            invoice_user_id_name=f"Comercial {seller}" if seller else None,
        )  # fmt: skip
        self.next_id += 1

    def publish(self) -> None:
        with Session(self.engine) as db:
            refresh_view(db, "fact_facturas")
            db.commit()


@pytest.fixture
def book(db: tuple[Engine, str]) -> Book:
    engine, tenant = db
    b = Book(engine, tenant)
    b.partner(PANADERIA, "Panadería Rodríguez S.L.", "ESB12345678")
    b.partner(RODRIGUEZ, "Rodriguez Hermanos", "ESA98765432")
    b.partner(LOLA, "Zapatos Lola", None)
    b.partner(SIN_FACTURAS, "Contacto sin facturas", "ESB00000000")
    b.partner(HIJO, "Lola (contacto de compras)", None, parent=LOLA)
    b.invoice(PANADERIA, RECENT, "1000", "300")
    b.invoice(PANADERIA, OLD, "500")
    b.invoice(RODRIGUEZ, RECENT, "4000", "0", seller=7)
    b.invoice(LOLA, RECENT, "200", "200", contact=HIJO)  # factura al contacto hijo
    b.invoice(LOLA, RECENT, "50", "0", kind="out_refund")  # abono: resta
    b.invoice(LOLA, RECENT, "999", "999", state="draft")  # borrador: no cuenta
    b.invoice(SIN_FACTURAS, RECENT, "700", kind="in_invoice")  # es un proveedor: no es cliente
    b.publish()
    return b


def search(client: TestClient, headers: dict[str, str], **params: Any) -> dict[str, Any]:
    response = client.get(URL, headers=headers, params=params)
    assert response.status_code == 200, response.text
    body: dict[str, Any] = response.json()
    return body


def names(body: dict[str, Any]) -> list[str]:
    return [c["nombre"] for c in body["clientes"]]


def test_normaliza_tildes_mayusculas_y_nif() -> None:
    assert plain("Panadería RODRÍGUEZ Ñandú") == "panaderia rodriguez nandu"
    assert tax_id("b-70.555 461") == "B70555461"


def test_sin_busqueda_salen_los_de_mas_facturacion_y_solo_clientes_con_facturas(
    book: Book, client: TestClient, auth_headers: dict[str, str]
) -> None:
    body = search(client, {**auth_headers, "X-Tenant-Id": book.tenant})
    # Facturación de 12 meses: Rodriguez 4.000, Panadería 1.000, Lola 200 - 50 = 150 (sin borrador).
    assert names(body) == ["Rodriguez Hermanos", "Panadería Rodríguez S.L.", "Zapatos Lola"]
    assert body["total"] == 3
    lola = body["clientes"][2]
    assert lola["facturacion_12m"] == "150.00" and lola["pendiente"] == "200.00"
    assert lola["facturas"] == 2  # factura y abono; la factura al contacto hijo cuenta en la matriz


def test_la_factura_antigua_cuenta_en_el_historico_pero_no_en_los_ultimos_12_meses(
    book: Book, client: TestClient, auth_headers: dict[str, str]
) -> None:
    body = search(client, {**auth_headers, "X-Tenant-Id": book.tenant}, q="panaderia")
    [row] = body["clientes"]
    assert row["facturas"] == 2 and row["facturacion_12m"] == "1000.00"
    assert row["pendiente"] == "300.00" and row["ultima_factura"] == RECENT.isoformat()


def test_busca_sin_tildes_ni_mayusculas_con_todas_las_palabras(
    book: Book, client: TestClient, auth_headers: dict[str, str]
) -> None:
    headers = {**auth_headers, "X-Tenant-Id": book.tenant}
    body = search(client, headers, q="RODRIGUEZ")
    # Empieza por la palabra primero; después, por facturación.
    assert names(body) == ["Rodriguez Hermanos", "Panadería Rodríguez S.L."]
    assert names(search(client, headers, q="panadería  RODRIGUEZ")) == ["Panadería Rodríguez S.L."]
    assert search(client, headers, q="rodriguez zapatos")["clientes"] == []


def test_busca_por_nif_sin_separadores_y_el_nombre_corto_no_confunde_con_el_nif(
    book: Book, client: TestClient, auth_headers: dict[str, str]
) -> None:
    headers = {**auth_headers, "X-Tenant-Id": book.tenant}
    assert names(search(client, headers, q="b-12.345 678")) == ["Panadería Rodríguez S.L."]
    assert names(search(client, headers, q="A98765432")) == ["Rodriguez Hermanos"]
    # «lo» tiene menos de 3 caracteres alfanuméricos de NIF útiles: solo busca por nombre.
    assert names(search(client, headers, q="lo")) == ["Zapatos Lola"]


def test_el_contacto_hijo_se_agrupa_en_su_empresa_y_no_aparece_aparte(
    book: Book, client: TestClient, auth_headers: dict[str, str]
) -> None:
    body = search(client, {**auth_headers, "X-Tenant-Id": book.tenant}, q="lola")
    assert names(body) == ["Zapatos Lola"] and body["total"] == 1


def test_el_ambito_comercial_limita_a_las_facturas_de_ese_comercial(
    book: Book, client: TestClient, auth_headers: dict[str, str]
) -> None:
    headers = {**auth_headers, "X-Tenant-Id": book.tenant}
    assert names(search(client, headers, comercial=7)) == ["Rodriguez Hermanos"]
    assert search(client, headers, comercial=99)["clientes"] == []


def test_limite_total_y_validaciones(
    book: Book, client: TestClient, auth_headers: dict[str, str]
) -> None:
    headers = {**auth_headers, "X-Tenant-Id": book.tenant}
    body = search(client, headers, limite=1)
    assert len(body["clientes"]) == 1 and body["total"] == 3 and body["limite"] == 1
    assert client.get(URL, headers=headers, params={"limite": 0}).status_code == 422
    assert client.get(URL, headers=headers, params={"limite": 51}).status_code == 422
    assert client.get(URL, headers=headers, params={"q": "x" * 81}).status_code == 422


def test_una_inyeccion_en_la_busqueda_es_un_texto_mas(
    book: Book, client: TestClient, auth_headers: dict[str, str]
) -> None:
    headers = {**auth_headers, "X-Tenant-Id": book.tenant}
    for hostile in ("'; DROP TABLE raw.res_partner; --", "%", "_", "\\"):
        assert search(client, headers, q=hostile)["clientes"] == []
    assert search(client, headers)["total"] == 3


def test_el_resumen_de_un_cliente_es_su_cabecera_y_respeta_el_ambito(
    book: Book, client: TestClient, auth_headers: dict[str, str]
) -> None:
    headers = {**auth_headers, "X-Tenant-Id": book.tenant}
    ok = client.get(f"/clientes/{RODRIGUEZ}/resumen", headers=headers)
    assert ok.status_code == 200, ok.text
    assert ok.json()["nombre"] == "Rodriguez Hermanos" and ok.json()["facturacion_12m"] == "4000.00"
    # Un contacto hijo no es un cliente aparte; el que no ha facturado ventas, tampoco.
    assert client.get(f"/clientes/{HIJO}/resumen", headers=headers).status_code == 404
    assert client.get(f"/clientes/{SIN_FACTURAS}/resumen", headers=headers).status_code == 404
    # Un comercial solo abre clientes de su cartera.
    assert (
        client.get(
            f"/clientes/{RODRIGUEZ}/resumen", headers=headers, params={"comercial": 7}
        ).status_code
        == 200
    )
    assert (
        client.get(
            f"/clientes/{RODRIGUEZ}/resumen", headers=headers, params={"comercial": 8}
        ).status_code
        == 404
    )
    assert (
        client.get(
            f"/clientes/{PANADERIA}/resumen", headers=headers, params={"comercial": 7}
        ).status_code
        == 404
    )


def test_con_varias_empresas_cada_una_tiene_sus_clientes_y_sus_cifras(
    book: Book, client: TestClient, auth_headers: dict[str, str]
) -> None:
    # La filial (empresa 2) factura 800 a la Panadería y 300 a un cliente que solo es suyo.
    book.partner(6, "Cliente de la Filial", None)
    book.invoice(PANADERIA, RECENT, "800", "800", company=2)
    book.invoice(6, RECENT, "300", "0", company=2)
    book.publish()
    headers = {**auth_headers, "X-Tenant-Id": book.tenant}
    # Empresa 1: los de siempre, sin las ventas de la filial.
    main = search(client, headers, empresa="1")
    assert names(main) == ["Rodriguez Hermanos", "Panadería Rodríguez S.L.", "Zapatos Lola"]
    assert main["clientes"][1]["facturacion_12m"] == "1000.00"
    assert main["clientes"][1]["pendiente"] == "300.00"
    # Empresa 2: solo sus dos clientes y sus importes.
    branch = search(client, headers, empresa="2")
    assert names(branch) == ["Panadería Rodríguez S.L.", "Cliente de la Filial"]
    assert branch["clientes"][0]["facturacion_12m"] == "800.00"
    assert branch["clientes"][0]["pendiente"] == "800.00"
    # Sin empresa (todas): la suma, que es lo que hay que pedir a propósito.
    both = search(client, headers)
    assert both["clientes"][1]["facturacion_12m"] == "1800.00"
    # La cabecera del cliente respeta la empresa, y no existe donde no ha facturado.
    url = f"/clientes/{PANADERIA}/resumen"
    assert client.get(url, headers=headers, params={"empresa": 2}).json()["facturas"] == 1
    assert (
        client.get("/clientes/6/resumen", headers=headers, params={"empresa": 1}).status_code == 404
    )
