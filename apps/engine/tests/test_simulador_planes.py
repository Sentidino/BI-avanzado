"""Simulador de gestión (SIM-1): ajustes, planes, visibilidad entre usuarios y aislamiento."""

from datetime import date
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import Engine, text

from engine.simulador.planes import default_start
from tests.test_autorizacion_endpoints import ROUTES
from tests.test_bi_plus_fiscal import company, make_user

ROOT = "/simulador"


def headers(auth: dict[str, str], tenant: str) -> dict[str, str]:
    return {**auth, "X-Tenant-Id": tenant}


def body(user: str, **extra: Any) -> dict[str, Any]:
    return {
        "nombre": "Plan 2027",
        "anio": 2027,
        "mes_inicio": 1,
        "horizonte": 12,
        "origen": "odoo",
        "empresa": 1,
        "user_id": user,
        **extra,
    }


@pytest.fixture
def setup(
    db: tuple[Engine, str], client: TestClient, auth_headers: dict[str, str]
) -> tuple[Engine, str, TestClient, dict[str, str], str, str]:
    engine, tenant = db
    company(engine, tenant)
    ana = make_user(engine, tenant, "cliente_admin", "ana@cliente.es")
    luis = make_user(engine, tenant, "asesoria", "luis@cliente.es")
    return engine, tenant, client, headers(auth_headers, tenant), ana, luis


# ---------------------------------------------------------------------------------------- ajustes


def test_los_ajustes_tienen_valores_por_defecto_y_se_guardan(setup: Any) -> None:
    _, _, client, h, ana, _ = setup
    first = client.get(f"{ROOT}/ajustes", headers=h).json()
    assert first["horizonte"] == 12 and first["mes_inicio"] is None and first["sector"] is None
    assert first["compartir_por_defecto"] is False and first["max_escenarios"] == 20
    assert first["nuevo_plan"] == {"anio": date.today().year + 1, "mes_inicio": 1}
    saved = client.put(
        f"{ROOT}/ajustes",
        headers=h,
        json={
            "horizonte": 24,
            "mes_inicio": 7,
            "sector": "distribucion",
            "compartir_por_defecto": True,
            "ayuda_claude": False,
            "max_escenarios": 10,
            "user_id": ana,
        },
    )
    assert saved.status_code == 200, saved.text
    again = client.get(f"{ROOT}/ajustes", headers=h).json()
    assert again["horizonte"] == 24 and again["sector"] == "distribucion"
    assert again["ayuda_claude"] is False and again["actualizado"] is not None


@pytest.mark.parametrize(
    "bad",
    [
        {"horizonte": 0},
        {"horizonte": 37},
        {"mes_inicio": 13},
        {"sector": "minería"},
        {"max_escenarios": 0},
    ],
)
def test_los_ajustes_fuera_de_rango_se_rechazan(setup: Any, bad: dict[str, Any]) -> None:
    _, _, client, h, _, _ = setup
    payload = {"horizonte": 12, "max_escenarios": 20, **bad}
    assert client.put(f"{ROOT}/ajustes", headers=h, json=payload).status_code == 422


def test_el_mes_de_inicio_por_defecto_es_el_proximo_que_llega() -> None:
    base = {"mes_inicio": None}
    assert default_start(base, date(2026, 11, 28)) == {"anio": 2027, "mes_inicio": 1}
    assert default_start({"mes_inicio": 12}, date(2026, 11, 28)) == {"anio": 2026, "mes_inicio": 12}
    assert default_start({"mes_inicio": 3}, date(2026, 11, 28)) == {"anio": 2027, "mes_inicio": 3}


# ----------------------------------------------------------------------------------------- planes


def test_crear_ver_editar_y_borrar_un_plan(setup: Any) -> None:
    _, _, client, h, ana, _ = setup
    created = client.post(f"{ROOT}/planes", headers=h, json=body(ana, nombre="  Plan   2027  "))
    assert created.status_code == 200, created.text
    plan = created.json()
    assert plan["nombre"] == "Plan 2027" and plan["estado"] == "borrador" and plan["revision"] == 0
    assert plan["empresa"] == {"id": 1, "nombre": "Empresa Demo"} and plan["es_mio"] is True
    assert [e["accion"] for e in plan["historial"]] == ["creado"]

    url = f"{ROOT}/planes/{plan['id']}"
    edit = {k: plan[k] for k in ("anio", "mes_inicio", "horizonte", "compartido")}
    updated = client.put(
        url, headers=h, json={**edit, "nombre": "Plan revisado", "revision": 0, "user_id": ana}
    )
    assert updated.status_code == 200, updated.text
    assert updated.json()["revision"] == 1 and updated.json()["nombre"] == "Plan revisado"
    # Con una revisión antigua no se pisa el cambio de otro.
    stale = client.put(
        url, headers=h, json={**edit, "nombre": "Pisado", "revision": 0, "user_id": ana}
    )
    assert stale.status_code == 409

    listed = client.get(f"{ROOT}/planes", headers=h, params={"usuario": ana}).json()["planes"]
    assert [p["nombre"] for p in listed] == ["Plan revisado"]
    assert client.post(f"{url}/borrar", headers=h, json={"user_id": ana}).json() == {
        "borrado": True
    }
    assert client.get(url, headers=h, params={"usuario": ana}).status_code == 404


def test_un_plan_desde_cero_no_necesita_empresa_y_uno_de_odoo_si(setup: Any) -> None:
    _, _, client, h, ana, _ = setup
    zero = client.post(f"{ROOT}/planes", headers=h, json=body(ana, origen="cero", empresa=None))
    assert zero.status_code == 200 and zero.json()["empresa"] is None
    no_company = client.post(f"{ROOT}/planes", headers=h, json=body(ana, empresa=None))
    assert no_company.status_code == 400 and "empresa" in no_company.json()["detail"]
    unknown = client.post(f"{ROOT}/planes", headers=h, json=body(ana, empresa=99))
    assert unknown.status_code == 404


@pytest.mark.parametrize(
    "bad",
    [
        {"nombre": "ab"},
        {"nombre": "   a   "},
        {"horizonte": 0},
        {"horizonte": 37},
        {"mes_inicio": 0},
        {"anio": 1999},
        {"origen": "inventada"},
    ],
)
def test_un_plan_con_datos_imposibles_se_rechaza(setup: Any, bad: dict[str, Any]) -> None:
    _, _, client, h, ana, _ = setup
    assert client.post(f"{ROOT}/planes", headers=h, json=body(ana, **bad)).status_code == 422


def test_un_plan_privado_no_existe_para_otro_usuario_y_uno_compartido_solo_se_lee(
    setup: Any,
) -> None:
    _, _, client, h, ana, luis = setup
    private = client.post(f"{ROOT}/planes", headers=h, json=body(ana)).json()
    shared = client.post(
        f"{ROOT}/planes", headers=h, json=body(ana, nombre="Compartido", compartido=True)
    ).json()

    seen = client.get(f"{ROOT}/planes", headers=h, params={"usuario": luis}).json()["planes"]
    assert [p["nombre"] for p in seen] == ["Compartido"] and seen[0]["es_mio"] is False
    assert seen[0]["propietario"] == "cliente_admin"

    private_url = f"{ROOT}/planes/{private['id']}"
    assert client.get(private_url, headers=h, params={"usuario": luis}).status_code == 404
    assert (
        client.post(f"{private_url}/borrar", headers=h, json={"user_id": luis}).status_code == 404
    )

    shared_url = f"{ROOT}/planes/{shared['id']}"
    assert client.get(shared_url, headers=h, params={"usuario": luis}).status_code == 200
    edit = {k: shared[k] for k in ("nombre", "anio", "mes_inicio", "horizonte", "compartido")}
    forbidden = client.put(shared_url, headers=h, json={**edit, "revision": 0, "user_id": luis})
    assert forbidden.status_code == 403 and "otra persona" in forbidden.json()["detail"]
    assert client.post(f"{shared_url}/borrar", headers=h, json={"user_id": luis}).status_code == 403
    # Lo de Ana sigue igual.
    assert client.get(shared_url, headers=h, params={"usuario": ana}).json()["revision"] == 0


def test_un_usuario_que_no_es_del_cliente_no_tiene_planes(
    setup: Any, auth_headers: dict[str, str]
) -> None:
    engine, _, client, h, ana, _ = setup
    client.post(f"{ROOT}/planes", headers=h, json=body(ana))
    with engine.begin() as conn:
        other = str(
            conn.execute(
                text("INSERT INTO tenants (slug, name) VALUES ('otro', 'Otro') RETURNING id")
            ).scalar_one()
        )
    stranger = make_user(engine, other, "cliente_admin", "ajeno@otro.es")
    # Con el cliente A en la cabecera y un usuario de B: no hay planes ni se pueden crear.
    assert client.get(f"{ROOT}/planes", headers=h, params={"usuario": stranger}).status_code == 404
    assert client.post(f"{ROOT}/planes", headers=h, json=body(stranger)).status_code == 404


# -------------------------------------------------------------------------- aislamiento (08a)


def test_otro_cliente_no_ve_ni_toca_los_escenarios(
    setup: Any, auth_headers: dict[str, str]
) -> None:
    engine, _, client, h, ana, _ = setup
    plan = client.post(f"{ROOT}/planes", headers=h, json=body(ana, compartido=True)).json()
    content = {
        "anio": 2027, "mes_inicio": 1, "horizonte": 12,
        "ventas": [{"id": "v", "nombre": "Ventas", "metodo": "importe",
                    "importe_mensual": "100.00", "coste_pct": "10"}],
    }  # fmt: skip
    saved = client.put(
        f"{ROOT}/planes/{plan['id']}/contenido",
        headers=h,
        json={"user_id": ana, "revision": 0, "plan": content},
    )
    assert saved.status_code == 200, saved.text
    ids = []
    for name, levers in (("Mío", {"precio_pct": "5"}), ("Otro", {"volumen_pct": "-5"})):
        created = client.post(
            f"{ROOT}/planes/{plan['id']}/escenarios",
            headers=h,
            json={"user_id": ana, "nombre": name, "palancas": levers},
        )
        assert created.status_code == 200, created.text
        ids.append(created.json()["id"])
    with engine.begin() as conn:
        other = str(
            conn.execute(
                text("INSERT INTO tenants (slug, name) VALUES ('otro5', 'Otro 5') RETURNING id")
            ).scalar_one()
        )
    stranger = make_user(engine, other, "cliente_admin", "admin@otro5.es")
    intruder = headers(auth_headers, other)
    base = f"{ROOT}/planes/{plan['id']}/escenarios"
    who = {"usuario": stranger}
    assert client.get(base, headers=intruder, params=who).status_code == 404
    attack = {"user_id": stranger, "nombre": "Colado", "palancas": {}}
    assert client.post(base, headers=intruder, json=attack).status_code == 404
    quick = {"user_id": stranger, "margen_pct": "10"}
    assert client.post(f"{base}/rapidos", headers=intruder, json=quick).status_code == 404
    assert (
        client.get(f"{ROOT}/escenarios/{ids[0]}", headers=intruder, params=who).status_code == 404
    )
    delete = client.post(
        f"{ROOT}/escenarios/{ids[0]}/borrar", headers=intruder, json={"user_id": stranger}
    )
    assert delete.status_code == 404
    compare = client.get(f"{ROOT}/comparar", headers=intruder, params={**who, "ref": ids})
    assert compare.status_code == 404
    mine = client.get(base, headers=h, params={"usuario": ana}).json()["escenarios"]
    assert [e["nombre"] for e in mine] == ["Mío", "Otro"]


def test_otro_cliente_no_ve_ni_toca_el_contenido(setup: Any, auth_headers: dict[str, str]) -> None:
    engine, _, client, h, ana, _ = setup
    plan = client.post(f"{ROOT}/planes", headers=h, json=body(ana, compartido=True)).json()
    content = {
        "anio": 2027, "mes_inicio": 1, "horizonte": 12,
        "ventas": [{"id": "v", "nombre": "Ventas", "metodo": "importe",
                    "importe_mensual": "100.00", "coste_pct": "10"}],
    }  # fmt: skip
    saved = client.put(
        f"{ROOT}/planes/{plan['id']}/contenido",
        headers=h,
        json={"user_id": ana, "revision": 0, "plan": content},
    )
    assert saved.status_code == 200, saved.text
    with engine.begin() as conn:
        other = str(
            conn.execute(
                text("INSERT INTO tenants (slug, name) VALUES ('otro3', 'Otro 3') RETURNING id")
            ).scalar_one()
        )
    intruder_user = make_user(engine, other, "cliente_admin", "admin@otro3.es")
    intruder = headers(auth_headers, other)
    url = f"{ROOT}/planes/{plan['id']}/contenido"
    attack = {"user_id": intruder_user, "revision": 1}
    assert client.get(url, headers=intruder, params={"usuario": intruder_user}).status_code == 404
    forged = {**attack, "plan": {**content, "dias_cobro": "999"}}
    assert client.put(url, headers=intruder, json=forged).status_code == 404
    assert client.post(f"{url}/desde-odoo", headers=intruder, json=attack).status_code == 404
    reference = f"{ROOT}/planes/{plan['id']}/referencia"
    assert (
        client.get(reference, headers=intruder, params={"usuario": intruder_user}).status_code
        == 404
    )
    intact = client.get(url, headers=h, params={"usuario": ana}).json()
    assert intact["revision"] == 1 and intact["contenido"]["dias_cobro"] == "0"


ISOLATION: dict[tuple[str, str], str] = {
    ("GET", "/simulador/planes/{plan_id}"): "test_otro_cliente_no_ve_ni_toca_los_planes",
    ("PUT", "/simulador/planes/{plan_id}"): "test_otro_cliente_no_ve_ni_toca_los_planes",
    ("POST", "/simulador/planes/{plan_id}/borrar"): "test_otro_cliente_no_ve_ni_toca_los_planes",
    (
        "GET",
        "/simulador/planes/{plan_id}/contenido",
    ): "test_otro_cliente_no_ve_ni_toca_el_contenido",
    (
        "PUT",
        "/simulador/planes/{plan_id}/contenido",
    ): "test_otro_cliente_no_ve_ni_toca_el_contenido",
    (
        "GET",
        "/simulador/planes/{plan_id}/referencia",
    ): "test_otro_cliente_no_ve_ni_toca_el_contenido",
    ("POST", "/simulador/planes/{plan_id}/contenido/desde-odoo"): (
        "test_otro_cliente_no_ve_ni_toca_el_contenido"
    ),
    **{
        route: "test_otro_cliente_no_ve_ni_toca_los_escenarios"
        for route in (
            ("GET", "/simulador/planes/{plan_id}/escenarios"),
            ("POST", "/simulador/planes/{plan_id}/escenarios"),
            ("POST", "/simulador/planes/{plan_id}/escenarios/rapidos"),
            ("GET", "/simulador/escenarios/{escenario_id}"),
            ("POST", "/simulador/escenarios/{escenario_id}/borrar"),
        )
    },
    **{
        route: "test_otro_cliente_no_ve_ni_toca_el_presupuesto"
        for route in (
            ("POST", "/simulador/planes/{plan_id}/aprobar"),
            ("GET", "/simulador/planes/{plan_id}/presupuesto"),
            ("GET", "/simulador/planes/{plan_id}/desviaciones"),
        )
    },
}


def test_otro_cliente_no_ve_ni_toca_el_presupuesto(
    setup: Any, auth_headers: dict[str, str]
) -> None:
    """Las tres rutas del presupuesto responden 404 a otro cliente. La prueba con un presupuesto ya
    aprobado y sus cifras está en `test_simulador_presupuesto.py`."""
    engine, _, client, h, ana, _ = setup
    plan = client.post(f"{ROOT}/planes", headers=h, json=body(ana, compartido=True)).json()
    with engine.begin() as conn:
        other = str(
            conn.execute(
                text("INSERT INTO tenants (slug, name) VALUES ('otro8b', 'Otro 8b') RETURNING id")
            ).scalar_one()
        )
    stranger = make_user(engine, other, "cliente_admin", "admin@otro8b.es")
    intruder = headers(auth_headers, other)
    base = f"{ROOT}/planes/{plan['id']}"
    who = {"usuario": stranger}
    assert client.get(f"{base}/presupuesto", headers=intruder, params=who).status_code == 404
    assert client.get(f"{base}/desviaciones", headers=intruder, params=who).status_code == 404
    attack = client.post(f"{base}/aprobar", headers=intruder, json={"user_id": stranger})
    assert attack.status_code == 404
    detail = client.get(base, headers=h, params={"usuario": ana}).json()
    assert detail["estado"] != "presupuesto"


def test_toda_ruta_del_simulador_con_identificador_tiene_su_prueba_de_aislamiento() -> None:
    with_id = {(m, p) for m, p in ROUTES if p.startswith("/simulador") and "{" in p}
    assert with_id == set(ISOLATION), sorted(with_id ^ set(ISOLATION))
    assert set(ISOLATION.values()) <= set(globals())


def test_otro_cliente_no_ve_ni_toca_los_planes(setup: Any, auth_headers: dict[str, str]) -> None:
    engine, _, client, h, ana, _ = setup
    plan = client.post(f"{ROOT}/planes", headers=h, json=body(ana, compartido=True)).json()
    with engine.begin() as conn:
        other = str(
            conn.execute(
                text("INSERT INTO tenants (slug, name) VALUES ('otro', 'Otro') RETURNING id")
            ).scalar_one()
        )
    intruder_user = make_user(engine, other, "cliente_admin", "admin@otro.es")
    intruder = headers(auth_headers, other)
    url = f"{ROOT}/planes/{plan['id']}"
    edit = {k: plan[k] for k in ("nombre", "anio", "mes_inicio", "horizonte", "compartido")}
    assert client.get(url, headers=intruder, params={"usuario": intruder_user}).status_code == 404
    assert (
        client.put(
            url, headers=intruder, json={**edit, "revision": 0, "user_id": intruder_user}
        ).status_code
        == 404
    )
    assert (
        client.post(f"{url}/borrar", headers=intruder, json={"user_id": intruder_user}).status_code
        == 404
    )
    assert client.get(
        f"{ROOT}/planes", headers=intruder, params={"usuario": intruder_user}
    ).json() == {"planes": []}
    assert client.get(url, headers=h, params={"usuario": ana}).json()["revision"] == 0


# ------------------------------------------------------------------------------------ simulación


def plan_body() -> dict[str, Any]:
    return {
        "anio": 2027,
        "mes_inicio": 1,
        "horizonte": 12,
        "ventas": [
            {
                "id": "venta",
                "nombre": "Venta",
                "metodo": "importe",
                "importe_mensual": "10000.00",
                "coste_pct": "60",
            }
        ],
        "puestos": [
            {
                "id": "ana",
                "nombre": "Administrativa",
                "personas": 1,
                "sueldo_bruto_anual": "24000.00",
                "coste_empresa_pct": "30",
            }
        ],
        "gastos_fijos": [{"id": "alquiler", "nombre": "Alquiler", "importe_mensual": "1000.00"}],
        "caja_inicial": "5000.00",
    }


def test_simular_devuelve_las_cifras_del_motor_y_la_descomposicion(
    setup: Any,
) -> None:
    _, _, client, h, _, _ = setup
    response = client.post(
        f"{ROOT}/simular",
        headers=h,
        json={
            "plan": plan_body(),
            "palancas": {"precio_pct": "10", "dias_cobro": "30"},
            "descomponer": True,
        },
    )
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["indicadores"]["resultado_total"] == "16800.00"  # 4.800 + 10 % de 120.000
    assert body["indicadores"]["caja_final"] == "10800.00"  # con 11.000 por cobrar al final
    efectos = {e["palanca"]: e for e in body["descomposicion"]["efectos"]}
    assert efectos["precio"]["efecto_resultado"] == "12000.00"
    assert efectos["dias_cobro"]["efecto_caja_final"] == "-11000.00"
    assert len(body["hash_entradas"]) == 64


def test_simular_no_toca_la_base_de_datos(setup: Any) -> None:
    engine, _, client, h, _, _ = setup
    with engine.connect() as conn:
        before = conn.execute(text("SELECT count(*) FROM sim_plans")).scalar_one()
    assert client.post(f"{ROOT}/simular", headers=h, json={"plan": plan_body()}).status_code == 200
    with engine.connect() as conn:
        assert conn.execute(text("SELECT count(*) FROM sim_plans")).scalar_one() == before


def test_simular_explica_lo_que_no_cuadra_y_rechaza_importes_en_coma_flotante(setup: Any) -> None:
    _, _, client, h, _, _ = setup
    bad = client.post(
        f"{ROOT}/simular",
        headers=h,
        json={
            "plan": plan_body(),
            "palancas": {"sucesos": [{"tipo": "baja_puesto", "puesto": "nadie", "desde_mes": 2}]},
        },
    )
    assert bad.status_code == 422 and "puesto que no existe" in bad.json()["detail"]
    floaty = plan_body()
    floaty["caja_inicial"] = 5000.5
    assert client.post(f"{ROOT}/simular", headers=h, json={"plan": floaty}).status_code == 422
