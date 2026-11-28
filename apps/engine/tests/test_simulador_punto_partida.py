"""Simulador (SIM-3): el punto de partida sale de los datos reales y cuadra con el libro."""

from datetime import date, timedelta
from decimal import Decimal
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import Engine, text

from engine.bi_plus.escenarios_modelo import add_months
from engine.simulador.modelo import Plan, simular
from tests.support.crm import insert
from tests.test_bi_plus_fiscal import company

D = Decimal
URL = "/simulador/punto-de-partida"
CUT = date.today().replace(day=1) - timedelta(days=1)
CUT_MONTH = f"{CUT.year:04d}-{CUT.month:02d}"
MONTHS = [add_months(CUT_MONTH, -i) for i in range(11, -1, -1)]
ACCOUNTS = {  # cuenta -> línea de informe
    570: "tesoreria", 430: "clientes", 400: "proveedores", 100: "patrimonio",
    700: "ingresos", 600: "coste_ventas", 640: "personal", 629: "otros_gastos_explotacion",
    628: "otros_gastos_explotacion",
}  # fmt: skip
NAMES = {629: "Servicios profesionales", 628: "Suministros"}


class Book:
    def __init__(self, engine: Engine, tenant: str) -> None:
        self.engine, self.tenant, self.next_id = engine, tenant, 1

    def line(self, day: date, account: int, amount: str, product: int | None = None) -> None:
        balance = D(amount)
        insert(
            self.engine, "raw.account_move_line", tenant_id=self.tenant, odoo_id=self.next_id,
            move_id=self.next_id, date=day, company_id=1, parent_state="posted",
            account_id=account, product_id=product, balance=balance,
            debit=max(balance, D(0)), credit=max(-balance, D(0)), display_type="product",
        )  # fmt: skip
        self.next_id += 1

    def entry(self, day: date, *lines: tuple[Any, ...]) -> None:
        assert sum(D(line[1]) for line in lines) == 0
        for line in lines:
            self.line(day, *line)


def seed_book(db: tuple[Engine, str]) -> Book:
    """Doce meses: ventas de 10.000 (familia Equipos 6.000 y Servicios 4.000), coste de 4.000
    (3.000 + 800 con producto y 200 sin él), personal 2.000, gastos 600 y un extra de 300 en el
    mes 3. Clientes 30.000 y proveedores 12.000 al corte."""
    engine, tenant = db
    company(engine, tenant)
    for account, line in ACCOUNTS.items():
        insert(engine, "account_lines", tenant_id=tenant, cuenta_id=account, linea=line,
               origen="manual")  # fmt: skip
    for account, name in NAMES.items():
        insert(engine, "raw.account_account", tenant_id=tenant, odoo_id=account, name=name,
               code=str(account))  # fmt: skip
    for cat, name in ((10, "Equipos"), (11, "Servicios")):
        insert(engine, "raw.product_category", tenant_id=tenant, odoo_id=cat, name=name)
    for prod, cat in ((1, 10), (2, 11)):
        insert(engine, "raw.product_product", tenant_id=tenant, odoo_id=prod, name=f"P{prod}",
               categ_id=cat)  # fmt: skip
    b = Book(engine, tenant)
    old = date.fromisoformat(f"{MONTHS[0]}-01") - timedelta(days=60)
    b.entry(old, (570, "10000.00"), (100, "-10000.00"))
    b.entry(old, (430, "30000.00"), (100, "-30000.00"))
    b.entry(old, (100, "12000.00"), (400, "-12000.00"))
    for i, month in enumerate(MONTHS):
        day = date.fromisoformat(f"{month}-15")
        b.entry(day, (570, "6000.00"), (700, "-6000.00", 1))
        b.entry(day, (570, "4000.00"), (700, "-4000.00", 2))
        b.entry(day, (600, "3000.00", 1), (570, "-3000.00"))
        b.entry(day, (600, "800.00", 2), (570, "-800.00"))
        b.entry(day, (600, "200.00"), (570, "-200.00"))
        b.entry(day, (640, "2000.00"), (570, "-2000.00"))
        b.entry(day, (629, "500.00"), (570, "-500.00"))
        extra = "400.00" if i == 2 else "100.00"
        b.entry(day, (628, extra), (570, f"-{extra}"))
    return b


@pytest.fixture
def book(db: tuple[Engine, str]) -> Book:
    return seed_book(db)


@pytest.fixture
def api(
    book: Book, client: TestClient, auth_headers: dict[str, str]
) -> tuple[Book, TestClient, dict[str, str]]:
    return book, client, {**auth_headers, "X-Tenant-Id": book.tenant}


def get(api: Any, **params: Any) -> Any:
    _, client, headers = api
    return client.get(URL, headers=headers, params={"empresa": 1, **params})


def test_las_ventas_salen_por_familia_con_su_coste_y_cuadran(api: Any) -> None:
    out = get(api).json()
    plan = out["plan"]
    lines = {line["nombre"]: line for line in plan["ventas"]}
    assert set(lines) == {"Equipos", "Servicios"}
    assert lines["Equipos"]["serie"] == ["6000.00"] * 12
    assert lines["Servicios"]["serie"] == ["4000.00"] * 12
    # El coste sin producto (200 al mes) se reparte por peso en ventas (60 % / 40 %):
    # Equipos (36.000 + 1.440) / 72.000 = 52 % y Servicios (9.600 + 960) / 48.000 = 22 %.
    assert D(lines["Equipos"]["coste_pct"]) == D("52")
    assert D(lines["Servicios"]["coste_pct"]) == D("22")
    cuadre = out["cuadre"]
    assert cuadre["comprobado"] is True
    assert cuadre["bloques"]["ventas"] == {
        "real": "120000.00", "plan": "120000.00", "diferencia": "0.00",
    }  # fmt: skip
    assert cuadre["bloques"]["coste_ventas"]["plan"] == "48000.00"
    assert cuadre["mayor_diferencia"] == "0.00"


def test_personal_gastos_caja_y_dias_salen_del_libro(api: Any) -> None:
    out = get(api).json()
    plan, origin = out["plan"], out["origen"]
    [staff] = plan["puestos"]
    assert staff["nombre"] == "Plantilla actual" and staff["sueldo_bruto_anual"] == "24000.00"
    expenses = {e["nombre"]: e for e in plan["gastos_fijos"]}
    assert list(expenses) == ["Servicios profesionales", "Suministros"]  # de mayor a menor
    assert sum(D(v) for v in expenses["Servicios profesionales"]["serie"]) == D("6000")
    assert sum(D(v) for v in expenses["Suministros"]["serie"]) == D("1500")
    assert expenses["Suministros"]["serie"][2] == "400.00"  # el mes del extra
    # Caja: 10.000 + 12 x (10.000 - 4.000 - 2.000 - 600) - 300 = 50.500.
    assert plan["caja_inicial"] == "50500.00"
    assert plan["clientes_inicial"] == "30000.00" and plan["proveedores_inicial"] == "12000.00"
    # Con la regla del modelo (saldo = flujo del mes x días / 30): 30.000 x 360 / 120.000 = 90.
    assert D(plan["dias_cobro"]) == D("90") and D(plan["dias_pago"]) == D("90")
    assert origin["caja_inicial"] == "odoo" and origin["dias_cobro"] == "sugerido"
    assert origin["ventas.v_equipos"] == "odoo"
    assert any("no guarda las nóminas por persona" in w for w in out["avisos"])
    assert out["fiable"] is True


def test_el_plan_de_partida_se_puede_simular_y_reproduce_el_año(api: Any) -> None:
    plan = Plan.model_validate(get(api).json()["plan"])
    result = simular(plan)
    totals = result["pyg_totales"]
    assert totals["ventas"] == "120000.00"
    assert totals["coste_ventas"] == "48000.00"
    assert totals["personal"] == "24000.00"
    assert totals["gastos_fijos"] == "7500.00"
    assert result["meses"][0] == add_months(CUT_MONTH, 1)


def test_horizonte_mayor_repite_los_doce_meses_y_no_comprueba_el_cuadre(api: Any) -> None:
    out = get(api, horizonte=24).json()
    line = out["plan"]["ventas"][0]
    assert len(line["serie"]) == 24 and line["serie"][:12] == line["serie"][12:]
    assert out["cuadre"]["comprobado"] is False
    exp = out["plan"]["gastos_fijos"][1]["serie"]  # Suministros, con su mes 3 de 400
    assert exp[2] == exp[14] == "400.00"


def test_proveedor_principal_y_proveedores_mayores(api: Any) -> None:
    book, _, _ = api
    engine, tenant = book.engine, book.tenant
    insert(engine, "raw.res_partner", tenant_id=tenant, odoo_id=1, name="Proveedor Uno")
    insert(engine, "raw.res_partner", tenant_id=tenant, odoo_id=2, name="Proveedor Dos")
    day = f"{MONTHS[3]}-10T10:00:00+00:00"
    for order, partner, product, amount in ((1, 1, 1, "5000"), (2, 2, 1, "2000"), (3, 2, 2, "900")):
        insert(engine, "raw.purchase_order", tenant_id=tenant, odoo_id=order, partner_id=partner,
               state="purchase", date_order=day, company_id=1)  # fmt: skip
        insert(engine, "raw.purchase_order_line", tenant_id=tenant, odoo_id=order,
               order_id=order, product_id=product, price_subtotal=D(amount), company_id=1,
               display_type=None)  # fmt: skip
    out = get(api).json()
    lines = {line["nombre"]: line for line in out["plan"]["ventas"]}
    assert lines["Equipos"]["proveedor"] == "Proveedor Uno"
    assert lines["Servicios"]["proveedor"] == "Proveedor Dos"
    assert out["proveedores_principales"] == [
        {"nombre": "Proveedor Uno", "compras": "5000.00"},
        {"nombre": "Proveedor Dos", "compras": "2900.00"},
    ]


def test_un_libro_descuadrado_o_con_cuentas_sin_linea_se_avisa_sin_inventar(api: Any) -> None:
    book, _, _ = api
    book.line(CUT, 570, "100.00")  # un apunte suelto: el libro ya no balancea
    out = get(api).json()
    assert out["fiable"] is False
    assert any("no está balanceado" in w and "100.00" in w for w in out["avisos"])
    book.line(CUT, 999, "-100.00")  # cuadra el libro, pero la cuenta 999 no tiene línea
    out = get(api).json()
    assert any("sin línea de informe" in w and "-100.00" in w for w in out["avisos"])


def test_otros_resultados_quedan_fuera_del_plan_y_se_dicen(api: Any) -> None:
    book, _, _ = api
    engine = book.engine
    insert(engine, "account_lines", tenant_id=book.tenant, cuenta_id=662, linea="financieros",
           origen="manual")  # fmt: skip
    book.entry(CUT, (662, "-250.00"), (570, "250.00"))
    out = get(api).json()
    assert out["fuera_del_plan"] == {"financieros": "250.00"}


def test_el_tipo_de_impuesto_se_observa_solo_si_hubo_beneficio(api: Any) -> None:
    book, _, _ = api
    assert D(get(api).json()["plan"]["tipo_impuesto_pct"]) == D("0")
    insert(book.engine, "account_lines", tenant_id=book.tenant, cuenta_id=630,
           linea="impuestos", origen="manual")  # fmt: skip
    # Beneficio del año: 120.000 - 48.000 - 24.000 - 7.500 = 40.500; impuesto 10.125 = 25 %.
    book.entry(CUT, (630, "10125.00"), (570, "-10125.00"))
    assert D(get(api).json()["plan"]["tipo_impuesto_pct"]) == D("25")


def test_sin_ventas_en_doce_meses_no_hay_punto_de_partida(
    db: tuple[Engine, str], client: TestClient, auth_headers: dict[str, str]
) -> None:
    engine, tenant = db
    company(engine, tenant)
    insert(engine, "account_lines", tenant_id=tenant, cuenta_id=570, linea="tesoreria",
           origen="manual")  # fmt: skip
    insert(engine, "account_lines", tenant_id=tenant, cuenta_id=100, linea="patrimonio",
           origen="manual")  # fmt: skip
    book = Book(engine, tenant)
    book.entry(CUT, (570, "100.00"), (100, "-100.00"))
    h = {**auth_headers, "X-Tenant-Id": tenant}
    res = client.get(URL, headers=h, params={"empresa": 1})
    assert res.status_code == 422 and "no hay ventas" in res.json()["detail"]
    res = client.get(URL, headers=h, params={"empresa": 7})
    assert res.status_code == 404


def test_la_fecha_de_corte_tiene_que_ser_fin_de_mes_y_no_futura(api: Any) -> None:
    res = get(api, corte=(CUT - timedelta(days=1)).isoformat())
    assert res.status_code == 422 and "último día de un mes" in res.json()["detail"]
    next_month_end = (CUT + timedelta(days=45)).replace(day=1) - timedelta(days=1)
    res = get(api, corte=next_month_end.isoformat())
    assert res.status_code == 422 and "futura" in res.json()["detail"]


def test_otro_cliente_no_ve_la_empresa_del_primero(api: Any, auth_headers: dict[str, str]) -> None:
    book, client, _ = api
    with book.engine.begin() as conn:
        other = str(
            conn.execute(
                text("INSERT INTO tenants (slug, name) VALUES ('otro', 'Otro') RETURNING id")
            ).scalar_one()
        )
    res = client.get(URL, headers={**auth_headers, "X-Tenant-Id": other}, params={"empresa": 1})
    assert res.status_code == 404


def test_las_familias_con_ventas_netas_negativas_se_avisan(api: Any) -> None:
    book, _, _ = api
    insert(book.engine, "raw.product_category", tenant_id=book.tenant, odoo_id=12, name="Devueltos")
    insert(book.engine, "raw.product_product", tenant_id=book.tenant, odoo_id=3, name="P3",
           categ_id=12)  # fmt: skip
    book.entry(CUT, (700, "500.00", 3), (570, "-500.00"))  # un abono sin ventas: neto negativo
    out = get(api).json()
    assert {line["nombre"] for line in out["plan"]["ventas"]} == {"Equipos", "Servicios"}
    assert any("«Otras familias»" in w and "-500.00" in w for w in out["avisos"])
    assert out["cuadre"]["bloques"]["ventas"]["diferencia"] == "500.00"


# ------------------------------------------------------------------------------ laboratorio (SIM-6)

LAB = "/simulador/laboratorio"


def lab(api: Any, **body: Any) -> Any:
    _, client, headers = api
    return client.post(LAB, headers=headers, json={"empresa": 1, **body})


def test_sin_palancas_el_escenario_es_el_plan_y_no_hay_efectos(api: Any) -> None:
    out = lab(api).json()
    assert out["etiqueta"] == "SIMULACIÓN — NO REAL"
    assert out["escenario"] == out["base"]
    assert out["descomposicion"]["efectos"] == []
    assert out["diferencias"]["resultado"] == "0.00"
    assert out["base"]["indicadores"]["resultado_total"] == "40500.00"
    assert out["plan"]["ventas"][0]["nombre"] == "Equipos"


def test_el_escenario_y_la_cascada_salen_del_motor_y_suman_el_cambio(api: Any) -> None:
    out = lab(api, palancas={"volumen_pct": "10", "precio_pct": "5"}).json()
    # Volumen +10 %: ventas +12.000 y coste +4.800 = +7.200. Luego precio +5 % sobre 132.000: +6.600.
    effects = {e["palanca"]: e["efecto_resultado"] for e in out["descomposicion"]["efectos"]}
    assert effects == {"volumen": "7200.00", "precio": "6600.00"}
    assert out["descomposicion"]["total"]["resultado"] == "13800.00"
    assert out["escenario"]["indicadores"]["resultado_total"] == "54300.00"
    assert out["base"]["indicadores"]["resultado_total"] == "40500.00"  # el plan no se toca
    # Diferencias frente al plan, calculadas por el motor: ventas 138.600 - 120.000 y 13.800 / 40.500.
    assert out["diferencias"]["ventas"] == "18600.00"
    assert out["diferencias"]["resultado"] == "13800.00"
    assert out["diferencias"]["resultado_pct"] == "34.07"


def test_la_sensibilidad_mueve_cada_palanca_sola_un_paso_arriba_y_abajo(api: Any) -> None:
    out = lab(api).json()["sensibilidad"]
    assert "no se suman" in out["aviso"]
    rows = {r["palanca"]: r for r in out["filas"]}
    assert rows["volumen_pct"]["bajo"]["resultado"] == "-7200.00"
    assert rows["volumen_pct"]["alto"]["resultado"] == "7200.00"
    assert rows["precio_pct"]["alto"]["resultado"] == "6000.00"
    assert rows["personal_pct"]["alto"]["resultado"] == "-2400.00"
    assert rows["personal_pct"]["bajo"]["resultado"] == "2400.00"
    assert rows["gastos_fijos_pct"]["alto"]["resultado"] == "-750.00"
    assert rows["proveedores"]["alto"]["resultado"] == "-4800.00"
    # Los días de cobro no tocan el resultado, solo la caja: más días, menos caja mínima.
    assert rows["dias_cobro"]["alto"]["resultado"] == "0.00"
    assert (
        D(rows["dias_cobro"]["alto"]["caja_minima"])
        < 0
        < D(rows["dias_cobro"]["bajo"]["caja_minima"])
    )


def test_el_laboratorio_rechaza_una_palanca_imposible_y_una_empresa_sin_datos(api: Any) -> None:
    assert lab(api, palancas={"volumen_pct": "900"}).status_code == 422
    assert lab(api, palancas={"precio_pct": 5.5}).status_code == 422  # un decimal flotante no vale
    assert lab(api, empresa=7).status_code == 404
    assert lab(api, corte=(CUT - timedelta(days=1)).isoformat()).status_code == 422


def test_un_suceso_con_linea_inexistente_nombra_el_suceso_en_el_mensaje(api: Any) -> None:
    res = lab(
        api,
        palancas={
            "sucesos": [
                {"tipo": "perdida_ventas", "nombre": "Pierdo un cliente", "linea": "no_existe",
                 "pct": "50", "desde_mes": 4}
            ]
        },
    )  # fmt: skip
    detail = str(res.json()["detail"])
    assert res.status_code == 422 and "Pierdo un cliente" in detail and "no existe" in detail


def test_otro_cliente_no_calcula_el_laboratorio_de_la_empresa_del_primero(
    api: Any, auth_headers: dict[str, str]
) -> None:
    book, client, _ = api
    with book.engine.begin() as conn:
        other = str(
            conn.execute(
                text("INSERT INTO tenants (slug, name) VALUES ('otro2', 'Otro 2') RETURNING id")
            ).scalar_one()
        )
    res = client.post(LAB, headers={**auth_headers, "X-Tenant-Id": other}, json={"empresa": 1})
    assert res.status_code == 404
