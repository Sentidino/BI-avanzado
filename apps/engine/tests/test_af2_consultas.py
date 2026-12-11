"""AF2-04: consulta fijada. Definición validada con el esquema del paquete y refresco sin IA."""

import copy
import json
import uuid
from collections.abc import Iterator
from pathlib import Path
from typing import Any

import jsonschema
import pytest
from fastapi.testclient import TestClient
from sqlalchemy import Engine, text

from engine.af2.ejecuciones import find_template
from engine.af2.esquema import SchemaError, _check_schema, load_schema, validate_query

PACKAGE = Path(__file__).resolve().parents[3] / "docs/analisis-financiero-ii/paquete"
EXAMPLE = json.loads((PACKAGE / "ejemplo_consulta_fija.json").read_text())
FULL = jsonschema.Draft202012Validator(
    load_schema(), format_checker=jsonschema.Draft202012Validator.FORMAT_CHECKER
)


def _changed(path: str, value: Any) -> dict[str, Any]:
    """El ejemplo del paquete con un campo cambiado. `value` = ... lo borra."""
    document = copy.deepcopy(EXAMPLE)
    node: Any = document
    *parents, last = path.split(".")
    for key in parents:
        node = node[key]
    if value is ...:
        del node[last]
    else:
        node[last] = value
    return document


# ---------------------------------------------------------------------------- esquema

VARIANTS: list[tuple[str, Any]] = [
    ("title", ""), ("title", "x" * 141), ("title", 5), ("question", ...), ("schema_version", "2.0"),
    ("extra", 1), ("scope.companies", []), ("scope.companies", ["a", "a"]),
    ("scope.companies", ["empresa con espacios"]), ("scope.perimeter", "grupo"),
    ("scope.currency", "eur"), ("scope.tenant", ...), ("scope.zona", "x"),
    ("cutoff", {"mode": "fixed"}), ("cutoff", {"mode": "fixed", "date": "2026-02-30"}),
    ("cutoff", {"mode": "fixed", "date": "31/12/2026"}),
    ("cutoff", {"mode": "fixed", "date": "2026-12-31"}),
    ("cutoff", {"mode": "latest_valid_cutoff", "date": "2026-12-31"}), ("cutoff", {"mode": "ayer"}),
    ("query.template", "no_existe"), ("query.metric", "D08"), ("query.periods", 12),
    ("query.periods", 13.0), ("query.periods", 13.5), ("query.periods", "13"),
    ("query.series", []), ("query.series", ["base", "base"]), ("query.series", ["real"]),
    ("query.series", ["base", "downside", "upside"]), ("query.assumption_set_version", None),
    ("query.assumption_set_version", "con espacios"), ("query.chart", "waterfall"),
    ("query.chart", "table"), ("query.sql", "DROP TABLE"), ("query.group_by", "period"),
    ("segments.customer_ids", ["a"] * 2), ("segments.customer_ids", ["c1", "c2"]),
    ("segments.project_ids", ...), ("render.threshold", None), ("render.threshold", "0"),
    ("render.threshold", 0.5), ("render.threshold", True), ("render.show_table", False),
    ("render.threshold_label", ""), ("refresh", "hourly"), ("refresh", "manual"),
]  # fmt: skip


def test_el_ejemplo_del_paquete_es_valido_y_el_esquema_del_motor_es_el_del_paquete() -> None:
    assert validate_query(EXAMPLE) == []
    assert load_schema() == json.loads((PACKAGE / "consulta_fija.schema.json").read_text())


@pytest.mark.parametrize(("path", "value"), VARIANTS)
def test_el_validador_del_motor_decide_igual_que_json_schema(path: str, value: Any) -> None:
    """Cada variante del ejemplo: el validador propio y uno completo de JSON Schema coinciden."""
    document = _changed(path, value)
    assert (validate_query(document) == []) == FULL.is_valid(document), path


def test_otras_plantillas_del_esquema_tambien_coinciden() -> None:
    documents = [
        _changed("query", {"template": "monthly_sales", "metric": "net_sales",
                           "definition_version": "1", "grain": "month", "periods": 12,
                           "window": "trailing", "series": ["actual"],
                           "assumption_set_version": None, "group_by": "period",
                           "chart": "bar"}),
        _changed("query", {"template": "monthly_sales", "metric": "net_sales",
                           "definition_version": "1", "grain": "month", "periods": 25,
                           "window": "trailing", "series": ["actual"],
                           "assumption_set_version": None, "group_by": "period",
                           "chart": "bar"}),
        _changed("query", {"template": "monthly_sales", "metric": "R03.gross_margin",
                           "definition_version": "1", "grain": "month", "periods": 12,
                           "window": "trailing", "series": ["actual"],
                           "assumption_set_version": None, "group_by": "period",
                           "chart": "bar"}),
        [], "texto", None, {},
    ]  # fmt: skip
    verdicts = [validate_query(document) == [] for document in documents]
    assert verdicts == [FULL.is_valid(document) for document in documents]
    assert verdicts[:3] == [True, False, False]


def test_un_esquema_con_palabras_clave_que_no_se_entienden_no_se_valida_a_medias() -> None:
    with pytest.raises(SchemaError, match="no admitidas"):
        _check_schema({"type": "object", "properties": {"a": {"allOf": []}}})
    with pytest.raises(SchemaError, match="formato"):
        _check_schema({"type": "string", "format": "email"})
    with pytest.raises(SchemaError, match="additionalProperties"):
        _check_schema({"type": "object", "additionalProperties": True})


# ---------------------------------------------------------------------------- con datos


@pytest.fixture(scope="module")
def data(ledger_db: tuple[Engine, str]) -> Iterator[dict[str, Any]]:
    engine, tenant = ledger_db
    with engine.begin() as conn:
        conn.execute(
            text(
                "INSERT INTO sync_runs (tenant_id, trigger, status, stage, finished_at)"
                " VALUES (:t, 'manual', 'correcta', 'fin', now())"
            ),
            {"t": tenant},
        )
        users = [
            str(
                conn.execute(
                    text(
                        "INSERT INTO users (tenant_id, email, name, password_hash, role)"
                        " VALUES (:t, :e, :n, 'x', 'cliente_admin') RETURNING id"
                    ),
                    {"t": tenant, "e": f"{name}@example.com", "n": name},
                ).scalar_one()
            )
            for name in ("ana", "luis")
        ]
    yield {"engine": engine, "tenant": tenant, "ana": users[0], "luis": users[1]}


def _headers(auth_headers: dict[str, str], tenant: str) -> dict[str, str]:
    return {**auth_headers, "X-Tenant-Id": tenant}


def _pin(client: TestClient, headers: dict[str, str], user: str, **body: Any) -> Any:
    payload = {
        "user_id": user,
        "clave": f"clic-{uuid.uuid4()}",
        "empresa": 1,
        "plantilla": "weekly_liquidity",
        "titulo": "Mi colchón de caja",
        "pregunta": "¿Cuándo podría faltar dinero?",
        **body,
    }
    return client.post("/af2/pins", json=payload, headers=headers)


def test_fijar_guarda_la_definicion_validada_y_calcula_el_resultado(
    client: TestClient, auth_headers: dict[str, str], data: dict[str, Any]
) -> None:
    headers = _headers(auth_headers, data["tenant"])
    response = _pin(client, headers, data["ana"], clave="clic-0001-doble")
    assert response.status_code == 201, response.text
    pin = response.json()
    definition = pin["definicion"]
    # La compone el servidor y cumple el esquema del paquete (también con un validador completo).
    assert FULL.is_valid(definition)
    assert definition["scope"] == {
        "tenant": data["tenant"], "connection": "odoo", "companies": ["1"],
        "perimeter": "company", "currency": "EUR", "timezone": "Europe/Madrid",
    }  # fmt: skip
    assert definition["cutoff"] == {"mode": "latest_valid_cutoff"}
    assert definition["query"] == {
        "template": "weekly_liquidity", "metric": "D08.weekly_headroom",
        "definition_version": "1", "grain": "week", "periods": 13, "window": "forward",
        "series": ["base"], "assumption_set_version": "base", "group_by": "scenario",
        "chart": "line",
    }  # fmt: skip
    assert definition["render"] == {
        "threshold": 0, "threshold_label": "Reserva operativa cubierta", "show_table": True,
    }  # fmt: skip
    # Ni cifras, ni SQL, ni texto del modelo en la definición.
    assert set(definition) == {
        "schema_version", "title", "question", "scope", "cutoff", "query", "segments", "render",
        "refresh",
    }  # fmt: skip
    assert (pin["revision"], pin["error"]) == (1, None)
    assert len(pin["huella"]) == 64
    result = pin["resultado"]
    assert result["plantilla"] == "weekly_liquidity"
    assert result["perimetro"]["empresa_id"] == 1
    assert len(result["series"][0]["puntos"]) == 13

    # Doble clic: la misma clave devuelve la misma tarjeta, no otra.
    again = _pin(client, headers, data["ana"], clave="clic-0001-doble").json()
    assert again["id"] == pin["id"]
    listed = client.get("/af2/pins", params={"usuario": data["ana"]}, headers=headers).json()
    assert [item["id"] for item in listed["consultas"]] == [pin["id"]]
    assert listed["maximo"] == 24


def test_actualizar_reejecuta_la_misma_definicion_y_conserva_su_identidad(
    client: TestClient, auth_headers: dict[str, str], data: dict[str, Any]
) -> None:
    engine, tenant = data["engine"], data["tenant"]
    headers = _headers(auth_headers, tenant)
    pin = _pin(client, headers, data["ana"]).json()
    first = pin["resultado"]
    body = {"user_id": data["ana"]}
    # Sin datos nuevos, el resultado es la misma ejecución: no se guarda otra copia.
    same = client.post(f"/af2/pins/{pin['id']}/refresh", json=body, headers=headers).json()
    assert same["resultado"]["run_id"] == first["run_id"]
    # Llega un dato nuevo (una reserva): el resultado cambia; la definición y su huella, no.
    created = client.post(
        "/af2/liquidez",
        json={"empresa": 1, "tipo": "reserva", "nombre": "Reserva", "importe": "3000",
              "vigente_desde": "2020-01-01"},
        headers=headers,
    )  # fmt: skip
    assert created.status_code == 201
    refreshed = client.post(f"/af2/pins/{pin['id']}/refresh", json=body, headers=headers).json()
    assert refreshed["resultado"]["run_id"] != first["run_id"]
    assert refreshed["resultado"]["huella"] != first["huella"]
    assert (refreshed["huella"], refreshed["definicion"]) == (pin["huella"], pin["definicion"])
    facts = {fact["id"]: fact["valor"] for fact in refreshed["resultado"]["hechos"]}
    assert facts["reserva"] == "3000.00" and facts["base_min"] is not None
    # El informe emitido antes sigue ahí, con sus cifras de entonces.
    old = client.get(f"/af2/run/{first['run_id']}", headers=headers).json()
    assert old == first
    with engine.begin() as conn:
        conn.execute(text("DELETE FROM af2_liquidity_items WHERE tenant_id = :t"), {"t": tenant})


def test_si_el_refresco_falla_se_conserva_la_ultima_ejecucion_valida(
    client: TestClient, auth_headers: dict[str, str], data: dict[str, Any]
) -> None:
    engine, tenant = data["engine"], data["tenant"]
    headers = _headers(auth_headers, tenant)
    created = client.post(
        "/af2/supuestos",
        json={"empresa": 1, "nombre": "Retraso",
              "supuestos": [{"clave": "factura:1", "a_fecha": "2030-01-01"}]},
        headers=headers,
    ).json()  # fmt: skip
    pin = _pin(client, headers, data["ana"], supuestos=created["id"]).json()
    assert pin["definicion"]["query"]["series"] == ["base", "downside"]
    assert pin["definicion"]["query"]["assumption_set_version"] == f"supuestos-{created['id']}-v1"
    assert FULL.is_valid(pin["definicion"])
    before = pin["resultado"]["run_id"]
    # Los supuestos desaparecen (se cambió de Odoo): la definición ya no se puede ejecutar.
    with engine.begin() as conn:
        conn.execute(text("DELETE FROM af2_assumption_sets WHERE tenant_id = :t"), {"t": tenant})
    failed = client.post(
        f"/af2/pins/{pin['id']}/refresh", json={"user_id": data["ana"]}, headers=headers
    )
    assert failed.status_code == 200
    assert "ya no existen" in failed.json()["error"]
    assert failed.json()["resultado"]["run_id"] == before


def test_la_consulta_es_de_quien_la_fijo(
    client: TestClient, auth_headers: dict[str, str], data: dict[str, Any]
) -> None:
    engine, tenant = data["engine"], data["tenant"]
    headers = _headers(auth_headers, tenant)
    pin = _pin(client, headers, data["ana"]).json()
    url = f"/af2/pins/{pin['id']}"
    with engine.begin() as conn:
        other = str(
            conn.execute(
                text("INSERT INTO tenants (slug, name) VALUES ('otro', 'Otro') RETURNING id")
            ).scalar_one()
        )
    stranger = _headers(auth_headers, other)
    # Otro usuario del mismo cliente y otro cliente: como si no existiera, también por su ID.
    for who, head in ((data["luis"], headers), (data["ana"], stranger)):
        assert client.get(url, params={"usuario": who}, headers=head).status_code == 404
        assert client.post(f"{url}/refresh", json={"user_id": who}, headers=head).status_code == 404
        assert client.put(url, json={"user_id": who, "titulo": "X", "revision": 1},
                          headers=head).status_code == 404  # fmt: skip
        assert client.delete(url, params={"usuario": who}, headers=head).status_code == 404
    luis = client.get("/af2/pins", params={"usuario": data["luis"]}, headers=headers).json()
    assert luis["consultas"] == []
    assert client.get(url, params={"usuario": data["ana"]}, headers=headers).status_code == 200


def test_editar_el_titulo_detecta_conflictos_y_quitar_conserva_las_ejecuciones(
    client: TestClient, auth_headers: dict[str, str], data: dict[str, Any]
) -> None:
    headers = _headers(auth_headers, data["tenant"])
    pin = _pin(client, headers, data["ana"]).json()
    url = f"/af2/pins/{pin['id']}"
    renamed = client.put(url, json={"user_id": data["ana"], "titulo": " Colchón semanal ",
                                    "revision": 1}, headers=headers)  # fmt: skip
    assert renamed.status_code == 200
    assert (renamed.json()["titulo"], renamed.json()["revision"]) == ("Colchón semanal", 2)
    assert renamed.json()["definicion"]["title"] == "Colchón semanal"
    assert renamed.json()["huella"] != pin["huella"]
    # Otra pestaña editaba sobre la revisión 1: conflicto explícito, no se pisa.
    conflict = client.put(url, json={"user_id": data["ana"], "titulo": "Otro", "revision": 1},
                          headers=headers)  # fmt: skip
    assert conflict.status_code == 409
    assert "se ha cambiado" in conflict.json()["detail"]
    assert client.put(url, json={"user_id": data["ana"], "titulo": "x" * 141, "revision": 2},
                      headers=headers).status_code == 422  # fmt: skip
    run_id = pin["resultado"]["run_id"]
    removed = client.delete(url, params={"usuario": data["ana"]}, headers=headers)
    assert (removed.status_code, removed.json()["quitada"]) == (200, True)
    assert client.get(url, params={"usuario": data["ana"]}, headers=headers).status_code == 404
    assert client.get(f"/af2/run/{run_id}", headers=headers).status_code == 200


def test_lo_que_no_se_puede_fijar(
    client: TestClient, auth_headers: dict[str, str], data: dict[str, Any]
) -> None:
    headers = _headers(auth_headers, data["tenant"])
    user = data["ana"]
    assert _pin(client, headers, user, plantilla="monthly_margin").status_code == 409
    assert _pin(client, headers, user, plantilla="no_existe").status_code == 404
    assert _pin(client, headers, user, empresa=99).status_code == 404
    assert _pin(client, headers, user, supuestos=987654).status_code == 404
    assert _pin(client, headers, user, titulo="").status_code == 422
    assert _pin(client, headers, user, corte="2026-02-30").status_code == 422
    assert _pin(client, headers, user, clave="x").status_code == 422
    assert _pin(client, headers, user, sql="DROP TABLE").status_code == 422
    assert _pin(client, headers, user, grafica="heatmap").status_code == 422
    fixed = _pin(client, headers, user, corte="2026-12-31", grafica="table", refresco="manual")
    assert fixed.status_code == 201
    definition = fixed.json()["definicion"]
    assert definition["cutoff"] == {"mode": "fixed", "date": "2026-12-31"}
    assert (definition["query"]["chart"], definition["refresh"]) == ("table", "manual")
    assert fixed.json()["resultado"]["corte"] == "2026-12-31"
    assert fixed.json()["pregunta"] == "¿Cuándo podría faltar dinero?"
    # Sin pregunta propia, la de la plantilla: nunca una definición sin pregunta.
    default = _pin(client, headers, user, pregunta=None)
    assert default.status_code == 201
    assert default.json()["pregunta"] == find_template("weekly_liquidity").pregunta
    own = _pin(client, headers, user, pregunta="¿Llego a fin de trimestre?")
    assert own.json()["pregunta"] == "¿Llego a fin de trimestre?"
