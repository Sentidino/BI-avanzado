"""Diagnóstico de negocio de Sentidiño BI+ (fase 04a): puente de ventas, circulante y equilibrio."""

from datetime import date, timedelta
from decimal import Decimal

from fastapi.testclient import TestClient
from sqlalchemy import Engine

from engine.bi_plus.diagnostico import Product, break_even, sales_bridge, working_capital
from tests.support.crm import insert
from tests.support.ledger import load_ledger

D = Decimal


def steps(bridge: dict) -> dict[str, str]:  # type: ignore[type-arg]
    return {s["id"]: s["valor"] for s in bridge["puente"]}


def test_puente_con_cifras_a_mano_cierra_al_centimo() -> None:
    # A: 100 uds a 10 -> 120 uds a 11. B: 50 uds a 20 -> 30 uds a 20 (solo cambia la mezcla).
    # C es nuevo (500) y D retirado (300). Hay 40 de ventas sin producto que suben a 100.
    products = [
        Product(1, "A", D(1000), D(1320), D(100), D(120)),
        Product(2, "B", D(1000), D(600), D(50), D(30)),
        Product(3, "C", D(0), D(500), D(0), D(25)),
        Product(4, "D", D(300), D(0), D(15), D(0)),
        Product(None, "Sin producto", D(40), D(100), D(0), D(0)),
    ]
    bridge = sales_bridge(products)
    assert bridge["ventas_anterior"] == "2340.00" and bridge["ventas_actual"] == "2520.00"
    s = steps(bridge)
    # Base comparable: Q0 = 150, R0 = 2000, precio medio base 13,333…; Q1 = 150.
    assert s["volumen"] == "0.00"  # misma cantidad total
    # Mezcla: sum(q1·p0) - Q1·pmedio = (120·10 + 30·20) - 150·13,3333 = 1800 - 2000 = -200.
    assert s["mezcla"] == "-200.00"
    # Precio: 1320 + 600 - 1800 = 120.
    assert s["precio"] == "120.00"
    assert s["nuevos"] == "500.00" and s["retirados"] == "-300.00"
    assert s["sin_producto"] == "60.00" and s["no_comparables"] == "0.00"
    assert s["residuo"] == "0.00"
    # Los pasos suman exactamente la variación.
    assert sum(D(v) for k, v in s.items() if k not in {"inicio", "fin"}) == D("180.00")


def test_el_redondeo_queda_en_un_residuo_visible() -> None:
    # Tres productos con precios que no dividen exactamente: el residuo absorbe los céntimos.
    products = [
        Product(1, "A", D("100.01"), D("133.34"), D(3), D(4)),
        Product(2, "B", D("200.02"), D("150.03"), D(7), D(5)),
        Product(3, "C", D("50.05"), D("90.07"), D(1), D(2)),
    ]
    bridge = sales_bridge(products)
    total = sum(D(s["valor"]) for s in bridge["puente"] if s["tipo"] == "paso")
    assert D(bridge["ventas_anterior"]) + total == D(bridge["ventas_actual"])
    assert abs(D(bridge["residuo"])) <= D("0.03")


def test_cantidades_incomparables_van_a_su_bloque() -> None:
    products = [
        Product(1, "Con devolución neta", D(500), D(-100), D(10), D(-2)),
        Product(2, "Normal", D(100), D(120), D(10), D(10)),
    ]
    bridge = sales_bridge(products)
    s = steps(bridge)
    assert s["no_comparables"] == "-600.00"
    assert s["precio"] == "20.00" and s["volumen"] == "0.00" and s["mezcla"] == "0.00"
    assert bridge["productos_comparables"] == 1 and bridge["productos_total"] == 2


def test_sin_productos_comparables_no_inventa_efectos() -> None:
    bridge = sales_bridge([Product(None, "Sin producto", D(100), D(80), D(0), D(0))])
    s = steps(bridge)
    assert s["volumen"] == s["mezcla"] == s["precio"] == "0.00"
    assert s["sin_producto"] == "-20.00" and bridge["productos"] == []


def test_la_estimacion_de_circulante_no_es_ebitda() -> None:
    wc = working_capital(D("4800000"), D("3000000"), {"cobro": 10, "inventario": 5, "pago": 15})
    # Ejemplo de la especificación: 10 días de cobro sobre 4.800.000 a 365 días.
    assert wc["cobro"]["liberacion"] == "131506.85"
    assert wc["inventario"]["liberacion"] == "41095.89"
    assert wc["pago"]["liberacion"] == "123287.67"
    assert any("no beneficio ni caja recurrente" in n for n in wc["notas"])
    assert (
        working_capital(D(0), D(0), {"cobro": 10, "inventario": 0, "pago": 0})["cobro"][
            "liberacion"
        ]
        == "0.00"
    )


def test_punto_de_equilibrio() -> None:
    be = break_even(D(1000), D(600), D(300))
    assert be["tasa_contribucion"] == "0.4000" and be["punto_equilibrio"] == "750.00"
    assert break_even(D(1000), D(1200), D(300))["punto_equilibrio"] is None
    assert break_even(D(0), D(0), D(300))["punto_equilibrio"] is None


def test_endpoint_con_el_libro_de_prueba_y_empresas_separadas(
    db: tuple[Engine, str], client: TestClient, auth_headers: dict[str, str]
) -> None:
    engine, tenant = db
    load_ledger(engine, tenant)
    headers = {**auth_headers, "X-Tenant-Id": tenant}
    insert(
        engine, "raw.product_product", tenant_id=tenant, odoo_id=77, name="Producto estrella"
    )  # fmt: skip
    # Una venta con producto y cantidad en cada periodo, empresa 1, sobre la cuenta 700000.
    today = date.today()
    for number, (day, balance, qty) in enumerate(
        [
            (today - timedelta(days=30), "-1000.00", "10"),
            (today - timedelta(days=400), "-800.00", "10"),
        ]
    ):
        insert(
            engine,
            "raw.account_move_line",
            tenant_id=tenant,
            odoo_id=990000 + number,
            move_id=990000 + number,
            date=day,
            company_id=1,
            parent_state="posted",
            account_id=700000,
            product_id=77,
            quantity=Decimal(qty),
            journal_id=1,
            debit=Decimal(0),
            credit=-Decimal(balance),
            balance=Decimal(balance),
            display_type="product",
        )
    response = client.get("/bi-plus/diagnostico", headers=headers, params={"dias_cobro": 10})
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["corte"]["sincronizacion_id"] is None  # sin sincronización registrada
    [company] = [e for e in body["empresas"] if e["empresa_id"] == 1]
    star = [p for p in company["productos"] if p["producto"] == "Producto estrella"]
    assert star and star[0]["efecto_precio"] == "200.00"
    assert company["moneda"] == "EUR" and company["empresa"] == "Empresa Demo"
    # El puente cierra con el total de ventas de la propia empresa.
    pasos = sum(Decimal(s["valor"]) for s in company["puente"] if s["tipo"] == "paso")
    assert Decimal(company["ventas_anterior"]) + pasos == Decimal(company["ventas_actual"])
    filtered = client.get("/bi-plus/diagnostico", headers=headers, params={"empresa": 2}).json()
    assert [e["empresa_id"] for e in filtered["empresas"]] in ([2], [])
    assert (
        client.get("/bi-plus/diagnostico", headers=headers, params={"dias_cobro": 400}).status_code
        == 422
    )
