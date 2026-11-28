"""Simulador (SIM-4a): contenido del plan guardado, copia desde Odoo y avisos de coherencia."""

from decimal import Decimal
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import Engine, text

from engine.bi_plus.escenarios_modelo import add_months
from engine.simulador.coherencia import coherencia
from engine.simulador.modelo import Plan
from tests.test_bi_plus_fiscal import make_user
from tests.test_simulador_punto_partida import CUT, MONTHS, seed_book
from tests.test_simulador_tabla import template

D = Decimal
ROOT = "/simulador"
NEXT = add_months(f"{CUT.year:04d}-{CUT.month:02d}", 1)  # mes siguiente al corte


def headers(auth: dict[str, str], tenant: str) -> dict[str, str]:
    return {**auth, "X-Tenant-Id": tenant}


def plan_json(anio: int = 2027, mes: int = 1, horizonte: int = 12, **extra: Any) -> dict[str, Any]:
    return {
        "anio": anio,
        "mes_inicio": mes,
        "horizonte": horizonte,
        "ventas": [
            {"id": "v_a", "nombre": "Ventas", "metodo": "importe", "importe_mensual": "10000.00",
             "coste_pct": "40"}
        ],
        "puestos": [
            {"id": "p1", "nombre": "Operario", "personas": 1, "sueldo_bruto_anual": "24000.00",
             "pagas": 12, "coste_empresa_pct": "30"}
        ],
        "gastos_fijos": [{"id": "g1", "nombre": "Alquiler", "importe_mensual": "500.00"}],
        "dias_cobro": "30", "dias_pago": "30", "caja_inicial": "5000.00",
        "tipo_impuesto_pct": "25",
        **extra,
    }  # fmt: skip


@pytest.fixture
def setup(
    db: tuple[Engine, str], client: TestClient, auth_headers: dict[str, str]
) -> tuple[Engine, str, TestClient, dict[str, str], str]:
    engine, tenant = db
    seed_book(db)
    ana = make_user(engine, tenant, "cliente_admin", "ana@cliente.es")
    return engine, tenant, client, headers(auth_headers, tenant), ana


def new_plan(client: TestClient, h: dict[str, str], user: str, **extra: Any) -> dict[str, Any]:
    body = {
        "nombre": "Plan 2027", "anio": 2027, "mes_inicio": 1, "horizonte": 12, "origen": "odoo",
        "empresa": 1, "user_id": user, **extra,
    }  # fmt: skip
    res = client.post(f"{ROOT}/planes", headers=h, json=body)
    assert res.status_code == 200, res.text
    return res.json()  # type: ignore[no-any-return]


def put(
    client: TestClient,
    h: dict[str, str],
    plan: dict[str, Any],
    user: str,
    content: dict[str, Any] | None = None,
    **body: Any,
) -> Any:
    payload = {
        "user_id": user,
        "revision": plan["revision"],
        "plan": content or plan_json(),
        **body,
    }
    return client.put(f"{ROOT}/planes/{plan['id']}/contenido", headers=h, json=payload)


def test_un_plan_nuevo_no_tiene_contenido(setup: Any) -> None:
    _, _, client, h, ana = setup
    plan = new_plan(client, h, ana)
    out = client.get(f"{ROOT}/planes/{plan['id']}/contenido", headers=h, params={"usuario": ana})
    assert out.json() == {
        "plan_id": plan["id"], "revision": 0, "es_mio": True, "contenido": None, "origenes": {},
        "pasos": [], "coherencia": None,
    }  # fmt: skip


def test_se_guarda_el_contenido_validado_con_su_origen_y_sus_pasos(setup: Any) -> None:
    _, _, client, h, ana = setup
    plan = new_plan(client, h, ana)
    res = put(client, h, plan, ana, origenes={"ventas.v_a": "usuario", "caja_inicial": "odoo"},
              pasos=[2, 1, 2])  # fmt: skip
    assert res.status_code == 200, res.text
    out = res.json()
    assert out["revision"] == 1  # guardar sube la revisión del plan
    assert out["pasos"] == [1, 2]  # ordenados y sin repetir
    assert out["origenes"] == {"ventas.v_a": "usuario", "caja_inicial": "odoo"}
    assert out["contenido"]["ventas"][0]["importe_mensual"] == "10000.00"  # importes como texto
    assert out["contenido"]["tipo_impuesto_pct"] == "25"
    again = client.get(f"{ROOT}/planes/{plan['id']}/contenido", headers=h, params={"usuario": ana})
    assert again.json()["contenido"] == out["contenido"]
    # Queda en el historial del plan.
    detail = client.get(f"{ROOT}/planes/{plan['id']}", headers=h, params={"usuario": ana}).json()
    assert detail["historial"][0]["accion"] == "contenido"


def test_se_rechaza_lo_que_el_modelo_no_admite_con_su_propio_mensaje(setup: Any) -> None:
    _, _, client, h, ana = setup
    plan = new_plan(client, h, ana)
    bad = plan_json(dias_cobro=30.5)  # un decimal flotante no vale
    res = put(client, h, plan, ana, content=bad)
    assert res.status_code == 400 and "como texto" in res.json()["detail"]
    twice = plan_json()
    twice["gastos_fijos"].append({"id": "g1", "nombre": "Otro", "importe_mensual": "1.00"})
    res = put(client, h, plan, ana, content=twice)
    assert res.status_code == 400 and "g1" in res.json()["detail"]
    res = put(client, h, plan, ana, content=plan_json(anio=2028))
    assert res.status_code == 400 and "no coincide con el del plan" in res.json()["detail"]
    res = put(client, h, plan, ana, origenes={"caja_inicial": "inventado"})
    assert res.status_code == 400 and "origen" in res.json()["detail"]
    res = put(client, h, plan, ana, pasos=[8])
    assert res.status_code == 400 and "siete" in res.json()["detail"]
    # Nada de lo rechazado se guardó.
    got = client.get(f"{ROOT}/planes/{plan['id']}/contenido", headers=h, params={"usuario": ana})
    assert got.json()["contenido"] is None and got.json()["revision"] == 0


def test_editar_con_una_revision_vieja_da_conflicto_y_el_aprobado_no_se_toca(setup: Any) -> None:
    engine, _, client, h, ana = setup
    plan = new_plan(client, h, ana)
    assert put(client, h, plan, ana).status_code == 200
    stale = put(client, h, plan, ana)  # sigue con la revisión 0
    assert stale.status_code == 409 and "Vuelve a abrirlo" in stale.json()["detail"]
    with engine.begin() as conn:
        conn.execute(text("UPDATE sim_plans SET estado = 'presupuesto' WHERE id = :i"),
                     {"i": plan["id"]})  # fmt: skip
    frozen = put(client, h, {**plan, "revision": 1}, ana)
    assert frozen.status_code == 400 and "presupuesto" in frozen.json()["detail"]


def test_un_plan_compartido_se_lee_pero_no_se_cambia_y_uno_privado_no_existe(
    setup: Any, auth_headers: dict[str, str]
) -> None:
    engine, tenant, client, h, ana = setup
    ben = make_user(engine, tenant, "asesoria", "ben@asesoria.es")
    plan = new_plan(client, h, ana)
    assert put(client, h, plan, ana).status_code == 200
    url = f"{ROOT}/planes/{plan['id']}/contenido"
    assert client.get(url, headers=h, params={"usuario": ben}).status_code == 404  # privado
    assert put(client, h, {**plan, "revision": 1}, ben).status_code == 404
    client.put(f"{ROOT}/planes/{plan['id']}", headers=h, json={
        "nombre": "Plan 2027", "anio": 2027, "mes_inicio": 1, "horizonte": 12, "compartido": True,
        "revision": 1, "user_id": ana,
    })  # fmt: skip
    shared = client.get(url, headers=h, params={"usuario": ben}).json()
    assert shared["es_mio"] is False and shared["contenido"]["ventas"][0]["id"] == "v_a"
    denied = put(client, h, {**plan, "revision": 2}, ben)
    assert denied.status_code == 403 and "puedes verlo" in denied.json()["detail"]


def test_desde_odoo_rellena_el_plan_con_lo_real_y_no_pisa_lo_tecleado(setup: Any) -> None:
    _, _, client, h, ana = setup
    plan = new_plan(client, h, ana, anio=int(NEXT[:4]), mes_inicio=int(NEXT[5:]))
    url = f"{ROOT}/planes/{plan['id']}/contenido/desde-odoo"
    res = client.post(url, headers=h, json={"user_id": ana, "revision": 0})
    assert res.status_code == 200, res.text
    out = res.json()
    lines = {line["nombre"]: line for line in out["contenido"]["ventas"]}
    assert lines["Equipos"]["serie"] == ["6000.00"] * 12
    assert D(lines["Equipos"]["coste_pct"]) == D("52")
    assert out["contenido"]["caja_inicial"] == "50500.00"
    assert (
        out["origenes"]["ventas.v_equipos"] == "odoo" and out["origenes"]["caja_inicial"] == "odoo"
    )
    assert out["origenes"]["dias_cobro"] == "sugerido"
    assert out["pasos"] == [] and out["fiable"] is True
    assert any("nóminas por persona" in w for w in out["avisos_de_odoo"])
    assert out["coherencia"]["total"] >= 1  # p. ej. sin impuesto
    # Y el plan que sale se puede simular tal cual.
    Plan.model_validate(out["contenido"])
    # No pisa lo que ya hay salvo que se pida.
    again = client.post(url, headers=h, json={"user_id": ana, "revision": out["revision"]})
    assert again.status_code == 409 and "reemplazarlo" in again.json()["detail"]
    ok = client.post(url, headers=h, json={"user_id": ana, "revision": out["revision"],
                                           "reemplazar": True})  # fmt: skip
    assert ok.status_code == 200


def test_desde_odoo_alinea_las_series_con_el_mes_de_inicio_del_plan(setup: Any) -> None:
    _, _, client, h, ana = setup
    # El suministro extra de los datos cae en el tercer mes real; un plan que empieza seis meses
    # después (mismo mes del calendario que MONTHS[5]) lo ve en la posición 9 de su serie.
    start = add_months(MONTHS[0], 5)
    plan = new_plan(client, h, ana, anio=int(start[:4]) + 1, mes_inicio=int(start[5:]))
    res = client.post(f"{ROOT}/planes/{plan['id']}/contenido/desde-odoo", headers=h,
                      json={"user_id": ana, "revision": 0})  # fmt: skip
    assert res.status_code == 200, res.text
    expenses = {e["nombre"]: e for e in res.json()["contenido"]["gastos_fijos"]}
    series = expenses["Suministros"]["serie"]
    assert series[9] == "400.00" and series.count("400.00") == 1
    assert D(res.json()["contenido"]["ventas"][0]["serie"][0]) > 0


def test_desde_odoo_exige_un_plan_de_odoo_y_datos(setup: Any, db: tuple[Engine, str]) -> None:
    _, _, client, h, ana = setup
    scratch = new_plan(client, h, ana, origen="cero", empresa=None)
    res = client.post(f"{ROOT}/planes/{scratch['id']}/contenido/desde-odoo", headers=h,
                      json={"user_id": ana, "revision": 0})  # fmt: skip
    assert res.status_code == 400 and "desde cero" in res.json()["detail"]


# ------------------------------------------------------------------------------ coherencia


def codes(result: dict[str, Any]) -> list[str]:
    return [a["codigo"] for a in result["avisos"]]


def test_un_plan_vacio_dice_lo_que_falta_sin_bloquear() -> None:
    result = coherencia(Plan.model_validate({"anio": 2027, "mes_inicio": 1, "horizonte": 12}))
    assert codes(result) == ["sin_ventas"]
    assert result["avisos"][0]["paso"] == 2 and result["avisos"][0]["tipo"] == "falta"


def test_los_avisos_nombran_el_elemento_y_dicen_como_arreglarlo() -> None:
    raw = plan_json()
    raw["ventas"][0].pop("coste_pct")
    raw["ventas"].append({"id": "v_b", "nombre": "Reventa", "metodo": "importe",
                          "importe_mensual": "1000.00", "coste_pct": "120"})  # fmt: skip
    raw["puestos"][0]["sueldo_bruto_anual"] = "9000.00"
    raw["dias_cobro"] = "150"
    raw["caja_inicial"] = "0"
    raw["tipo_impuesto_pct"] = "0"
    result = coherencia(Plan.model_validate(raw))
    texts = {a["codigo"]: a["texto"] for a in result["avisos"]}
    assert texts["sin_coste"].startswith("«Ventas» no tiene coste de ventas")
    assert "En «Reventa» el coste es el 120 % de la venta" in texts["margen_negativo"]
    assert texts["sueldo_bajo"] == (
        "Has puesto un sueldo de 9.000 € al año para «Operario»: ¿seguro? "
        "Es el bruto anual de cada persona."
    )
    assert "150 días de cobro" in texts["cobro_largo"]
    assert "0 € en caja" in texts["caja_cero"] and "antes de impuestos" in texts["sin_impuesto"]
    # Ordenados por paso del asistente.
    assert [a["paso"] for a in result["avisos"]] == sorted(a["paso"] for a in result["avisos"])
    assert (
        result["total"] == len(result["avisos"])
        and sum(result["por_paso"].values()) == result["total"]
    )


def test_lo_que_falta_en_los_gastos_se_detecta_por_el_nombre_y_se_dice_como_no_veo() -> None:
    raw = plan_json()
    raw["gastos_fijos"] = [
        {"id": "g1", "nombre": "Seguro de la nave", "importe_mensual": "100.00"},
        {"id": "g2", "nombre": "Luz y agua", "importe_mensual": "200.00"},
    ]
    texts = {a["codigo"]: a["texto"] for a in coherencia(Plan.model_validate(raw))["avisos"]}
    assert texts["faltan_gastos"].startswith("No veo gastos de alquiler ni de asesoría o gestoría.")
    raw["gastos_fijos"].extend([
        {"id": "g3", "nombre": "Alquiler del local", "importe_mensual": "900.00"},
        {"id": "g4", "nombre": "Gestoría", "importe_mensual": "150.00"},
    ])  # fmt: skip
    assert "faltan_gastos" not in codes(coherencia(Plan.model_validate(raw)))


def test_se_compara_con_la_referencia_real_solo_si_los_gastos_bajan_mucho() -> None:
    reference = Plan.model_validate(plan_json(gastos_fijos=[
        {"id": "g1", "nombre": "Alquiler", "importe_mensual": "1000.00"}
    ]))  # fmt: skip
    # 6.000 € al año frente a 12.000: un 50 % menos.
    mine = Plan.model_validate(plan_json(gastos_fijos=[
        {"id": "g1", "nombre": "Alquiler", "importe_mensual": "500.00"}
    ]))  # fmt: skip
    text_ = {a["codigo"]: a["texto"] for a in coherencia(mine, reference)["avisos"]}[
        "gastos_menores"
    ]
    assert text_ == (
        "Tus gastos fijos son un 50 % menores que los de los últimos 12 meses "
        "(6.000 € frente a 12.000 €): ¿falta alguno?"
    )
    close = Plan.model_validate(plan_json(gastos_fijos=[
        {"id": "g1", "nombre": "Alquiler", "importe_mensual": "900.00"}
    ]))  # fmt: skip
    assert "gastos_menores" not in codes(coherencia(close, reference))
    assert "gastos_menores" not in codes(coherencia(mine))  # sin referencia no se compara


def test_la_ruta_de_coherencia_no_guarda_nada_y_rechaza_un_decimal_flotante(
    setup: Any,
) -> None:
    _, _, client, h, _ = setup
    ok = client.post(f"{ROOT}/coherencia", headers=h, json={"plan": plan_json()})
    assert ok.status_code == 200 and ok.json()["total"] == len(ok.json()["avisos"])
    bad = client.post(f"{ROOT}/coherencia", headers=h, json={"plan": plan_json(caja_inicial=5.5)})
    assert bad.status_code == 422


# ------------------------------------------------------------- resumen, referencia y laboratorio


def test_el_contenido_trae_los_totales_por_elemento_calculados_por_el_motor(setup: Any) -> None:
    _, _, client, h, ana = setup
    plan = new_plan(client, h, ana)
    out = put(client, h, plan, ana).json()
    # 10.000 al mes x 12; alquiler 500 x 12; 24.000 x 1,30 de coste de empresa.
    assert out["resumen"] == {
        "meses": 12, "ventas": {"v_a": "120000.00"}, "ventas_total": "120000.00",
        "gastos_fijos": {"g1": "6000.00"}, "puestos": {"p1": "31200.00"},
    }  # fmt: skip


def test_la_referencia_da_lo_real_con_el_periodo_del_plan_y_no_guarda_nada(setup: Any) -> None:
    _, _, client, h, ana = setup
    plan = new_plan(client, h, ana, anio=int(NEXT[:4]), mes_inicio=int(NEXT[5:]))
    res = client.get(f"{ROOT}/planes/{plan['id']}/referencia", headers=h, params={"usuario": ana})
    assert res.status_code == 200, res.text
    out = res.json()
    assert out["plan"]["anio"] == int(NEXT[:4]) and out["plan"]["caja_inicial"] == "50500.00"
    assert out["resumen"]["ventas_total"] == "120000.00" and out["fiable"] is True
    assert out["proveedores_principales"] == []
    stored = client.get(f"{ROOT}/planes/{plan['id']}/contenido", headers=h, params={"usuario": ana})
    assert stored.json()["contenido"] is None  # solo se consulta
    scratch = new_plan(client, h, ana, origen="cero", empresa=None)
    res = client.get(
        f"{ROOT}/planes/{scratch['id']}/referencia", headers=h, params={"usuario": ana}
    )
    assert res.status_code == 400 and "desde cero" in res.json()["detail"]


def lab_saved(client: TestClient, h: dict[str, str], plan_id: int, user: str, **body: Any) -> Any:
    return client.post(
        f"{ROOT}/laboratorio", headers=h, json={"plan_id": plan_id, "user_id": user, **body}
    )


def test_el_laboratorio_usa_el_plan_guardado_y_no_el_real(setup: Any) -> None:
    _, _, client, h, ana = setup
    plan = new_plan(client, h, ana)
    missing = lab_saved(client, h, plan["id"], ana)
    assert missing.status_code == 400 and "todavía no tiene contenido" in missing.json()["detail"]
    assert put(client, h, plan, ana).status_code == 200
    out = lab_saved(client, h, plan["id"], ana, palancas={"precio_pct": "10"}).json()
    # 120.000 - 48.000 de coste - 31.200 de personal - 6.000 de gastos = 34.800 antes de impuesto;
    # con el 25 % mensual sobre el beneficio queda 26.100,00. No es el real de Odoo (40.500).
    assert out["base"]["indicadores"]["resultado_total"] == "26100.00"
    assert out["plan"]["ventas"][0]["id"] == "v_a"
    assert out["cuadre"]["comprobado"] is False and "has rellenado tú" in out["cuadre"]["motivo"]
    assert out["descomposicion"]["efectos"][0]["palanca"] == "precio"
    assert out["diferencias"]["ventas"] == "12000.00"  # +10 % sobre 120.000


def test_el_laboratorio_funciona_con_un_plan_desde_cero_y_respeta_la_visibilidad(
    setup: Any, auth_headers: dict[str, str]
) -> None:
    engine, tenant, client, h, ana = setup
    scratch = new_plan(client, h, ana, origen="cero", empresa=None)
    assert put(client, h, scratch, ana).status_code == 200
    out = lab_saved(client, h, scratch["id"], ana)
    assert out.status_code == 200, out.text
    assert out.json()["base"]["indicadores"]["resultado_total"] == "26100.00"
    ben = make_user(engine, tenant, "asesoria", "ben@asesoria.es")
    assert lab_saved(client, h, scratch["id"], ben).status_code == 404  # privado
    assert client.post(f"{ROOT}/laboratorio", headers=h, json={}).status_code == 422
    with engine.begin() as conn:
        other = str(
            conn.execute(
                text("INSERT INTO tenants (slug, name) VALUES ('otro4', 'Otro 4') RETURNING id")
            ).scalar_one()
        )
    alien = make_user(engine, other, "cliente_admin", "x@otro4.es")
    res = lab_saved(client, headers(auth_headers, other), scratch["id"], alien)
    assert res.status_code == 404


# ------------------------------------------------------------------- importar = teclear (SIM-5a)


def test_lo_importado_se_guarda_igual_que_lo_tecleado(setup: Any) -> None:
    _, _, client, h, ana = setup
    plan = new_plan(client, h, ana)
    saved = put(client, h, plan, ana)
    assert saved.status_code == 200, saved.text
    content = saved.json()["contenido"]
    grid = template(Plan.model_validate(content))
    grid[1][4] = "12.000,50"  # «Ventas», marzo
    done = client.post(
        f"{ROOT}/tabla/importar", headers=h, json={"plan": content, "filas": grid}
    ).json()
    assert done["errores"] == [] and done["aplicable"] is True
    imported = put(
        client, h, {**plan, "revision": saved.json()["revision"]}, ana, content=done["plan"]
    )
    assert imported.status_code == 200, imported.text
    # El mismo plan, tecleado a mano como una serie, queda guardado exactamente igual.
    typed = plan_json()
    typed["ventas"][0] = {
        "id": "v_a", "nombre": "Ventas", "metodo": "serie", "coste_pct": "40",
        "crecimiento_mensual_pct": "0",
        "serie": [*["10000.00"] * 2, "12000.50", *["10000.00"] * 9],
    }  # fmt: skip
    again = put(client, h, {**plan, "revision": imported.json()["revision"]}, ana, content=typed)
    assert again.status_code == 200, again.text
    assert again.json()["contenido"] == imported.json()["contenido"]
