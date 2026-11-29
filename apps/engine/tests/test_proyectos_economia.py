"""Economía real de los proyectos (PRO-2): importes calculados a mano, varias empresas y ámbito."""

from datetime import date
from decimal import Decimal
from typing import Any

import pytest
from fastapi.testclient import TestClient
from psycopg.types.json import Jsonb
from sqlalchemy import Engine

from tests.support.crm import insert

D = Decimal
ACME, BETA = 10, 11
VENTAS, COMPRAS, SUELDOS, SERVICIOS, INTERESES = 700, 600, 640, 620, 660


def _data(engine: Engine, tenant: str) -> None:
    for odoo_id, name in ((1, "Empresa Demo"), (2, "Filial Lisboa")):
        insert(engine, "raw.res_company", tenant_id=tenant, odoo_id=odoo_id, name=name)
    for odoo_id, name in ((ACME, "Acme"), (BETA, "Beta"), (50, "Proveedor")):
        insert(engine, "raw.res_partner", tenant_id=tenant, odoo_id=odoo_id, name=name)
    for account, line in (
        (VENTAS, "ingresos"), (COMPRAS, "coste_ventas"), (SUELDOS, "personal"),
        (SERVICIOS, "otros_gastos_explotacion"), (INTERESES, "financieros"),
    ):  # fmt: skip
        insert(
            engine, "account_lines", tenant_id=tenant, cuenta_id=account, linea=line,
            origen="manual",
        )  # fmt: skip
    # Cuentas analíticas: 7 (proyecto Web), 8 (proyecto sin apuntes), 9 (con cliente y sin proyecto).
    for odoo_id, name, partner in ((7, "Web", ACME), (8, "App", BETA), (9, "Soporte", BETA)):
        insert(
            engine, "raw.account_analytic_account", tenant_id=tenant, odoo_id=odoo_id, name=name,
            partner_id=partner,
        )  # fmt: skip
    for odoo_id, name, account, partner, manager, template in (
        (1, "Web de Acme", 7, ACME, 7, False), (2, "App de Beta", 8, BETA, 8, False),
        (3, "Sin cuenta", None, ACME, 7, False), (4, "Plantilla", 7, None, 7, True),
    ):  # fmt: skip
        insert(
            engine, "raw.project_project", tenant_id=tenant, odoo_id=odoo_id, name=name,
            account_id=account, partner_id=partner, partner_id_name="Acme" if partner == ACME else "Beta",
            user_id=manager, user_id_name=f"Jefa {manager}", is_template=template,
            allocated_hours=D(40), date_start=date(2026, 1, 10), date=date(2026, 3, 31),
            last_update_status="at_risk",
        )  # fmt: skip
    # Apuntes analíticos de la cuenta 7, en dos empresas y dos meses.
    rows: list[tuple[int, int | None, str, date, int | None, str | None]] = [
        (1, VENTAS, "6000", date(2026, 1, 31), None, None),  # factura en la empresa 1
        (2, VENTAS, "4000", date(2026, 2, 28), None, None),  # factura en la filial
        (1, COMPRAS, "-1500", date(2026, 1, 20), None, None),
        (2, SERVICIOS, "-500", date(2026, 2, 10), None, None),
        (1, SUELDOS, "-200", date(2026, 2, 15), None, None),
        (1, None, "-600", date(2026, 1, 25), 1, "20"),  # parte de horas: 20 h
        (1, None, "-180", date(2026, 2, 18), 1, "6"),  # parte de horas: 6 h
        (1, INTERESES, "-90", date(2026, 2, 20), None, None),  # financiero: no es coste
        (1, VENTAS, "-300", date(2026, 2, 25), None, None),  # abono a cliente: resta ingresos
    ]
    for odoo_id, (company, general, amount, day, project, time) in enumerate(rows, start=1):
        insert(
            engine, "raw.account_analytic_line", tenant_id=tenant, odoo_id=odoo_id,
            company_id=company, account_id=7, general_account_id=general, amount=D(amount),
            date=day, project_id=project, unit_amount=D(time) if time else None,
        )  # fmt: skip
    # Un apunte de la cuenta sin proyecto (9).
    insert(
        engine, "raw.account_analytic_line", tenant_id=tenant, odoo_id=50, company_id=1,
        account_id=9, general_account_id=VENTAS, amount=D("250"), date=date(2026, 1, 5),
    )  # fmt: skip
    # Dos pedidos de venta del proyecto 1 (uno por la cabecera, otro solo por una línea) y uno en borrador.
    for odoo_id, state, project, company in (
        (1, "sale", 1, 1),
        (2, "sale", None, 2),
        (3, "draft", 1, 1),
    ):
        insert(
            engine, "raw.sale_order", tenant_id=tenant, odoo_id=odoo_id, name=f"S{odoo_id}",
            state=state, project_id=project, company_id=company, partner_id=ACME,
            date_order=date(2026, 1, 8),
        )  # fmt: skip
    for odoo_id, order, project, subtotal, qty, invoiced in (
        (1, 1, None, "8000", "1", "1"), (2, 2, 1, "4000", "2", "1"), (3, 2, None, "999", "1", "0"),
        (4, 3, None, "5000", "1", "0"),
    ):  # fmt: skip
        insert(
            engine, "raw.sale_order_line", tenant_id=tenant, odoo_id=odoo_id, order_id=order,
            project_id=project, price_subtotal=D(subtotal), product_uom_qty=D(qty),
            qty_invoiced=D(invoiced),
        )  # fmt: skip
    # Compras: una a medio facturar repartida al 50 % a la cuenta, y otra ya facturada entera.
    insert(engine, "raw.purchase_order", tenant_id=tenant, odoo_id=1, name="P1", state="purchase",
           partner_id=50, company_id=1, date_order=date(2026, 2, 1))  # fmt: skip
    insert(engine, "raw.purchase_order", tenant_id=tenant, odoo_id=2, name="P2", state="purchase",
           partner_id=50, company_id=1, date_order=date(2026, 2, 2))  # fmt: skip
    insert(engine, "raw.purchase_order_line", tenant_id=tenant, odoo_id=1, order_id=1,
           price_subtotal=D("2000"), product_qty=D(4), qty_invoiced=D(1),
           analytic_distribution=Jsonb({"7,3": 50.0, "9": 50.0}))  # fmt: skip
    insert(engine, "raw.purchase_order_line", tenant_id=tenant, odoo_id=2, order_id=2,
           price_subtotal=D("700"), product_qty=D(1), qty_invoiced=D(1),
           analytic_distribution=Jsonb({"7": 100.0}))  # fmt: skip


@pytest.fixture
def data(db: tuple[Engine, str]) -> tuple[Engine, str]:
    _data(*db)
    return db


def _get(client: TestClient, headers: dict[str, str], tenant: str, path: str, **params: Any) -> Any:
    return client.get(path, params=params, headers={**headers, "X-Tenant-Id": tenant})


def _by_id(body: dict[str, Any]) -> dict[str, dict[str, Any]]:
    return {row["id"]: row for row in body["proyectos"]}


def test_cartera_con_importes_a_mano(
    client: TestClient, auth_headers: dict[str, str], data: tuple[Engine, str]
) -> None:
    body = _get(client, auth_headers, data[1], "/proyectos").json()
    rows = _by_id(body)
    # Plantillas fuera; la cuenta 9 entra como cuenta analítica sin proyecto.
    assert set(rows) == {"p-1", "p-2", "p-3", "c-9"}
    web = rows["p-1"]
    # Ingresos 6.000 + 4.000 - 300 = 9.700. Costes: compras 1.500, otros 500, personal 200 + 600 + 180.
    assert web["ingresos"] == "9700.00"
    assert {c["tipo"]: c["importe"] for c in web["costes_por_tipo"]} == {
        "personal": "980.00", "compras": "1500.00", "otros_gastos": "500.00",
        "sin_clasificar": "0.00",
    }  # fmt: skip
    assert web["costes"] == "2980.00"
    assert web["margen"] == "6720.00"
    assert web["margen_pct"] == "69.28"
    assert web["excluido"] == "90.00"  # los intereses no son coste del proyecto
    assert web["horas_realizadas"] == "26.00"
    # Vendido: el pedido 1 entero (8.000) y solo la línea del pedido 2 que es del proyecto (4.000).
    assert (web["vendido"], web["pedidos"]) == ("12000.00", 2)
    assert web["pendiente_de_facturar"] == "2300.00"
    assert web["cliente"] == "Acme" and web["responsable"] == "Jefa 7"
    # Sin apuntes: no evaluable, no un margen de cero.
    assert rows["p-2"]["evaluable"] is False and rows["p-2"]["margen"] is None
    assert rows["p-3"]["sin_cuenta_analitica"] is True
    assert rows["c-9"]["origen"] == "cuenta_analitica" and rows["c-9"]["ingresos"] == "250.00"
    assert body["totales"]["ingresos"] == "9950.00"
    assert body["totales"]["proyectos"] == 4


def test_ficha_por_empresa_mes_pedidos_y_comprometido(
    client: TestClient, auth_headers: dict[str, str], data: tuple[Engine, str]
) -> None:
    body = _get(client, auth_headers, data[1], "/proyectos/p-1").json()
    assert body["economia"]["margen"] == "6720.00"
    # Las facturas están en dos empresas y suman en el mismo proyecto.
    companies = {c["empresa"]: c for c in body["por_empresa"]}
    assert companies["Empresa Demo"]["ingresos"] == "5700.00"
    assert companies["Filial Lisboa"]["ingresos"] == "4000.00"
    assert companies["Filial Lisboa"]["costes"] == "500.00"
    # Enero: 6.000 - (1.500 + 600). Febrero: 3.700 - (500 + 200 + 180).
    assert [(m["mes"], m["ingresos"], m["costes"], m["margen_acumulado"]) for m in body["por_mes"]] == [
        ("2026-01", "6000.00", "2100.00", "3900.00"),
        ("2026-02", "3700.00", "880.00", "6720.00"),
    ]  # fmt: skip
    assert [(o["nombre"], o["importe"], o["facturado_segun_pedido"]) for o in body["pedidos"]] == [
        ("S1", "8000.00", "8000.00"),
        ("S2", "4000.00", "2000.00"),
    ]
    # Compra P1: 2.000 por 50 % por (1 - 1/4) = 750 pendientes. P2 está facturada entera: no aparece.
    assert [(c["nombre"], c["pendiente"]) for c in body["compras_comprometidas"]] == [
        ("P1", "750.00")
    ]
    assert body["economia"]["comprometido"] == "750.00"
    assert body["avisos"] == []


def test_corte_por_fecha(
    client: TestClient, auth_headers: dict[str, str], data: tuple[Engine, str]
) -> None:
    body = _get(client, auth_headers, data[1], "/proyectos/p-1", hasta="2026-01-31").json()
    assert body["economia"]["ingresos"] == "6000.00"
    assert body["economia"]["costes"] == "2100.00"
    assert body["economia"]["comprometido"] == "0.00"


def test_avisos_sin_cuenta_y_sin_apuntes(
    client: TestClient, auth_headers: dict[str, str], data: tuple[Engine, str]
) -> None:
    no_account = _get(client, auth_headers, data[1], "/proyectos/p-3").json()
    assert any("no tiene cuenta analítica" in a for a in no_account["avisos"])
    assert no_account["economia"]["margen"] is None
    empty = _get(client, auth_headers, data[1], "/proyectos/p-2").json()
    assert any("No hay apuntes analíticos" in a for a in empty["avisos"])


def test_un_responsable_solo_ve_sus_proyectos(
    client: TestClient, auth_headers: dict[str, str], data: tuple[Engine, str]
) -> None:
    body = _get(client, auth_headers, data[1], "/proyectos", responsable=8).json()
    assert set(_by_id(body)) == {"p-2"}
    assert _get(client, auth_headers, data[1], "/proyectos/p-1", responsable=8).status_code == 404
    assert _get(client, auth_headers, data[1], "/proyectos/p-2", responsable=8).status_code == 200


def test_no_existe_o_mal_formado(
    client: TestClient, auth_headers: dict[str, str], data: tuple[Engine, str]
) -> None:
    assert _get(client, auth_headers, data[1], "/proyectos/p-999").status_code == 404
    assert _get(client, auth_headers, data[1], "/proyectos/p-4").status_code == 404  # plantilla
    assert _get(client, auth_headers, data[1], "/proyectos/x-1").status_code == 422


def test_otro_cliente_no_ve_nada(
    client: TestClient, auth_headers: dict[str, str], data: tuple[Engine, str]
) -> None:
    other = "00000000-0000-0000-0000-00000000beef"
    assert _get(client, auth_headers, other, "/proyectos").json()["proyectos"] == []
    assert _get(client, auth_headers, other, "/proyectos/p-1").status_code == 404


def test_con_una_empresa_solo_su_parte_del_proyecto(
    client: TestClient, auth_headers: dict[str, str], data: tuple[Engine, str]
) -> None:
    """Multiempresa: cada empresa ve sus apuntes, sus pedidos y sus proyectos, y nada de la otra."""
    tenant = data[1]
    # Empresa 1 (matriz): ingresos 6.000 - 300 = 5.700; personal 980 y compras 1.500.
    main = _by_id(_get(client, auth_headers, tenant, "/proyectos", empresa=1).json())
    assert set(main) == {"p-1", "p-2", "p-3", "c-9"}
    assert (main["p-1"]["ingresos"], main["p-1"]["costes"]) == ("5700.00", "2480.00")
    assert (main["p-1"]["vendido"], main["p-1"]["pedidos"]) == ("8000.00", 1)
    # Empresa 2 (filial): solo sus 4.000 de ingresos, sus 500 de otros gastos y su pedido.
    body = _get(client, auth_headers, tenant, "/proyectos", empresa=2).json()
    branch = _by_id(body)
    # La cuenta 9 solo tiene apuntes en la empresa 1: aquí no existe. Los proyectos sin
    # actividad en ninguna empresa siguen viéndose (no se sabe de quién son).
    assert set(branch) == {"p-1", "p-2", "p-3"}
    web = branch["p-1"]
    assert (web["ingresos"], web["costes"], web["margen"]) == ("4000.00", "500.00", "3500.00")
    assert {c["tipo"]: c["importe"] for c in web["costes_por_tipo"]}["otros_gastos"] == "500.00"
    assert {c["tipo"]: c["importe"] for c in web["costes_por_tipo"]}["personal"] == "0.00"
    assert (web["vendido"], web["pedidos"]) == ("4000.00", 1)
    assert web["horas_realizadas"] == "0.00"
    assert body["totales"]["ingresos"] == "4000.00" and body["empresa_id"] == 2
    # Las dos partes suman el proyecto entero: nada se pierde ni se cuenta dos veces.
    assert D(main["p-1"]["ingresos"]) + D(web["ingresos"]) == D("9700.00")
    assert D(main["p-1"]["costes"]) + D(web["costes"]) == D("2980.00")


def test_ficha_de_una_empresa_y_proyecto_que_no_es_suyo(
    client: TestClient, auth_headers: dict[str, str], data: tuple[Engine, str]
) -> None:
    tenant = data[1]
    body = _get(client, auth_headers, tenant, "/proyectos/p-1", empresa=2).json()
    assert body["economia"]["ingresos"] == "4000.00"
    assert [row["empresa_id"] for row in body["por_empresa"]] == [2]
    assert [order["importe"] for order in body["pedidos"]] == ["4000.00"]
    # La compra comprometida es de la empresa 1.
    assert body["compras_comprometidas"] == [] and body["economia"]["comprometido"] == "0.00"
    main = _get(client, auth_headers, tenant, "/proyectos/p-1", empresa=1).json()
    assert main["economia"]["comprometido"] == "750.00"
    # La cuenta 9 es entera de la empresa 1: desde la 2 no existe (404), no sale vacía.
    for suffix in ("", "/avance", "/desviaciones"):
        assert (
            _get(client, auth_headers, tenant, f"/proyectos/c-9{suffix}", empresa=2).status_code
            == 404
        )
    assert _get(client, auth_headers, tenant, "/proyectos/c-9", empresa=1).status_code == 200
    # El presupuesto derivado sale de los pedidos de la empresa: 4.000 y no 12.000.
    budget = _get(client, auth_headers, tenant, "/proyectos/p-1/presupuesto", empresa=2).json()
    assert budget["derivado"]["ingresos"] == "4000.00"
    # Las desviaciones dicen que lo real es solo de esa empresa.
    deviations = _get(client, auth_headers, tenant, "/proyectos/p-1/desviaciones", empresa=2).json()
    assert any("solo los de la empresa seleccionada" in note for note in deviations["notas"])
    assert deviations["valor_ganado"]["coste_real"] == "500.00"
    # Y las alertas de la cartera se calculan con esa parte.
    alerts = _get(client, auth_headers, tenant, "/proyectos/alertas", empresa=2).json()
    assert "c-9" not in {row["proyecto_id"] for row in alerts["proyectos"]}
