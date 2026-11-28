"""Simulador (SIM-8a): aprobar un plan como presupuesto y medir las desviaciones frente al real."""

from datetime import date, timedelta
from decimal import Decimal
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import Engine, text

from engine.bi_plus.escenarios_modelo import add_months
from engine.simulador.presupuesto import _eur, _pct
from tests.test_bi_plus_fiscal import make_user
from tests.test_simulador_contenido import headers, new_plan, plan_json, put
from tests.test_simulador_punto_partida import CUT, MONTHS, seed_book

D = Decimal
ROOT = "/simulador"
NB = "\xa0"
FIRST = MONTHS[0]
YEAR, MONTH = int(FIRST[:4]), int(FIRST[5:])
# Con las cifras de `plan_json` y del libro de prueba, a mano (cada mes):
#   presupuesto  ventas 10.000, coste 4.000, margen 6.000, personal 2.600, gastos 500 -> 2.900
#   real         ventas 10.000, coste 4.000, margen 6.000, personal 2.000, gastos 600 -> 3.400
#                (el tercer mes los gastos son 900 por el extra de 300 -> 3.100)
# En los 12 meses: personal 24.000 frente a 31.200 (-7.200), gastos 7.500 frente a 6.000 (+1.500)
# y resultado de explotación 40.500 frente a 34.800 (+5.700).


@pytest.fixture
def setup(
    db: tuple[Engine, str], client: TestClient, auth_headers: dict[str, str]
) -> tuple[Engine, str, TestClient, dict[str, str], str]:
    engine, tenant = db
    seed_book(db)
    ana = make_user(engine, tenant, "cliente_admin", "ana@cliente.es")
    return engine, tenant, client, headers(auth_headers, tenant), ana


def make_plan(
    client: TestClient,
    h: dict[str, str],
    user: str,
    anio: int = YEAR,
    mes: int = MONTH,
    **extra: Any,
) -> dict[str, Any]:
    plan = new_plan(client, h, user, anio=anio, mes_inicio=mes, **extra)
    saved = put(client, h, plan, user, plan_json(anio, mes))
    assert saved.status_code == 200, saved.text
    return {**plan, "revision": saved.json()["revision"]}


def approve(client: TestClient, h: dict[str, str], plan: dict[str, Any], user: str) -> Any:
    return client.post(f"{ROOT}/planes/{plan['id']}/aprobar", headers=h, json={"user_id": user})


def variances(
    client: TestClient, h: dict[str, str], plan: dict[str, Any], user: str, **params: Any
) -> Any:
    return client.get(
        f"{ROOT}/planes/{plan['id']}/desviaciones", headers=h, params={"usuario": user, **params}
    )


def month_end(month: str) -> str:
    """Último día de un mes «AAAA-MM», como fecha de corte."""
    following = add_months(month, 1)
    return (date(int(following[:4]), int(following[5:]), 1) - timedelta(days=1)).isoformat()


def block(out: dict[str, Any], key: str) -> dict[str, Any]:
    return next(b for b in out["bloques"] if b["clave"] == key)


@pytest.fixture
def approved(setup: Any) -> tuple[Any, Any, dict[str, str], str, dict[str, Any]]:
    engine, _, client, h, ana = setup
    plan = make_plan(client, h, ana)
    assert approve(client, h, plan, ana).status_code == 200
    return engine, client, h, ana, plan


# ------------------------------------------------------------------------------------- aprobar


def test_aprobar_congela_el_plan_y_ya_no_se_puede_cambiar(setup: Any) -> None:
    _, _, client, h, ana = setup
    plan = make_plan(client, h, ana)
    before = client.get(
        f"{ROOT}/planes/{plan['id']}/presupuesto", headers=h, params={"usuario": ana}
    )
    assert before.json() == {"aprobado": False, "etiqueta": "SIMULACIÓN — NO REAL"}
    res = approve(client, h, plan, ana)
    assert res.status_code == 200, res.text
    budget = res.json()
    assert budget["aprobado"] is True and budget["empresa"]["id"] == 1
    assert budget["periodo"] == {"anio": YEAR, "mes_inicio": MONTH, "horizonte": 12}
    assert budget["meses"] == MONTHS
    # Lo congelado es lo que el plan simulaba, mes a mes y en texto decimal.
    assert budget["mensual"]["ventas"] == ["10000.00"] * 12
    assert budget["mensual"]["personal"] == ["2600.00"] * 12
    assert budget["mensual"]["ebitda"] == ["2900.00"] * 12
    assert budget["totales"]["ebitda"] == "34800.00"
    detail = client.get(f"{ROOT}/planes/{plan['id']}", headers=h, params={"usuario": ana}).json()
    assert detail["estado"] == "presupuesto" and detail["revision"] == plan["revision"] + 1
    assert detail["historial"][0]["accion"] == "aprobado"
    # Ni el contenido ni los datos del plan se tocan después.
    again = put(client, h, {**plan, "revision": detail["revision"]}, ana)
    assert again.status_code == 400 and "no se puede cambiar" in again.json()["detail"]
    edit = {k: detail[k] for k in ("nombre", "anio", "mes_inicio", "horizonte", "compartido")}
    edited = client.put(
        f"{ROOT}/planes/{plan['id']}",
        headers=h,
        json={**edit, "revision": detail["revision"], "user_id": ana},
    )
    assert edited.status_code == 400
    # No se aprueba dos veces.
    twice = approve(client, h, plan, ana)
    assert twice.status_code == 409 and "ya está aprobado" in twice.json()["detail"]


def test_el_presupuesto_no_cambia_aunque_se_borre_o_cambie_el_libro(approved: Any) -> None:
    engine, client, h, ana, plan = approved
    url = f"{ROOT}/planes/{plan['id']}/presupuesto"
    first = client.get(url, headers=h, params={"usuario": ana}).json()
    # Lo real se puede mover (nuevo apunte): el presupuesto sigue siendo el congelado.
    with engine.begin() as conn:
        conn.execute(text("UPDATE raw.account_move_line SET balance = balance * 2"))
    assert client.get(url, headers=h, params={"usuario": ana}).json() == first


def test_no_se_aprueba_lo_que_no_tiene_contenido_ni_empresa_ni_dueño(setup: Any) -> None:
    engine, tenant, client, h, ana = setup
    empty = new_plan(client, h, ana)
    no_content = approve(client, h, empty, ana)
    assert (
        no_content.status_code == 400
        and "todavía no tiene contenido" in no_content.json()["detail"]
    )
    scratch = new_plan(client, h, ana, origen="cero", empresa=None, anio=YEAR, mes_inicio=MONTH)
    saved = put(client, h, scratch, ana, plan_json(YEAR, MONTH))
    assert saved.status_code == 200, saved.text
    no_company = approve(client, h, scratch, ana)
    assert no_company.status_code == 400
    assert "empresa de Odoo" in no_company.json()["detail"]
    # Un plan compartido lo ve otra persona, pero no lo aprueba.
    shared = make_plan(client, h, ana, compartido=True)
    bea = make_user(engine, tenant, "cliente_admin", "bea@cliente.es")
    refused = approve(client, h, shared, bea)
    assert refused.status_code == 403
    assert (
        client.get(f"{ROOT}/planes/{shared['id']}", headers=h, params={"usuario": ana}).json()[
            "estado"
        ]
        != "presupuesto"
    )


def test_quien_ve_el_plan_ve_el_presupuesto_y_quien_no_lo_ve_no_lo_encuentra(setup: Any) -> None:
    engine, tenant, client, h, ana = setup
    plan = make_plan(client, h, ana)
    assert approve(client, h, plan, ana).status_code == 200
    bea = make_user(engine, tenant, "cliente_admin", "bea@cliente.es")
    private = {"usuario": bea}
    assert (
        client.get(f"{ROOT}/planes/{plan['id']}/presupuesto", headers=h, params=private).status_code
        == 404
    )
    assert variances(client, h, plan, bea).status_code == 404
    client.put(
        f"{ROOT}/planes/{plan['id']}",
        headers=h,
        json={
            "nombre": "Plan 2027", "anio": YEAR, "mes_inicio": MONTH, "horizonte": 12,
            "compartido": True, "revision": plan["revision"] + 1, "user_id": ana,
        },
    )  # fmt: skip
    # Aprobado no se edita: seguir privado es lo único posible, y para otra persona no existe.
    assert variances(client, h, plan, bea).status_code == 404


def test_un_periodo_solo_puede_tener_un_presupuesto_por_empresa(setup: Any) -> None:
    _, _, client, h, ana = setup
    first = make_plan(client, h, ana)
    assert approve(client, h, first, ana).status_code == 200
    # Otro plan que se solapa (empieza dos meses después): no.
    start = add_months(FIRST, 2)
    overlapping = make_plan(client, h, ana, int(start[:4]), int(start[5:]))
    clash = approve(client, h, overlapping, ana)
    assert clash.status_code == 409 and "se solapa" in clash.json()["detail"]
    # Uno que empieza justo después de que acabe el primero: sí.
    after = add_months(FIRST, 12)
    free = make_plan(client, h, ana, int(after[:4]), int(after[5:]))
    assert approve(client, h, free, ana).status_code == 200


# ------------------------------------------------------------------------------- desviaciones


def test_las_desviaciones_salen_por_mes_y_bloque_contra_el_real_del_libro(approved: Any) -> None:
    _, client, h, ana, plan = approved
    res = variances(client, h, plan, ana)
    assert res.status_code == 200, res.text
    out = res.json()
    assert out["sin_datos"] is False and out["meses_cerrados"] == 12 == out["meses_totales"]
    assert out["ultimo_mes_cerrado"] == MONTHS[-1] and out["etiqueta"] == "SIMULACIÓN — NO REAL"
    assert [b["clave"] for b in out["bloques"]] == [
        "ventas", "coste_ventas", "margen_bruto", "personal", "gastos", "ebitda",
    ]  # fmt: skip
    sales = block(out, "ventas")
    assert sales["sentido"] == "mas_es_mejor" and sales["acumulado"]["desviacion"] == "0.00"
    assert sales["acumulado"]["favorable"] is None
    staff = block(out, "personal")
    assert staff["sentido"] == "menos_es_mejor"
    assert staff["acumulado"] == {
        "presupuesto": "31200.00", "real": "24000.00", "desviacion": "-7200.00",
        "desviacion_pct": "-23.08", "favorable": True,
    }  # fmt: skip
    assert staff["meses"][0] == {
        "mes": FIRST, "presupuesto": "2600.00", "real": "2000.00", "desviacion": "-600.00",
        "desviacion_pct": "-23.08", "favorable": True,
    }  # fmt: skip
    expenses = block(out, "gastos")
    assert expenses["acumulado"]["desviacion"] == "1500.00"
    assert expenses["acumulado"]["favorable"] is False
    assert (
        expenses["meses"][2]["real"] == "900.00" and expenses["meses"][2]["desviacion"] == "400.00"
    )
    result = block(out, "ebitda")
    assert result["acumulado"]["presupuesto"] == "34800.00"
    assert result["acumulado"]["real"] == "40500.00"
    assert (
        result["acumulado"]["desviacion"] == "5700.00" and result["acumulado"]["favorable"] is True
    )
    assert result["meses"][2]["desviacion"] == "200.00"
    assert "amortizaciones" in out["no_se_compara"]


def test_el_real_cuadra_al_centimo_con_el_punto_de_partida_y_con_el_libro(approved: Any) -> None:
    _, client, h, ana, plan = approved
    out = variances(client, h, plan, ana).json()
    real = client.get(
        f"{ROOT}/punto-de-partida", headers=h, params={"empresa": 1, "corte": CUT.isoformat()}
    ).json()["cuadre"]["bloques"]
    assert block(out, "ventas")["acumulado"]["real"] == real["ventas"]["real"] == "120000.00"
    assert block(out, "coste_ventas")["acumulado"]["real"] == real["coste_ventas"]["real"]
    assert block(out, "personal")["acumulado"]["real"] == real["personal"]["real"]
    assert block(out, "gastos")["acumulado"]["real"] == real["gastos_fijos"]["real"]
    # Y el resultado de explotación real es lo que queda de restar los bloques, sin otra cuenta.
    parts = [
        D(block(out, k)["acumulado"]["real"])
        for k in ("ventas", "coste_ventas", "personal", "gastos")
    ]
    assert D(block(out, "ebitda")["acumulado"]["real"]) == parts[0] - parts[1] - parts[2] - parts[3]


def test_las_frases_dicen_en_llano_cuanto_y_a_favor_o_en_contra(approved: Any) -> None:
    _, client, h, ana, plan = approved
    sentences = variances(client, h, plan, ana).json()["frases"]
    assert sentences[0].endswith("han terminado 12 de 12 meses del presupuesto.")
    assert "Ventas: llevas 120.000,00\xa0€, justo lo presupuestado." in sentences
    assert (
        f"Personal: llevas 24.000,00{NB}€ y el presupuesto era 31.200,00{NB}€: "
        f"7.200,00{NB}€ por debajo (23,1{NB}%), a tu favor."
    ) in sentences
    assert any(
        s.startswith("Gastos fijos: llevas 7.500,00") and s.endswith("en tu contra.")
        for s in sentences
    )
    assert any(
        "Resultado de explotación" in s and "5.700,00" in s and "a tu favor" in s for s in sentences
    )
    assert any(s.startswith("El mes que más se desvió fue") for s in sentences)


def test_la_prevision_actualizada_es_real_hasta_el_cierre_y_presupuesto_despues(
    approved: Any,
) -> None:
    _, client, h, ana, plan = approved
    cut = add_months(FIRST, 2)  # tres meses cerrados
    out = variances(client, h, plan, ana, corte=month_end(cut)).json()
    assert out["meses_cerrados"] == 3 and out["ultimo_mes_cerrado"] == cut
    forecast = out["prevision_actualizada"]
    assert [m["origen"] for m in forecast["meses"]] == ["real"] * 3 + ["presupuesto"] * 9
    assert (
        forecast["meses"][2]["ebitda"] == "3100.00" and forecast["meses"][3]["ebitda"] == "2900.00"
    )
    totals = forecast["totales"]
    # Real: 3.400 + 3.400 + 3.100 = 9.900; después 9 x 2.900 = 26.100 -> 36.000 frente a 34.800.
    assert totals["presupuesto"]["ebitda"] == "34800.00"
    assert totals["prevision"]["ebitda"] == "36000.00"
    assert totals["diferencia"]["ebitda"] == "1200.00"
    assert totals["diferencia"]["ventas"] == "0.00"
    assert block(out, "ebitda")["acumulado"]["desviacion"] == "1200.00"


def test_sin_ningun_mes_cerrado_lo_dice_y_no_inventa(approved: Any) -> None:
    _, client, h, ana, plan = approved
    before = add_months(FIRST, -1)  # el mes anterior al primero del presupuesto
    out = variances(client, h, plan, ana, corte=month_end(before)).json()
    assert out["sin_datos"] is True and out["meses_cerrados"] == 0 and out["bloques"] == []
    assert out["prevision_actualizada"] is None and "Todavía no ha terminado" in out["motivo"]


def test_corte_y_estado_se_validan_con_su_mensaje(approved: Any) -> None:
    _, client, h, ana, plan = approved
    mid = variances(client, h, plan, ana, corte=f"{MONTHS[3]}-10")
    assert mid.status_code == 400 and "último día de un mes" in mid.json()["detail"]
    future = variances(client, h, plan, ana, corte="2999-12-31")
    assert future.status_code == 400 and "no puede ser futura" in future.json()["detail"]
    draft = make_plan(client, h, ana, YEAR + 3, 1)
    not_yet = variances(client, h, draft, ana)
    assert not_yet.status_code == 400 and "Solo un plan aprobado" in not_yet.json()["detail"]


def test_un_mes_cerrado_sin_apuntes_se_avisa_y_se_enseña_como_cero(setup: Any) -> None:
    _, _, client, h, ana = setup
    start = add_months(FIRST, -2)  # los dos primeros meses del plan no tienen apuntes en el libro
    plan = make_plan(client, h, ana, int(start[:4]), int(start[5:]))
    assert approve(client, h, plan, ana).status_code == 200
    out = variances(client, h, plan, ana).json()
    assert len(out["avisos"]) == 2 and "no tiene apuntes publicados" in out["avisos"][0]
    sales = block(out, "ventas")["meses"]
    assert sales[0]["real"] == "0.00" and sales[0]["desviacion"] == "-10000.00"
    assert sales[2]["real"] == "10000.00"


def test_otro_cliente_no_ve_un_presupuesto_aprobado_ni_sus_desviaciones(
    approved: Any, auth_headers: dict[str, str]
) -> None:
    engine, client, h, ana, plan = approved
    with engine.begin() as conn:
        other = str(
            conn.execute(
                text("INSERT INTO tenants (slug, name) VALUES ('otro8', 'Otro 8') RETURNING id")
            ).scalar_one()
        )
    stranger = make_user(engine, other, "cliente_admin", "admin@otro8.es")
    intruder = headers(auth_headers, other)
    base = f"{ROOT}/planes/{plan['id']}"
    who = {"usuario": stranger}
    assert client.get(f"{base}/presupuesto", headers=intruder, params=who).status_code == 404
    assert client.get(f"{base}/desviaciones", headers=intruder, params=who).status_code == 404
    assert approve(client, intruder, plan, stranger).status_code == 404
    assert client.get(f"{base}/presupuesto", headers=h, params={"usuario": ana}).json()["aprobado"]


def test_el_formato_en_llano_usa_la_coma_el_punto_y_el_espacio_duro() -> None:
    assert _eur(D("1234.5")) == f"1.234,50{NB}€"
    assert _eur(D("-7200")) == f"-7.200,00{NB}€"
    assert _eur(D("999.999")) == f"1.000,00{NB}€"
    assert _eur(D("0")) == f"0,00{NB}€"
    assert _pct(D("-23.0769")) == f"23,1{NB}%"
    assert _pct(D("5")) == f"5,0{NB}%"
