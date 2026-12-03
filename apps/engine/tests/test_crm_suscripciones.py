"""Suscripciones e instalaciones: altas nuevas (sin renovaciones), bajas e instalaciones.

Los importes esperados están calculados a mano a partir de los datos de abajo. Periodo: marzo de
2026 (31 días: la gráfica va por semanas).
"""

from datetime import UTC, date, datetime
from decimal import Decimal
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import Engine
from sqlalchemy.orm import Session

from engine.sync.mart import refresh_view
from tests.support.crm import BEA, LUIS, insert

D = Decimal
PERIOD = {"desde": "2026-03-01", "hasta": "2026-03-31"}
ACME, BETA, PEPE, DELTA = 1, 2, 3, 4  # Pepe es una persona de contacto de Acme
BASICA, FIBRA, ROUTER, MANTENIMIENTO = 20, 21, 22, 23


def _order(engine: Engine, tenant: str, odoo_id: int, **values: Any) -> None:
    row: dict[str, Any] = {
        "tenant_id": tenant,
        "odoo_id": odoo_id,
        "name": f"S{odoo_id}",
        "state": "sale",
        "company_id": 1,
        "currency_rate": D(1),
        "user_id": BEA,
        "user_id_name": "Beatriz",
    }
    row.update(values)
    insert(engine, "raw.sale_order", **row)


def _subscription(engine: Engine, tenant: str, odoo_id: int, **values: Any) -> None:
    row = {"is_subscription": True, "subscription_state": "3_progress", "plan_id_name": "Mensual"}
    _order(engine, tenant, odoo_id, **{**row, **values})


def _line(engine: Engine, tenant: str, odoo_id: int, order: int, product: int, base: str) -> None:
    insert(
        engine, "raw.sale_order_line", tenant_id=tenant, odoo_id=odoo_id, order_id=order,
        product_id=product, product_uom_qty=D(1), price_subtotal=D(base), price_total=D(base),
    )  # fmt: skip


def _data(engine: Engine, tenant: str, *, subscriptions: bool = True) -> None:
    for odoo_id, name, parent in (
        (ACME, "Acme", ACME), (BETA, "Beta", BETA), (PEPE, "Pepe", ACME), (DELTA, "Delta", DELTA),
    ):  # fmt: skip
        insert(
            engine, "raw.res_partner", tenant_id=tenant, odoo_id=odoo_id, name=name,
            commercial_partner_id=parent,
        )  # fmt: skip
    for odoo_id, name in (
        (BASICA, "Instalación básica"), (FIBRA, "Instalación fibra"), (ROUTER, "Router"),
        (MANTENIMIENTO, "Mantenimiento instalación"),
    ):  # fmt: skip
        insert(engine, "raw.product_product", tenant_id=tenant, odoo_id=odoo_id, name=name)
    if subscriptions:
        # Alta: contrato nuevo de la persona de contacto de Acme (cuenta para Acme).
        _subscription(engine, tenant, 100, partner_id=PEPE, start_date=date(2026, 3, 5),
                      recurring_monthly=D("120.50"))  # fmt: skip
        # Renovación del contrato 90: no es un alta. Y el 90, renovado, no es una baja.
        _subscription(engine, tenant, 90, partner_id=ACME, start_date=date(2025, 3, 10),
                      subscription_state="5_renewed", end_date=date(2026, 3, 10),
                      recurring_monthly=D(80))  # fmt: skip
        _subscription(engine, tenant, 101, partner_id=ACME, start_date=date(2026, 3, 10),
                      subscription_id=90, origin_order_id=90, recurring_monthly=D(80))  # fmt: skip
        # Alta en dólares: 110 / 1,1 = 100,00 € al mes. De Luis.
        _subscription(engine, tenant, 102, partner_id=BETA, start_date=date(2026, 3, 20),
                      recurring_monthly=D(110), currency_rate=D("1.1"), user_id=LUIS,
                      user_id_name="Luis")  # fmt: skip
        # Presupuesto sin confirmar: no es un alta.
        _subscription(engine, tenant, 103, partner_id=BETA, start_date=date(2026, 3, 15),
                      state="draft", subscription_state="1_draft",
                      recurring_monthly=D(999))  # fmt: skip
        # Baja en el periodo, con motivo.
        _subscription(engine, tenant, 104, partner_id=DELTA, start_date=date(2025, 1, 1),
                      subscription_state="6_churn", end_date=date(2026, 3, 25),
                      recurring_monthly=D("45.25"), close_reason_id=1,
                      close_reason_id_name="Precio", user_id=LUIS,
                      user_id_name="Luis")  # fmt: skip
        # Baja fuera del periodo.
        _subscription(engine, tenant, 105, partner_id=DELTA, start_date=date(2025, 1, 1),
                      subscription_state="6_churn", end_date=date(2026, 4, 2),
                      recurring_monthly=D(30))  # fmt: skip
        # Alta de la otra empresa.
        _subscription(engine, tenant, 106, partner_id=BETA, start_date=date(2026, 3, 12),
                      recurring_monthly=D(60), company_id=2)  # fmt: skip
        # Baja sin motivo y sin importe mensual en Odoo: cuenta, pero no suma.
        _subscription(engine, tenant, 107, partner_id=ACME, start_date=date(2025, 6, 1),
                      subscription_state="6_churn", end_date=date(2026, 3, 3))  # fmt: skip

    def sale(odoo_id: int, partner: int, day: date, **values: Any) -> None:
        when = datetime(day.year, day.month, day.day, 10, tzinfo=UTC)
        _order(engine, tenant, odoo_id, partner_id=partner, date_order=when, **values)

    # Acme: instalación básica a 0 € (con un router que no cuenta) y una de fibra de 300 €.
    sale(200, PEPE, date(2026, 3, 4))
    _line(engine, tenant, 2000, 200, BASICA, "0")
    _line(engine, tenant, 2001, 200, ROUTER, "50")
    sale(201, ACME, date(2026, 3, 18), state="done")
    _line(engine, tenant, 2010, 201, FIBRA, "300")
    _line(engine, tenant, 2011, 201, MANTENIMIENTO, "40")  # no empieza por «Instalación»
    # Sin confirmar y fuera del periodo: no cuentan.
    sale(202, BETA, date(2026, 3, 7), state="draft")
    _line(engine, tenant, 2020, 202, FIBRA, "500")
    sale(203, DELTA, date(2026, 2, 27))
    _line(engine, tenant, 2030, 203, FIBRA, "200")
    # Beta, en la otra empresa: básica a 0 € y fibra a 150 €, de Luis.
    sale(204, BETA, date(2026, 3, 9), company_id=2, user_id=LUIS, user_id_name="Luis")
    _line(engine, tenant, 2040, 204, BASICA, "0")
    _line(engine, tenant, 2041, 204, FIBRA, "150")
    with Session(engine) as session:
        refresh_view(session, "fact_ventas")
        session.commit()


@pytest.fixture
def data(db: tuple[Engine, str]) -> tuple[Engine, str]:
    _data(*db)
    return db


def _post(client: TestClient, headers: dict[str, str], tenant: str, **extra: Any) -> dict[str, Any]:
    response = client.post(
        "/crm/suscripciones",
        json={**PERIOD, **extra},
        headers={**headers, "X-Tenant-Id": tenant},
    )
    assert response.status_code == 200, response.text
    body: dict[str, Any] = response.json()
    return body


def test_altas_solo_nuevas_y_bajas_del_periodo(
    client: TestClient, auth_headers: dict[str, str], data: tuple[Engine, str]
) -> None:
    body = _post(client, auth_headers, data[1])
    assert body["suscripciones_disponibles"] is True
    assert body["renovaciones_separadas"] is True
    altas = body["altas"]
    # 120,50 + 60 + 100 (110 $ a 1,1): ni la renovación ni el presupuesto.
    assert [row["pedido"] for row in altas["filas"]] == ["S100", "S106", "S102"]
    assert altas["totales"] == {"numero": 3, "mensual": "280.50", "sin_importe": 0}
    first = altas["filas"][0]
    assert (first["cliente_id"], first["cliente"]) == (ACME, "Acme")
    assert (first["plan"], first["fecha"], first["mensual"]) == ("Mensual", "2026-03-05", "120.50")
    assert first["comercial"] == "Beatriz"
    assert altas["filas"][2]["mensual"] == "100.00"
    bajas = body["bajas"]
    # La 107 (sin importe) y la 104; la 105 acaba en abril y la 90 se renovó.
    assert [row["pedido"] for row in bajas["filas"]] == ["S107", "S104"]
    assert bajas["totales"] == {"numero": 2, "mensual": "45.25", "sin_importe": 1}
    assert bajas["filas"][0]["mensual"] is None
    assert bajas["filas"][0]["motivo"] is None
    assert (bajas["filas"][1]["motivo"], bajas["filas"][1]["cliente"]) == ("Precio", "Delta")
    assert body["neto"] == {"numero": 1, "mensual": "235.25"}
    assert body["notas"] == []


def test_grafica_por_semanas_con_altas_y_bajas(
    client: TestClient, auth_headers: dict[str, str], data: tuple[Engine, str]
) -> None:
    body = _post(client, auth_headers, data[1])
    assert body["detalle"] == "semana"
    series = [(s["desde"], s["hasta"], s["altas"], s["bajas"]) for s in body["serie"]]
    assert series == [
        ("2026-03-01", "2026-03-01", 0, 0),  # domingo: la semana empieza antes del periodo
        ("2026-03-02", "2026-03-08", 1, 1),
        ("2026-03-09", "2026-03-15", 1, 0),
        ("2026-03-16", "2026-03-22", 1, 0),
        ("2026-03-23", "2026-03-29", 0, 1),
        ("2026-03-30", "2026-03-31", 0, 0),
    ]
    assert body["serie"][1]["altas_mensual"] == "120.50"
    assert body["serie"][1]["bajas_mensual"] == "0.00"
    assert body["serie"][4]["bajas_mensual"] == "45.25"
    assert body["serie"][1]["etiqueta"] == "2 mar"
    # Con más de tres meses, por meses.
    year = _post(client, auth_headers, data[1], desde="2026-01-01", hasta="2026-12-31")
    assert year["detalle"] == "mes"
    assert len(year["serie"]) == 12
    assert year["serie"][2]["etiqueta"] == "mar 2026"
    assert (year["serie"][2]["altas"], year["serie"][2]["bajas"]) == (3, 2)
    assert (year["serie"][3]["altas"], year["serie"][3]["bajas"]) == (0, 1)  # la 105, en abril


def test_instalaciones_por_cliente_con_las_de_cero_euros(
    client: TestClient, auth_headers: dict[str, str], data: tuple[Engine, str]
) -> None:
    installs = _post(client, auth_headers, data[1])["instalaciones"]
    assert installs["totales"] == {"clientes": 2, "pedidos": 3, "importe": "450.00"}
    acme, beta = installs["clientes"]
    assert acme == {
        "cliente_id": ACME, "cliente": "Acme",
        "productos": ["Instalación básica", "Instalación fibra"], "pedidos": 2,
        "importe": "300.00", "ultimo_pedido": "2026-03-18", "ultimo_pedido_nombre": "S201",
        "ultimo_pedido_url": None,
    }  # fmt: skip
    assert (beta["cliente"], beta["pedidos"], beta["importe"]) == ("Beta", 1, "150.00")
    assert installs["productos"] == [
        {"producto": "Instalación básica", "pedidos": 2, "clientes": 2, "importe": "0.00"},
        {"producto": "Instalación fibra", "pedidos": 2, "clientes": 2, "importe": "450.00"},
    ]


def test_empresa_seleccionada(
    client: TestClient, auth_headers: dict[str, str], data: tuple[Engine, str]
) -> None:
    body = _post(client, auth_headers, data[1], empresa=1)
    assert [row["pedido"] for row in body["altas"]["filas"]] == ["S100", "S102"]
    assert body["altas"]["totales"]["mensual"] == "220.50"
    assert body["bajas"]["totales"]["numero"] == 2
    assert body["instalaciones"]["totales"] == {"clientes": 1, "pedidos": 2, "importe": "300.00"}
    other = _post(client, auth_headers, data[1], empresa=2)
    assert [row["pedido"] for row in other["altas"]["filas"]] == ["S106"]
    assert other["bajas"]["totales"]["numero"] == 0
    assert other["instalaciones"]["totales"] == {"clientes": 1, "pedidos": 1, "importe": "150.00"}


def test_ambito_del_comercial(
    client: TestClient, auth_headers: dict[str, str], data: tuple[Engine, str]
) -> None:
    body = _post(client, auth_headers, data[1], comercial=LUIS)
    assert [row["pedido"] for row in body["altas"]["filas"]] == ["S102"]
    assert [row["pedido"] for row in body["bajas"]["filas"]] == ["S104"]
    assert [row["cliente"] for row in body["instalaciones"]["clientes"]] == ["Beta"]


def test_sin_modulo_de_suscripciones(
    client: TestClient, auth_headers: dict[str, str], db: tuple[Engine, str]
) -> None:
    _data(*db, subscriptions=False)
    body = _post(client, auth_headers, db[1])
    assert body["suscripciones_disponibles"] is False
    assert body["altas"]["totales"]["numero"] == 0
    assert any("no ha enviado datos de suscripciones" in note for note in body["notas"])
    # Las instalaciones no dependen del módulo.
    assert body["instalaciones"]["totales"]["pedidos"] == 3


def test_sin_enlace_de_renovacion_lo_avisa(
    client: TestClient, auth_headers: dict[str, str], db: tuple[Engine, str]
) -> None:
    engine, tenant = db
    _subscription(engine, tenant, 1, partner_id=None, subscription_state="5_renewed",
                  start_date=date(2025, 3, 1))  # fmt: skip
    _subscription(engine, tenant, 2, partner_id=None, start_date=date(2026, 3, 1),
                  recurring_monthly=D(10))  # fmt: skip
    body = _post(client, auth_headers, tenant)
    assert body["renovaciones_separadas"] is False
    assert body["altas"]["totales"]["numero"] == 1
    assert body["altas"]["filas"][0]["cliente"] == "Sin cliente"
    assert any("renovaciones pueden contarse como altas" in note for note in body["notas"])


def test_fechas_al_reves(
    client: TestClient, auth_headers: dict[str, str], db: tuple[Engine, str]
) -> None:
    response = client.post(
        "/crm/suscripciones",
        json={"desde": "2026-03-31", "hasta": "2026-03-01"},
        headers={**auth_headers, "X-Tenant-Id": db[1]},
    )
    assert response.status_code == 422
