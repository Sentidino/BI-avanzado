"""Escenarios sobre datos reales (06a): base congelada, escenarios y versiones."""

from datetime import date, timedelta
from decimal import Decimal
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import Engine, text
from sqlalchemy.exc import DBAPIError

from engine.bi_plus.escenarios_modelo import add_months
from tests.support.crm import insert
from tests.test_bi_plus_fiscal import company

D = Decimal
CUT = date.today().replace(day=1) - timedelta(days=1)  # último día del mes anterior
CUT_MONTH = f"{CUT.year:04d}-{CUT.month:02d}"
MONTHS = [add_months(CUT_MONTH, -i) for i in range(11, -1, -1)]
ACCOUNTS = {  # cuenta -> línea de informe
    570: "tesoreria", 430: "clientes", 400: "proveedores", 100: "patrimonio",
    700: "ingresos", 600: "coste_ventas", 640: "personal", 210: "activo_no_corriente",
}  # fmt: skip


class Ledger:
    def __init__(self, engine: Engine, tenant: str) -> None:
        self.engine, self.tenant, self.next_id = engine, tenant, 1

    def line(self, day: date, account: int, amount: str, empresa: int = 1) -> None:
        balance = D(amount)
        insert(
            self.engine, "raw.account_move_line", tenant_id=self.tenant, odoo_id=self.next_id,
            move_id=self.next_id, date=day, company_id=empresa, parent_state="posted",
            account_id=account, balance=balance, debit=max(balance, D(0)),
            credit=max(-balance, D(0)), display_type="product",
        )  # fmt: skip
        self.next_id += 1

    def entry(self, day: date, *lines: tuple[int, str], empresa: int = 1) -> None:
        assert sum(D(a) for _, a in lines) == 0
        for account, amount in lines:
            self.line(day, account, amount, empresa)


@pytest.fixture
def ledger(db: tuple[Engine, str]) -> Ledger:
    engine, tenant = db
    company(engine, tenant)
    company(engine, tenant, odoo_id=2, name="Otra empresa")
    for account, line in ACCOUNTS.items():
        insert(
            engine, "account_lines", tenant_id=tenant, cuenta_id=account, linea=line,
            origen="manual",
        )  # fmt: skip
    book = Ledger(engine, tenant)
    first = date.fromisoformat(f"{MONTHS[0]}-01") - timedelta(days=60)
    # Apertura: caja 10.000 y maquinaria 5.000 contra patrimonio 15.000.
    book.entry(first, (570, "10000.00"), (210, "5000.00"), (100, "-15000.00"))
    for month in MONTHS:
        day = date.fromisoformat(f"{month}-15")
        book.entry(day, (570, "10000.00"), (700, "-10000.00"))
        book.entry(day, (600, "4000.00"), (570, "-4000.00"))
        book.entry(day, (640, "2000.00"), (570, "-2000.00"))
    return book


def post(client: TestClient, headers: dict[str, str], url: str, **body: Any) -> Any:
    return client.post(f"/bi-plus/escenarios{url}", headers=headers, json=body)


@pytest.fixture
def api(
    ledger: Ledger, client: TestClient, auth_headers: dict[str, str]
) -> tuple[Ledger, TestClient, dict[str, str]]:
    return ledger, client, {**auth_headers, "X-Tenant-Id": ledger.tenant}


def freeze(client: TestClient, headers: dict[str, str], **extra: Any) -> Any:
    return post(client, headers, "/bases", empresa=1, nombre="Cierre de octubre", **extra)


def test_la_base_congela_el_historico_y_el_balance_de_apertura_y_cuadra(
    api: tuple[Ledger, TestClient, dict[str, str]],
) -> None:
    _, client, headers = api
    response = freeze(client, headers)
    assert response.status_code == 200, response.text
    base = response.json()
    assert base["corte"] == CUT.isoformat() and base["moneda"] == "EUR"
    assert base["etiqueta"] == "SIMULACIÓN — NO REAL" and len(base["hash"]) == 64
    data = client.get(f"/bi-plus/escenarios/bases/{base['id']}", headers=headers).json()["datos"]
    assert data["meses"] == MONTHS
    assert data["resultado"]["ingresos"] == ["10000.00"] * 12
    assert data["resultado"]["coste_ventas"] == ["4000.00"] * 12
    assert data["resultado"]["personal"] == ["2000.00"] * 12
    # Caja: 10.000 + 12 x (10.000 - 4.000 - 2.000); PN = 15.000 + 12 x 4.000 de resultados.
    assert data["apertura"]["tesoreria"] == "58000.00"
    assert data["apertura"]["activo_no_corriente"] == "5000.00"
    assert data["apertura"]["patrimonio_neto"] == "63000.00"
    assert data["cuadre"] == {"libro": "0.00", "sin_linea": "0.00"}


def test_una_base_es_inmutable_en_la_base_de_datos(
    api: tuple[Ledger, TestClient, dict[str, str]],
) -> None:
    ledger, client, headers = api
    base_id = freeze(client, headers).json()["id"]
    with pytest.raises(DBAPIError, match="inmutable"), ledger.engine.begin() as conn:
        conn.execute(
            text("UPDATE scenario_bases SET nombre = 'otra' WHERE id = :i"), {"i": base_id}
        )


def test_no_se_congela_con_cuentas_sin_linea_ni_con_el_libro_descuadrado(
    api: tuple[Ledger, TestClient, dict[str, str]],
) -> None:
    ledger, client, headers = api
    ledger.entry(CUT - timedelta(days=3), (999, "100.00"), (570, "-100.00"))  # 999 sin línea
    response = freeze(client, headers)
    assert response.status_code == 422
    assert "sin línea de informe" in response.json()["detail"]
    ledger.entry(CUT - timedelta(days=3), (570, "100.00"), (999, "-100.00"))  # compensa
    ledger.line(CUT - timedelta(days=2), 570, "50.00")  # un apunte sin contrapartida
    response = freeze(client, headers)
    assert response.status_code == 422
    assert "no está balanceado" in response.json()["detail"]


def test_validaciones_de_la_fecha_de_corte_y_de_la_empresa(
    api: tuple[Ledger, TestClient, dict[str, str]],
) -> None:
    _, client, headers = api
    assert freeze(client, headers, corte=(CUT - timedelta(days=1)).isoformat()).status_code == 422
    future = (date.today().replace(day=1) + timedelta(days=62)).replace(day=1) - timedelta(days=1)
    assert freeze(client, headers, corte=future.isoformat()).status_code == 422
    missing = post(client, headers, "/bases", empresa=77, nombre="Empresa fantasma")
    assert missing.status_code == 404
    empty = post(client, headers, "/bases", empresa=2, nombre="Sin apuntes de ventas")
    assert empty.status_code == 422 and "nada que congelar" in empty.json()["detail"]


def test_el_escenario_calcula_con_el_motor_y_lleva_hash_y_etiqueta(
    api: tuple[Ledger, TestClient, dict[str, str]],
) -> None:
    _, client, headers = api
    base_id = freeze(client, headers).json()["id"]
    response = post(
        client, headers, "", base_id=base_id, nombre="Subida del 2 %",
        supuestos={"crecimiento_ventas_pct": "2", "dias_cobro": "30"},
    )  # fmt: skip
    assert response.status_code == 200, response.text
    scenario = response.json()
    assert scenario["etiqueta"] == "SIMULACIÓN — NO REAL"
    assert scenario["version"]["numero"] == 1 and len(scenario["version"]["hash_inputs"]) == 64
    results = scenario["resultados"]
    assert results["meses"][0] == add_months(CUT_MONTH, 1) and len(results["meses"]) == 12
    assert results["cuadre"]["balance_diferencia_maxima"] == "0.00"
    # Ventas del primer mes proyectado: 10.000 x 1,02.
    assert results["pyg"]["ventas"][0] == "10200.00"
    assert scenario["datos_posteriores"] is False
    detail = client.get(f"/bi-plus/escenarios/{scenario['id']}", headers=headers).json()
    assert detail["resultados"] == results and detail["supuestos"]["dias_cobro"] == "30"
    listed = client.get("/bi-plus/escenarios", headers=headers).json()
    assert [s["id"] for s in listed["escenarios"]] == [scenario["id"]]


def test_mismas_entradas_mismo_hash_y_otro_supuesto_otro_hash(
    api: tuple[Ledger, TestClient, dict[str, str]],
) -> None:
    _, client, headers = api
    base_id = freeze(client, headers).json()["id"]

    def hash_of(**assumptions: Any) -> str:
        created = post(client, headers, "", base_id=base_id, nombre="Prueba", supuestos=assumptions)
        assert created.status_code == 200, created.text
        value: str = created.json()["version"]["hash_inputs"]
        return value

    assert hash_of(dias_cobro="30") == hash_of(dias_cobro="30")
    assert hash_of(dias_cobro="30") != hash_of(dias_cobro="31")


def test_datos_posteriores_a_la_base_se_avisan_sin_cambiar_el_escenario(
    api: tuple[Ledger, TestClient, dict[str, str]],
) -> None:
    ledger, client, headers = api
    base_id = freeze(client, headers).json()["id"]
    scenario = post(client, headers, "", base_id=base_id, nombre="Base de octubre").json()
    ledger.entry(date.today(), (570, "500.00"), (700, "-500.00"))
    detail = client.get(f"/bi-plus/escenarios/{scenario['id']}", headers=headers).json()
    assert detail["datos_posteriores"] is True
    assert detail["resultados"] == scenario["resultados"]  # el histórico no se sustituye


def test_supuestos_invalidos_y_base_sin_ventas_dan_error_claro(
    api: tuple[Ledger, TestClient, dict[str, str]],
) -> None:
    ledger, client, headers = api
    base_id = freeze(client, headers).json()["id"]
    bad = post(
        client, headers, "", base_id=base_id, nombre="Horizonte", supuestos={"horizonte": 99}
    )
    assert bad.status_code == 422 and "horizonte" in bad.json()["detail"]
    unknown = post(client, headers, "", base_id=base_id, nombre="Raro", supuestos={"inventado": 1})
    assert unknown.status_code == 422
    # Una empresa solo con apertura se puede congelar, pero no proyectar: no tiene ritmo de ventas.
    ledger.entry(date(2020, 1, 1), (570, "100.00"), (100, "-100.00"), empresa=2)
    base2 = post(client, headers, "/bases", empresa=2, nombre="Solo apertura").json()["id"]
    flat = post(client, headers, "", base_id=base2, nombre="Sin ventas")
    assert flat.status_code == 422 and "no tiene ventas positivas" in flat.json()["detail"]
    assert client.get("/bi-plus/escenarios/9999", headers=headers).status_code == 404


def scenario(
    client: TestClient, headers: dict[str, str], base_id: int, name: str, **assumptions: Any
) -> dict[str, Any]:
    response = post(client, headers, "", base_id=base_id, nombre=name, supuestos=assumptions)
    assert response.status_code == 200, response.text
    body: dict[str, Any] = response.json()
    return body


def test_editar_supuestos_crea_una_revision_y_la_version_publicada_no_cambia(
    api: tuple[Ledger, TestClient, dict[str, str]],
) -> None:
    _, client, headers = api
    base_id = freeze(client, headers).json()["id"]
    first = scenario(client, headers, base_id, "Escenario base")
    url = f"/bi-plus/escenarios/{first['id']}"
    revised = client.post(
        f"{url}/versiones", headers=headers,
        json={"supuestos": {"personal_variacion_pct": "10"}, "motivo": "Subida salarial del 10 %"},
    )  # fmt: skip
    assert revised.status_code == 200, revised.text
    body = revised.json()
    assert body["sin_cambios"] is False and body["version"]["numero"] == 2
    assert body["version"]["motivo"] == "Subida salarial del 10 %"
    assert body["version"]["es_ultima"] is True and body["version"]["total"] == 2
    assert body["resultados"]["pyg"]["personal"][0] == "2200.00"
    # La versión 1 sigue siendo exactamente la que se calculó.
    old = client.get(url, headers=headers, params={"version": 1}).json()
    assert old["resultados"] == first["resultados"] and old["version"]["es_ultima"] is False
    versions = client.get(f"{url}/versiones", headers=headers).json()["versiones"]
    assert [v["numero"] for v in versions] == [2, 1] and versions[1]["motivo"] is None
    assert client.get(url, headers=headers, params={"version": 9}).status_code == 404


def test_las_mismas_entradas_no_crean_una_version_nueva(
    api: tuple[Ledger, TestClient, dict[str, str]],
) -> None:
    _, client, headers = api
    base_id = freeze(client, headers).json()["id"]
    first = scenario(client, headers, base_id, "Escenario base", dias_cobro="30")
    same = client.post(
        f"/bi-plus/escenarios/{first['id']}/versiones", headers=headers,
        json={"supuestos": {"dias_cobro": "30"}, "motivo": "Sin cambios reales"},
    )  # fmt: skip
    assert same.status_code == 200 and same.json()["sin_cambios"] is True
    assert same.json()["version"]["numero"] == 1 and same.json()["version"]["total"] == 1


def test_la_revision_valida_por_campo_y_exige_motivo(
    api: tuple[Ledger, TestClient, dict[str, str]],
) -> None:
    _, client, headers = api
    base_id = freeze(client, headers).json()["id"]
    first = scenario(client, headers, base_id, "Escenario base")
    url = f"/bi-plus/escenarios/{first['id']}/versiones"
    bad = client.post(
        url, headers=headers, json={"supuestos": {"dias_cobro": "-5"}, "motivo": "Probar"}
    )
    assert bad.status_code == 422 and "dias_cobro" in bad.json()["detail"]
    short = client.post(url, headers=headers, json={"supuestos": {}, "motivo": "ok"})
    assert short.status_code == 422  # motivo de menos de 3 caracteres
    versions = client.get(f"/bi-plus/escenarios/{first['id']}/versiones", headers=headers).json()
    assert len(versions["versiones"]) == 1  # ningún intento fallido deja versión


def test_clonar_copia_los_supuestos_en_un_escenario_nuevo_sobre_la_misma_base(
    api: tuple[Ledger, TestClient, dict[str, str]],
) -> None:
    _, client, headers = api
    base_id = freeze(client, headers).json()["id"]
    first = scenario(client, headers, base_id, "Original", crecimiento_ventas_pct="1.5")
    cloned = client.post(
        f"/bi-plus/escenarios/{first['id']}/clonar", headers=headers, json={"nombre": "Copia"}
    )
    assert cloned.status_code == 200, cloned.text
    copy = cloned.json()
    assert copy["id"] != first["id"] and copy["base"]["id"] == base_id
    assert copy["version"]["numero"] == 1
    assert copy["version"]["hash_inputs"] == first["version"]["hash_inputs"]
    assert copy["resultados"] == first["resultados"]


def test_comparar_da_diferencias_contra_la_primera_con_cifras_a_mano(
    api: tuple[Ledger, TestClient, dict[str, str]],
) -> None:
    _, client, headers = api
    base_id = freeze(client, headers).json()["id"]
    a = scenario(client, headers, base_id, "Base")
    b = scenario(client, headers, base_id, "Más personal", personal_variacion_pct="10")
    response = client.get(
        "/bi-plus/escenarios/comparar", headers=headers, params=[("ref", a["id"]), ("ref", b["id"])]
    )
    assert response.status_code == 200, response.text
    body = response.json()
    first, second = body["columnas"]
    # Ventas 10.000, coste 4.000 y personal 2.000 (2.200 con +10 %): EBITDA 4.000 o 3.800 al mes.
    assert first["metricas"]["ebitda"] == "48000.00" and second["metricas"]["ebitda"] == "45600.00"
    assert second["diferencia"]["ebitda"] == "-2400.00" and first["diferencia"]["ebitda"] == "0.00"
    assert body["supuestos_que_difieren"] == ["personal_variacion_pct"]
    assert body["horizonte_comun"] == 12 and len(first["serie_caja"]) == 12
    assert body["etiqueta"] == "SIMULACIÓN — NO REAL" and "probabilidades" in body["nota"]


def test_comparar_usa_el_horizonte_comun_y_acepta_versiones_concretas(
    api: tuple[Ledger, TestClient, dict[str, str]],
) -> None:
    _, client, headers = api
    base_id = freeze(client, headers).json()["id"]
    a = scenario(client, headers, base_id, "Largo")
    b = scenario(client, headers, base_id, "Corto", horizonte=6)
    client.post(
        f"/bi-plus/escenarios/{a['id']}/versiones", headers=headers,
        json={"supuestos": {"horizonte": 24}, "motivo": "Probar a dos años"},
    )  # fmt: skip
    refs = [("ref", f"{a['id']}:1"), ("ref", str(b["id"])), ("ref", f"{a['id']}:2")]
    body = client.get("/bi-plus/escenarios/comparar", headers=headers, params=refs).json()
    assert body["horizonte_comun"] == 6 and len(body["meses"]) == 6
    assert body["columnas"][0]["metricas"]["ebitda"] == "24000.00"  # 6 meses a 4.000
    assert [c["version"] for c in body["columnas"]] == [1, 1, 2]


def test_comparar_rechaza_bases_distintas_y_numeros_de_versiones_invalidos(
    api: tuple[Ledger, TestClient, dict[str, str]],
) -> None:
    _, client, headers = api
    first_base = freeze(client, headers).json()["id"]
    second_base = freeze(client, headers).json()["id"]
    a = scenario(client, headers, first_base, "En la primera")
    b = scenario(client, headers, second_base, "En la segunda")
    get = client.get
    url = "/bi-plus/escenarios/comparar"
    other = get(url, headers=headers, params=[("ref", a["id"]), ("ref", b["id"])])
    assert other.status_code == 422 and "misma base" in other.json()["detail"]
    assert get(url, headers=headers, params=[("ref", a["id"])]).status_code == 422
    four = [("ref", a["id"])] * 4
    assert get(url, headers=headers, params=four).status_code == 422
    same = [("ref", a["id"]), ("ref", f"{a['id']}:1")]
    assert get(url, headers=headers, params=same).status_code == 422
    junk = [("ref", "x"), ("ref", a["id"])]
    assert get(url, headers=headers, params=junk).status_code == 422
    missing = [("ref", a["id"]), ("ref", f"{a['id']}:7")]
    assert get(url, headers=headers, params=missing).status_code == 404
