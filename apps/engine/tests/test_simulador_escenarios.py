"""Simulador (SIM-6b-a): escenarios guardados y comparación de hasta tres."""

from decimal import Decimal
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import Engine

from engine.simulador.modelo import Palancas
from tests.test_bi_plus_fiscal import make_user
from tests.test_simulador_contenido import headers, new_plan, plan_json, put

D = Decimal
ROOT = "/simulador"
# Con las cifras de `plan_json` (ventas 10.000 al mes, coste 40 %, personal 2.600, gastos 500 e
# impuesto del 25 % sobre el beneficio de cada mes), a mano:
#   plan base           2.900 al mes -> impuesto 725 -> 2.175 x 12 = 26.100,00
#   precio +10 %        3.900 -> 975 -> 2.925 x 12 = 35.100,00
#   volumen -10 %       2.300 -> 575 -> 1.725 x 12 = 20.700,00
#   volumen +10 %       3.500 -> 875 -> 2.625 x 12 = 31.500,00
PRICE = {"precio_pct": "10"}
VOLUME_DOWN = {"volumen_pct": "-10"}


@pytest.fixture
def setup(
    db: tuple[Engine, str], client: TestClient, auth_headers: dict[str, str]
) -> tuple[Engine, str, TestClient, dict[str, str], str, dict[str, Any]]:
    engine, tenant = db
    ana = make_user(engine, tenant, "cliente_admin", "ana@cliente.es")
    h = headers(auth_headers, tenant)
    plan = new_plan(client, h, ana, origen="cero", empresa=None)
    saved = put(client, h, plan, ana)
    assert saved.status_code == 200, saved.text
    return engine, tenant, client, h, ana, {**plan, "revision": saved.json()["revision"]}


def save(
    client: TestClient,
    h: dict[str, str],
    plan: dict[str, Any],
    user: str,
    name: str,
    levers: Any = None,
) -> Any:
    body = {"user_id": user, "nombre": name, "palancas": levers or {}}
    return client.post(f"{ROOT}/planes/{plan['id']}/escenarios", headers=h, json=body)


def listing(client: TestClient, h: dict[str, str], plan: dict[str, Any], user: str) -> Any:
    return client.get(f"{ROOT}/planes/{plan['id']}/escenarios", headers=h, params={"usuario": user})


def test_se_guarda_un_escenario_con_su_resultado_y_aparece_en_la_lista(setup: Any) -> None:
    _, _, client, h, ana, plan = setup
    res = save(client, h, plan, ana, "  Subida   de precios ", PRICE)
    assert res.status_code == 200, res.text
    saved = res.json()
    assert saved["nombre"] == "Subida de precios" and saved["vigente"] is True
    assert saved["resultado_guardado"]["resultado_total"] == "35100.00"
    assert saved["palancas"]["precio_pct"] == "10" and saved["etiqueta"] == "SIMULACIÓN — NO REAL"
    out = listing(client, h, plan, ana).json()
    assert out["con_contenido"] is True and out["es_mio"] is True and out["maximo"] == 20
    assert [e["nombre"] for e in out["escenarios"]] == ["Subida de precios"]
    one = client.get(f"{ROOT}/escenarios/{saved['id']}", headers=h, params={"usuario": ana})
    assert one.status_code == 200 and one.json()["id"] == saved["id"]
    # Guardar un escenario no cambia el plan: su revisión sigue igual.
    detail = client.get(f"{ROOT}/planes/{plan['id']}", headers=h, params={"usuario": ana}).json()
    assert detail["revision"] == plan["revision"]
    assert detail["historial"][0]["accion"] == "escenario_creado"


def test_se_rechaza_lo_que_no_vale_y_no_se_guarda_nada(setup: Any) -> None:
    _, _, client, h, ana, plan = setup
    assert save(client, h, plan, ana, "   ").json()["detail"] == "Ponle un nombre al escenario."
    long_name = save(client, h, plan, ana, "x" * 81).json()["detail"]
    assert long_name == "El nombre es demasiado largo (máximo 80 letras)."
    out_of_range = save(client, h, plan, ana, "Fuera", {"volumen_pct": "900"})
    assert (
        out_of_range.status_code == 400
        and "Hay una palanca mal puesta (volumen_pct)" in out_of_range.json()["detail"]
    )
    floaty = save(client, h, plan, ana, "Decimal", {"precio_pct": 5.5})
    assert floaty.status_code == 400 and "como texto" in floaty.json()["detail"]
    unknown = save(client, h, plan, ana, "Raro", {"inventada": "1"})
    assert unknown.status_code == 400 and "inventada" in unknown.json()["detail"]
    no_line = save(
        client,
        h,
        plan,
        ana,
        "Suceso",
        {
            "sucesos": [
                {
                    "tipo": "perdida_ventas",
                    "nombre": "Cliente",
                    "linea": "no_existe",
                    "pct": "50",
                    "desde_mes": 4,
                }
            ]
        },
    )
    assert no_line.status_code == 400 and "no existe" in no_line.json()["detail"]
    assert listing(client, h, plan, ana).json()["escenarios"] == []


def test_un_nombre_no_se_repite_en_un_plan_aunque_cambien_las_mayusculas(setup: Any) -> None:
    _, _, client, h, ana, plan = setup
    assert save(client, h, plan, ana, "Plan B", PRICE).status_code == 200
    dup = save(client, h, plan, ana, "plan b", VOLUME_DOWN)
    assert (
        dup.status_code == 409
        and dup.json()["detail"] == "Ya hay un escenario con ese nombre en este plan."
    )
    assert len(listing(client, h, plan, ana).json()["escenarios"]) == 1


def test_sin_contenido_no_hay_escenarios_que_guardar(
    db: tuple[Engine, str], client: TestClient, auth_headers: dict[str, str]
) -> None:
    engine, tenant = db
    ana = make_user(engine, tenant, "cliente_admin", "ana@cliente.es")
    h = headers(auth_headers, tenant)
    plan = new_plan(client, h, ana, origen="cero", empresa=None)
    res = save(client, h, plan, ana, "Nada", PRICE)
    assert res.status_code == 400 and "todavía no tiene contenido" in res.json()["detail"]
    assert listing(client, h, plan, ana).json() == {
        "maximo": 20, "es_mio": True, "etiqueta": "SIMULACIÓN — NO REAL",
        "escenarios": [], "con_contenido": False,
    }  # fmt: skip


def test_hay_un_maximo_por_plan_que_sale_de_los_ajustes(setup: Any) -> None:
    _, _, client, h, ana, plan = setup
    settings = client.put(
        f"{ROOT}/ajustes", headers=h, json={"horizonte": 12, "max_escenarios": 2, "user_id": ana}
    )
    assert settings.status_code == 200, settings.text
    assert save(client, h, plan, ana, "Uno").status_code == 200
    assert save(client, h, plan, ana, "Dos", PRICE).status_code == 200
    third = save(client, h, plan, ana, "Tres", VOLUME_DOWN)
    assert third.status_code == 409 and "hasta 2 escenarios" in third.json()["detail"]
    assert listing(client, h, plan, ana).json()["maximo"] == 2


def test_los_tres_botones_rapidos_dan_prudente_base_y_optimista(setup: Any) -> None:
    _, _, client, h, ana, plan = setup
    res = client.post(
        f"{ROOT}/planes/{plan['id']}/escenarios/rapidos",
        headers=h,
        json={"user_id": ana, "margen_pct": "10"},
    )
    assert res.status_code == 200, res.text
    found = {e["nombre"]: e for e in res.json()["escenarios"]}
    assert list(found) == ["Prudente", "Base", "Optimista"]
    assert found["Prudente"]["resultado_guardado"]["resultado_total"] == "20700.00"
    assert found["Base"]["resultado_guardado"]["resultado_total"] == "26100.00"
    assert found["Optimista"]["resultado_guardado"]["resultado_total"] == "31500.00"
    assert found["Prudente"]["palancas"]["volumen_pct"] == "-10"
    assert found["Base"]["palancas"] == Palancas().model_dump(mode="json")
    again = client.post(
        f"{ROOT}/planes/{plan['id']}/escenarios/rapidos",
        headers=h,
        json={"user_id": ana, "margen_pct": "5"},
    )
    assert again.status_code == 409 and "«Prudente», «Base», «Optimista»" in again.json()["detail"]
    for margin in ("0", "51", "0.5"):
        bad = client.post(
            f"{ROOT}/planes/{plan['id']}/escenarios/rapidos",
            headers=h,
            json={"user_id": ana, "margen_pct": margin},
        )
        assert bad.status_code == 400 and "entre el 1 % y el 50 %" in bad.json()["detail"], margin


def test_los_rapidos_no_caben_si_el_maximo_no_deja_tres_huecos(setup: Any) -> None:
    _, _, client, h, ana, plan = setup
    client.put(
        f"{ROOT}/ajustes", headers=h, json={"horizonte": 12, "max_escenarios": 2, "user_id": ana}
    )
    res = client.post(
        f"{ROOT}/planes/{plan['id']}/escenarios/rapidos",
        headers=h,
        json={"user_id": ana, "margen_pct": "10"},
    )
    assert res.status_code == 409 and "hasta 2 escenarios" in res.json()["detail"]
    assert listing(client, h, plan, ana).json()["escenarios"] == []  # no se crea ninguno a medias


def compare(client: TestClient, h: dict[str, str], user: str, *ids: int) -> Any:
    return client.get(f"{ROOT}/comparar", headers=h, params={"usuario": user, "ref": list(ids)})


def test_comparar_da_las_diferencias_frente_al_primero_calculadas_por_el_motor(setup: Any) -> None:
    _, _, client, h, ana, plan = setup
    price = save(client, h, plan, ana, "Subida de precios", PRICE).json()
    volume = save(client, h, plan, ana, "Menos volumen", VOLUME_DOWN).json()
    res = compare(client, h, ana, price["id"], volume["id"])
    assert res.status_code == 200, res.text
    first, second = res.json()["columnas"]
    assert first["nombre"] == "Subida de precios" and first["diferencias"] is None
    assert first["indicadores"]["resultado_total"] == "35100.00"
    assert second["indicadores"]["resultado_total"] == "20700.00"
    # 20.700 - 35.100 = -14.400 (-41,03 %); ventas 108.000 - 132.000 = -24.000.
    assert second["diferencias"]["resultado"] == "-14400.00"
    assert second["diferencias"]["resultado_pct"] == "-41.03"
    assert second["diferencias"]["ventas"] == "-24000.00"
    assert {"caja_minima", "caja_final"} <= set(second["diferencias"])
    assert first["vigente"] is True and second["vigente"] is True


def test_si_el_plan_cambia_el_escenario_deja_de_estar_vigente_y_comparar_recalcula(
    setup: Any,
) -> None:
    _, _, client, h, ana, plan = setup
    price = save(client, h, plan, ana, "Subida de precios", PRICE).json()
    volume = save(client, h, plan, ana, "Menos volumen", VOLUME_DOWN).json()
    changed = put(client, h, plan, ana, content=plan_json(tipo_impuesto_pct="0"))  # sin impuesto
    assert changed.status_code == 200, changed.text
    scenarios = listing(client, h, plan, ana).json()["escenarios"]
    assert [e["vigente"] for e in scenarios] == [False, False]
    # Lo guardado es lo de entonces; comparar usa el plan de hoy: 3.900 x 12 y 2.300 x 12.
    assert scenarios[0]["resultado_guardado"]["resultado_total"] == "35100.00"
    now = compare(client, h, ana, price["id"], volume["id"]).json()["columnas"]
    assert now[0]["indicadores"]["resultado_total"] == "46800.00"
    assert now[1]["indicadores"]["resultado_total"] == "27600.00"
    assert now[1]["diferencias"]["resultado"] == "-19200.00"
    assert [c["vigente"] for c in now] == [False, False]


def test_comparar_pide_de_dos_a_tres_del_mismo_plan(setup: Any) -> None:
    _, _, client, h, ana, plan = setup
    a = save(client, h, plan, ana, "A", PRICE).json()["id"]
    b = save(client, h, plan, ana, "B", VOLUME_DOWN).json()["id"]
    c = save(client, h, plan, ana, "C", {"volumen_pct": "10"}).json()["id"]
    d = save(client, h, plan, ana, "D", {"gastos_fijos_pct": "10"}).json()["id"]
    assert compare(client, h, ana, a, b, c).status_code == 200
    assert compare(client, h, ana, a).status_code == 422  # con uno solo no hay con qué comparar
    assert compare(client, h, ana, a, b, c, d).status_code == 422
    assert compare(client, h, ana, a, a).status_code == 400
    other = new_plan(client, h, ana, origen="cero", empresa=None, nombre="Otro plan")
    assert put(client, h, other, ana).status_code == 200
    foreign = save(client, h, other, ana, "De otro plan", PRICE).json()["id"]
    mixed = compare(client, h, ana, a, foreign)
    assert (
        mixed.status_code == 400
        and mixed.json()["detail"] == "Solo se pueden comparar escenarios del mismo plan."
    )
    assert compare(client, h, ana, a, 999999).status_code == 404


def test_un_plan_compartido_se_lee_pero_no_se_toca_y_uno_privado_no_existe(setup: Any) -> None:
    engine, tenant, client, h, ana, plan = setup
    ben = make_user(engine, tenant, "asesoria", "ben@asesoria.es")
    mine = save(client, h, plan, ana, "Mio", PRICE).json()
    other = save(client, h, plan, ana, "Otro", VOLUME_DOWN).json()
    assert listing(client, h, plan, ben).status_code == 404  # privado
    assert (
        client.get(
            f"{ROOT}/escenarios/{mine['id']}", headers=h, params={"usuario": ben}
        ).status_code
        == 404
    )
    assert compare(client, h, ben, mine["id"], other["id"]).status_code == 404
    client.put(f"{ROOT}/planes/{plan['id']}", headers=h, json={
        "nombre": "Plan 2027", "anio": 2027, "mes_inicio": 1, "horizonte": 12, "compartido": True,
        "revision": plan["revision"], "user_id": ana,
    })  # fmt: skip
    seen = listing(client, h, plan, ben).json()
    assert seen["es_mio"] is False and [e["nombre"] for e in seen["escenarios"]] == ["Mio", "Otro"]
    assert compare(client, h, ben, mine["id"], other["id"]).status_code == 200
    denied = save(client, h, plan, ben, "Intruso", PRICE)
    assert denied.status_code == 403 and "puedes verlo" in denied.json()["detail"]
    quick = client.post(
        f"{ROOT}/planes/{plan['id']}/escenarios/rapidos",
        headers=h,
        json={"user_id": ben, "margen_pct": "10"},
    )
    assert quick.status_code == 403
    delete = client.post(f"{ROOT}/escenarios/{mine['id']}/borrar", headers=h, json={"user_id": ben})
    assert delete.status_code == 403 and "puedes verlo" in delete.json()["detail"]
    assert len(listing(client, h, plan, ana).json()["escenarios"]) == 2


def test_borrar_un_escenario_lo_quita_y_queda_en_el_historial(setup: Any) -> None:
    _, _, client, h, ana, plan = setup
    created = save(client, h, plan, ana, "Provisional", PRICE).json()
    res = client.post(f"{ROOT}/escenarios/{created['id']}/borrar", headers=h, json={"user_id": ana})
    assert res.status_code == 200 and res.json() == {"id": created["id"], "borrado": True}
    assert listing(client, h, plan, ana).json()["escenarios"] == []
    assert (
        client.get(
            f"{ROOT}/escenarios/{created['id']}", headers=h, params={"usuario": ana}
        ).status_code
        == 404
    )
    assert (
        client.post(
            f"{ROOT}/escenarios/{created['id']}/borrar", headers=h, json={"user_id": ana}
        ).status_code
        == 404
    )
    history = client.get(f"{ROOT}/planes/{plan['id']}", headers=h, params={"usuario": ana}).json()[
        "historial"
    ]
    assert [e["accion"] for e in history][:2] == ["escenario_borrado", "escenario_creado"]
    # Y el nombre vuelve a estar libre.
    assert save(client, h, plan, ana, "Provisional", PRICE).status_code == 200


def test_al_borrar_el_plan_se_borran_sus_escenarios(setup: Any) -> None:
    _, _, client, h, ana, plan = setup
    created = save(client, h, plan, ana, "Se va con el plan", PRICE).json()
    res = client.post(f"{ROOT}/planes/{plan['id']}/borrar", headers=h, json={"user_id": ana})
    assert res.status_code == 200, res.text
    assert (
        client.get(
            f"{ROOT}/escenarios/{created['id']}", headers=h, params={"usuario": ana}
        ).status_code
        == 404
    )
