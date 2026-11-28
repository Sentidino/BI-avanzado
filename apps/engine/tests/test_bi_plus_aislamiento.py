"""Aislamiento entre clientes de BI+ (08a): lo de un cliente no se lee ni se toca desde otro.

Para cada ruta de BI+ con identificador, el cliente A crea el recurso y el cliente B, que es un
cliente real, lo ataca con el identificador de A: debe recibir 404 (el mismo que un identificador que
no existe, para no confirmar que existe) y el recurso de A debe quedar exactamente igual.

`ISOLATION` es la tabla ruta → prueba. Una ruta nueva con identificador sin entrada aquí hace fallar
`test_toda_ruta_con_identificador_tiene_su_prueba_de_aislamiento`."""

import uuid
from datetime import date
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import Engine, text

from tests.support.ledger import load_ledger
from tests.test_autorizacion_endpoints import ROUTES
from tests.test_bi_plus_audit import finding_id, run, sync, unbalanced
from tests.test_bi_plus_declaraciones import declaration
from tests.test_bi_plus_deuda import declare_debt, event
from tests.test_bi_plus_escenarios import api, freeze, ledger, post  # noqa: F401  (fixtures)
from tests.test_bi_plus_fiscal import RULE, company, make_user, settings
from tests.test_bi_plus_plan import BASE as ACTION
from tests.test_bi_plus_sociedades import adjust, base  # noqa: F401  (fixture `base`)

T = "(método, ruta)"
ISOLATION: dict[tuple[str, str], str] = {
    ("GET", "/bi-plus/hallazgos/{finding_id}"): "test_hallazgos",
    ("POST", "/bi-plus/hallazgos/{finding_id}/estado"): "test_hallazgos",
    ("POST", "/bi-plus/hallazgos/{finding_id}/asignacion"): "test_hallazgos",
    ("GET", "/bi-plus/plan/{action_id}"): "test_plan",
    ("PUT", "/bi-plus/plan/{action_id}"): "test_plan",
    ("POST", "/bi-plus/plan/{action_id}/estado"): "test_plan",
    ("POST", "/bi-plus/fiscal/reglas/{rule_pk}/verificar"): "test_reglas_fiscales",
    ("POST", "/bi-plus/fiscal/reglas/{rule_pk}/retirar"): "test_reglas_fiscales",
    ("POST", "/bi-plus/recomendaciones/{recommendation_id}/accion"): "test_recomendacion",
    ("POST", "/bi-plus/fiscal/parametros/ajustes/{override_id}/anular"): "test_ajuste_de_parametro",
    ("POST", "/bi-plus/fiscal/declaraciones/{declaration_id}/anular"): "test_declaracion",
    (
        "POST",
        "/bi-plus/fiscal/sociedades/ajustes/{adjustment_id}/anular",
    ): "test_ajuste_de_sociedades",
    ("POST", "/bi-plus/fiscal/deuda/eventos/{event_id}/anular"): "test_evento_de_deuda",
    ("GET", "/bi-plus/escenarios/bases/{base_id}"): "test_escenarios",
    ("GET", "/bi-plus/escenarios/{scenario_id}"): "test_escenarios",
    ("GET", "/bi-plus/escenarios/{scenario_id}/sensibilidad"): "test_escenarios",
    ("GET", "/bi-plus/escenarios/{scenario_id}/versiones"): "test_escenarios",
    ("POST", "/bi-plus/escenarios/{scenario_id}/versiones"): "test_escenarios",
    ("POST", "/bi-plus/escenarios/{scenario_id}/clonar"): "test_escenarios",
}


def test_toda_ruta_con_identificador_tiene_su_prueba_de_aislamiento() -> None:
    with_id = {(m, p) for m, p in ROUTES if p.startswith("/bi-plus") and "{" in p}
    assert with_id == set(ISOLATION), (
        f"sin prueba: {sorted(with_id - set(ISOLATION))}; sobran: {sorted(set(ISOLATION) - with_id)}"
    )
    here = set(globals())
    assert {name for name in ISOLATION.values()} <= here


def second_tenant(engine: Engine) -> str:
    """Otro cliente de verdad: con su fila y su administrador de Sentidiño."""
    with engine.begin() as conn:
        return str(
            conn.execute(
                text(
                    "INSERT INTO tenants (slug, name) VALUES ('otro-cliente', 'Otro cliente') RETURNING id"
                )
            ).scalar_one()
        )


def attack(
    client: TestClient, intruder: dict[str, str], calls: list[tuple[str, str, dict[str, Any]]]
) -> None:
    for method, url, kwargs in calls:
        response = client.request(method, url, headers=intruder, **kwargs)
        assert response.status_code == 404, (method, url, response.status_code, response.text[:200])


def test_hallazgos(
    db: tuple[Engine, str], client: TestClient, auth_headers: dict[str, str]
) -> None:
    engine, tenant = db
    owner = {**auth_headers, "X-Tenant-Id": tenant}
    intruder = {**auth_headers, "X-Tenant-Id": second_tenant(engine)}
    load_ledger(engine, tenant)
    unbalanced(engine, tenant)
    sync(engine, tenant)
    run(engine, tenant)
    fid = finding_id(engine, tenant)
    before = client.get(f"/bi-plus/hallazgos/{fid}", headers=owner).json()
    url = f"/bi-plus/hallazgos/{fid}"
    attack(
        client,
        intruder,
        [
            ("GET", url, {}),
            (
                "POST",
                f"{url}/estado",
                {"json": {"estado": "en_revision", "revision": before["revision"]}},
            ),
            ("POST", f"{url}/asignacion", {"json": {"revision": before["revision"]}}),
        ],
    )
    assert client.get(url, headers=owner).json() == before
    # Y su listado no incluye lo de A.
    assert client.get("/bi-plus/hallazgos", headers=intruder).json()["total"] == 0


def test_plan(db: tuple[Engine, str], client: TestClient, auth_headers: dict[str, str]) -> None:
    engine, tenant = db
    owner = {**auth_headers, "X-Tenant-Id": tenant}
    intruder = {**auth_headers, "X-Tenant-Id": second_tenant(engine)}
    created = client.post("/bi-plus/plan", headers=owner, json=ACTION).json()
    url = f"/bi-plus/plan/{created['id']}"
    attack(
        client,
        intruder,
        [
            ("GET", url, {}),
            ("PUT", url, {"json": {**ACTION, "titulo": "Robada", "revision": created["revision"]}}),
            (
                "POST",
                f"{url}/estado",
                {"json": {"estado": "aprobada", "revision": created["revision"]}},
            ),
        ],
    )
    assert client.get(url, headers=owner).json() == created
    assert client.get("/bi-plus/plan", headers=intruder).json()["acciones"] == []


def test_reglas_fiscales(
    db: tuple[Engine, str], client: TestClient, auth_headers: dict[str, str]
) -> None:
    engine, tenant = db
    owner = {**auth_headers, "X-Tenant-Id": tenant}
    other = second_tenant(engine)
    intruder = {**auth_headers, "X-Tenant-Id": other}
    # B tiene su propio administrador de Sentidiño: el rechazo no puede ser por el rol.
    root = make_user(engine, other, "sentidino_admin", "root@otro.es")
    rule = client.post("/bi-plus/fiscal/reglas", headers=owner, json=RULE).json()
    url = f"/bi-plus/fiscal/reglas/{rule['id']}"
    attack(
        client,
        intruder,
        [
            ("POST", f"{url}/verificar", {"json": {"revisor": "Ana Asesora", "user_id": root}}),
            ("POST", f"{url}/retirar", {}),
        ],
    )
    listing = client.get("/bi-plus/fiscal", headers=owner).json()
    assert [r["estado"] for r in listing["reglas"] if r["id"] == rule["id"]] == ["draft"]


def test_recomendacion(
    db: tuple[Engine, str], client: TestClient, auth_headers: dict[str, str]
) -> None:
    engine, tenant = db
    company(engine, tenant)
    other = second_tenant(engine)
    intruder = {**auth_headers, "X-Tenant-Id": other}
    # La empresa 1 es de A: para B no existe, y no se crea ninguna acción en ningún sitio.
    attack(
        client,
        intruder,
        [("POST", "/bi-plus/recomendaciones/REC-FIS-01/accion", {"json": {"empresa": 1}})],
    )
    with engine.begin() as conn:
        assert conn.execute(text("SELECT count(*) FROM improvement_actions")).scalar_one() == 0


def test_ajuste_de_parametro(
    db: tuple[Engine, str], client: TestClient, auth_headers: dict[str, str]
) -> None:
    engine, tenant = db
    owner = {**auth_headers, "X-Tenant-Id": tenant}
    intruder = {**auth_headers, "X-Tenant-Id": second_tenant(engine)}
    company(engine, tenant)
    settings(client, owner, "peninsula_baleares")
    created = client.post(
        "/bi-plus/fiscal/parametros/ajustes",
        headers=owner,
        json={
            "parametro": "cliente.prorrata_provisional",
            "nombre": "Prorrata provisional",
            "unidad": "porcentaje",
            "valor": "82",
            "vigente_desde": "2026-01-01",
            "motivo": "Porcentaje provisional de prorrata del ejercicio.",
        },
    )
    assert created.status_code == 200, created.text
    override = created.json()["id"]
    attack(
        client,
        intruder,
        [("POST", f"/bi-plus/fiscal/parametros/ajustes/{override}/anular", {"json": {}})],
    )
    listing = client.get("/bi-plus/fiscal/parametros", headers=owner).json()
    assert {r["id"]: r["valor_aplicado"] for r in listing["parametros"]}[
        "cliente.prorrata_provisional"
    ] == "82"


def test_declaracion(
    db: tuple[Engine, str], client: TestClient, auth_headers: dict[str, str]
) -> None:
    engine, tenant = db
    owner = {**auth_headers, "X-Tenant-Id": tenant}
    intruder = {**auth_headers, "X-Tenant-Id": second_tenant(engine)}
    company(engine, tenant)
    created = client.post("/bi-plus/fiscal/declaraciones", headers=owner, json=declaration())
    assert created.status_code == 200, created.text
    ident = created.json()["id"]
    params = {"empresa": 1, "ejercicio": date.today().year}
    before = client.get("/bi-plus/fiscal/declaraciones", headers=owner, params=params).json()
    attack(
        client,
        intruder,
        [
            (
                "POST",
                f"/bi-plus/fiscal/declaraciones/{ident}/anular",
                {"json": {"motivo": "Declaración errónea."}},
            )
        ],
    )
    assert (
        client.get("/bi-plus/fiscal/declaraciones", headers=owner, params=params).json() == before
    )


def test_evento_de_deuda(
    db: tuple[Engine, str], client: TestClient, auth_headers: dict[str, str]
) -> None:
    engine, tenant = db
    owner = {**auth_headers, "X-Tenant-Id": tenant}
    intruder = {**auth_headers, "X-Tenant-Id": second_tenant(engine)}
    company(engine, tenant)
    settings(client, owner, "peninsula_baleares")
    declare_debt(client, owner)
    created = event(client, owner)
    assert created.status_code == 200, created.text
    ident = created.json()["id"]
    before = client.get("/bi-plus/fiscal/deuda", headers=owner, params={"empresa": 1}).json()
    attack(
        client,
        intruder,
        [
            (
                "POST",
                f"/bi-plus/fiscal/deuda/eventos/{ident}/anular",
                {"json": {"motivo": "Llegó el cargo efectivo."}},
            )
        ],
    )
    assert (
        client.get("/bi-plus/fiscal/deuda", headers=owner, params={"empresa": 1}).json() == before
    )


def test_ajuste_de_sociedades(
    base: tuple[Engine, str, TestClient, dict[str, str]],  # noqa: F811
) -> None:
    engine, _, client, owner = base
    intruder = {"X-Engine-Secret": owner["X-Engine-Secret"], "X-Tenant-Id": second_tenant(engine)}
    ident = adjust(client, owner, "ajuste_base", "Sanción", "2000.00")
    url = "/bi-plus/fiscal/sociedades"
    before = client.get(url, headers=owner, params={"empresa": 1, "ejercicio": 2025}).json()
    attack(
        client,
        intruder,
        [
            (
                "POST",
                f"{url}/ajustes/{ident}/anular",
                {"json": {"motivo": "Anulado por error de captura."}},
            )
        ],
    )
    assert client.get(url, headers=owner, params={"empresa": 1, "ejercicio": 2025}).json() == before


def test_escenarios(api: tuple[Any, TestClient, dict[str, str]]) -> None:  # noqa: F811
    book, client, owner = api
    intruder = {
        "X-Engine-Secret": owner["X-Engine-Secret"],
        "X-Tenant-Id": second_tenant(book.engine),
    }
    base_id = freeze(client, owner).json()["id"]
    scenario = post(client, owner, "", base_id=base_id, nombre="Escenario base").json()
    sid = scenario["id"]
    root = "/bi-plus/escenarios"
    before = client.get(f"{root}/{sid}", headers=owner).json()
    attack(
        client,
        intruder,
        [
            ("GET", f"{root}/bases/{base_id}", {}),
            ("GET", f"{root}/{sid}", {}),
            (
                "GET",
                f"{root}/{sid}/sensibilidad",
                {
                    "params": {
                        "x": "personal_variacion_pct",
                        "y": "margen_bruto_pct",
                        "metrica": "ebitda_horizonte",
                    }
                },
            ),
            ("GET", f"{root}/{sid}/versiones", {}),
            (
                "POST",
                f"{root}/{sid}/versiones",
                {
                    "json": {
                        "supuestos": {"personal_variacion_pct": "10"},
                        "motivo": "Subida salarial",
                    }
                },
            ),
            ("POST", f"{root}/{sid}/clonar", {"json": {"nombre": "Copia robada"}}),
        ],
    )
    # Comparar escenarios ajenos tampoco los enseña: el identificador no existe para B.
    assert client.get(f"{root}/comparar", headers=intruder, params=[("ref", sid)]).status_code in {
        404,
        422,
    }
    assert client.get(f"{root}/{sid}", headers=owner).json() == before
    assert client.get(root, headers=intruder).json()["escenarios"] == []
    assert len(client.get(f"{root}/{sid}/versiones", headers=owner).json()["versiones"]) == 1


@pytest.mark.parametrize(
    "path",
    ["/bi-plus/plan", "/bi-plus/hallazgos", "/bi-plus/escenarios", "/bi-plus/escenarios/bases"],
)
def test_los_listados_de_un_cliente_nuevo_estan_vacios(
    db: tuple[Engine, str], client: TestClient, auth_headers: dict[str, str], path: str
) -> None:
    """Un cliente sin datos no ve filas de otro, aunque exista mucho en la base de datos."""
    engine, tenant = db
    owner = {**auth_headers, "X-Tenant-Id": tenant}
    client.post("/bi-plus/plan", headers=owner, json=ACTION)
    fresh = {**auth_headers, "X-Tenant-Id": second_tenant(engine)}
    body = client.get(path, headers=fresh).json()
    rows = next(v for v in body.values() if isinstance(v, list)) if isinstance(body, dict) else body
    assert rows == []
    assert uuid.UUID(tenant).hex not in str(body).replace("-", "")
