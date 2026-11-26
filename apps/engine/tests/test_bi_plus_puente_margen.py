"""Puente de margen por coste unitario y árbol de causas (04d)."""

from datetime import date, timedelta
from decimal import Decimal

from fastapi.testclient import TestClient
from sqlalchemy import Engine

from engine.bi_plus.puente_margen import Item, margin_bridge
from tests.support.crm import insert
from tests.support.ledger import load_ledger

D = Decimal


def steps(bridge: dict) -> dict[str, str]:  # type: ignore[type-arg]
    return {s["id"]: s["valor"] for s in bridge["puente"]}


def sample() -> list[Item]:
    return [
        # A: 100 uds a 10 con coste 6  ->  120 uds a 11 con coste 7.
        Item(1, "A", D(1000), D(1320), D(600), D(840), D(100), D(120), 3, 4),
        # B: 50 uds a 20 con coste 10  ->  30 uds a 20 con coste 11.
        Item(2, "B", D(1000), D(600), D(500), D(330), D(50), D(30), 2, 2),
        Item(3, "C nuevo", D(0), D(500), D(0), D(300), D(0), D(25), 0, 1),
        Item(4, "D retirado", D(300), D(0), D(150), D(0), D(15), D(0), 1, 0),
        # E vende en los dos periodos pero sin coste vinculado: su margen sería ficticio.
        Item(5, "E sin coste", D(100), D(120), D(0), D(0), D(10), D(10), 0, 0),
        Item(None, "Sin producto", D(40), D(100), D(0), D(0), D(0), D(0), 0, 0),
    ]


def test_cifras_a_mano_cierran_al_centimo_y_separan_precio_de_coste() -> None:
    bridge = margin_bridge(sample())
    s = steps(bridge)
    # Margen anterior 900 + 150 + 100 + 40 = 1190; actual 750 + 200 + 120 + 100 = 1170.
    assert bridge["margen_anterior"] == "1190.00" and bridge["margen_actual"] == "1170.00"
    assert s["volumen"] == "0.00"  # misma cantidad total de los comparables (150 y 150)
    assert s["mezcla"] == "-120.00"  # A: +20 uds · 4  y  B: -20 uds · 10
    assert s["precio"] == "120.00"  # A: 120 uds · +1
    assert s["coste_unitario"] == "-150.00"  # A: -120 · 1  y  B: -30 · 1
    assert s["nuevos"] == "200.00" and s["retirados"] == "-150.00"
    assert s["sin_coste"] == "20.00" and s["sin_producto"] == "60.00"
    assert s["no_comparables"] == "0.00" and s["residuo"] == "0.00"
    total = sum(D(v) for k, v in s.items() if k not in {"inicio", "fin"})
    assert total == D("-20.00") == D(bridge["variacion"])


def test_un_producto_sin_coste_no_genera_efecto_de_coste_ni_margen_ficticio() -> None:
    bridge = margin_bridge(sample())
    names = {p["producto"] for p in bridge["productos"]}
    assert names == {"A", "B"}  # E no entra en el detalle de comparables
    # Cobertura: ventas actuales 1320 + 600 + 500 + 120 + 100 = 2640; con coste 2420.
    assert bridge["cobertura"]["ventas_con_coste"] == "2420.00"
    assert bridge["cobertura"]["porcentaje"] == "0.9167"


def test_el_arbol_enseña_los_productos_que_pesan_y_las_causas_como_hipotesis() -> None:
    tree = margin_bridge(sample())["arbol"]
    assert tree["valor"] == "-20.00"
    by_id = {n["id"]: n for n in tree["hijos"]}
    cost = by_id["coste_unitario"]
    assert [p["producto"] for p in cost["productos"]] == ["A", "B"]
    assert cost["productos"][0]["valor"] == "-120.00"
    assert cost["hipotesis"] and cost["falta_evidencia"]
    assert all("confirmada" not in h for h in cost["hipotesis"])


def test_redondeo_en_residuo_visible_y_sin_comparables_no_inventa() -> None:
    items = [
        Item(1, "A", D("100.01"), D("133.34"), D("40.03"), D("50.05"), D(3), D(4), 1, 1),
        Item(2, "B", D("200.02"), D("150.03"), D("90.07"), D("60.01"), D(7), D(5), 1, 1),
        Item(3, "C", D("50.05"), D("90.07"), D("20.01"), D("35.03"), D(1), D(2), 1, 1),
    ]
    bridge = margin_bridge(items)
    total = sum(D(s["valor"]) for s in bridge["puente"] if s["tipo"] == "paso")
    assert D(bridge["margen_anterior"]) + total == D(bridge["margen_actual"])
    assert abs(D(bridge["residuo"])) <= D("0.03")
    alone = margin_bridge([Item(None, "Sin producto", D(100), D(80), D(0), D(0))])
    s = steps(alone)
    assert s["volumen"] == s["mezcla"] == s["precio"] == s["coste_unitario"] == "0.00"
    assert alone["productos"] == []


def test_endpoint_con_ventas_y_coste_del_mismo_producto(
    db: tuple[Engine, str], client: TestClient, auth_headers: dict[str, str]
) -> None:
    engine, tenant = db
    load_ledger(engine, tenant)
    headers = {**auth_headers, "X-Tenant-Id": tenant}
    insert(engine, "raw.product_product", tenant_id=tenant, odoo_id=77, name="Producto estrella")
    today = date.today()
    lines = [  # (días atrás, cuenta, saldo, cantidad)
        (30, 700000, "-1000.00", "10"), (30, 600000, "600.00", "10"),
        (400, 700000, "-800.00", "10"), (400, 600000, "400.00", "10"),
    ]  # fmt: skip
    for number, (ago, account, balance, qty) in enumerate(lines):
        insert(
            engine, "raw.account_move_line", tenant_id=tenant, odoo_id=990000 + number,
            move_id=990000 + number, date=today - timedelta(days=ago), company_id=1,
            parent_state="posted", account_id=account, product_id=77, quantity=D(qty),
            journal_id=1, debit=max(D(balance), D(0)), credit=max(-D(balance), D(0)),
            balance=D(balance), display_type="product",
        )  # fmt: skip
    response = client.get("/bi-plus/diagnostico/margen", headers=headers, params={"empresa": 1})
    assert response.status_code == 200, response.text
    [company] = response.json()["empresas"]
    s = steps(company)
    total = sum(D(v) for k, v in s.items() if k not in {"inicio", "fin"})
    assert D(company["margen_anterior"]) + total == D(company["margen_actual"])
    [star] = [p for p in company["productos"] if p["producto"] == "Producto estrella"]
    assert star["efecto_precio"] == "200.00" and star["efecto_coste_unitario"] == "-200.00"
    assert star["efecto_volumen"] == "0.00" and star["efecto_mezcla"] == "0.00"
    assert star["coste_unitario_anterior"] == "40.00" and star["coste_unitario_actual"] == "60.00"
