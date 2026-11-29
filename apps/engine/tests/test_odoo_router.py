import logging
from collections.abc import Iterator

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import Engine, text

from engine.crypto import decrypt_api_key
from engine.routers.odoo import get_client_factory
from tests.support.fake_odoo import API_KEY, DATABASE, LOGIN, FakeOdoo

FORM = {
    "url": "https://empresa.odoo.example/web",
    "database": DATABASE,
    "login": LOGIN,
    "api_key": API_KEY,
}


@pytest.fixture
def tenant(migrated_db: Engine) -> str:
    with migrated_db.begin() as conn:
        return str(
            conn.execute(
                text("INSERT INTO tenants (slug, name) VALUES ('demo', 'Demo') RETURNING id")
            ).scalar_one()
        )


@pytest.fixture
def fake() -> FakeOdoo:
    return FakeOdoo()


@pytest.fixture
def api(
    client: TestClient, fake: FakeOdoo, tenant: str, auth_headers: dict[str, str]
) -> Iterator[TestClient]:
    client.app.dependency_overrides[get_client_factory] = lambda: fake.factory  # type: ignore[attr-defined]
    client.headers.update({**auth_headers, "X-Tenant-Id": tenant})
    yield client
    client.app.dependency_overrides.clear()  # type: ignore[attr-defined]


def test_las_rutas_de_odoo_exigen_el_secreto(client: TestClient) -> None:
    assert client.get("/odoo/connection").status_code == 401
    assert client.put("/odoo/connection", json=FORM).status_code == 401


def test_exigen_el_tenant(client: TestClient, auth_headers: dict[str, str]) -> None:
    assert client.get("/odoo/connection", headers=auth_headers).status_code == 400


def test_sin_conexion_guardada(api: TestClient) -> None:
    assert api.get("/odoo/connection").json()["configured"] is False


def test_probar_no_guarda_nada(api: TestClient, migrated_db: Engine) -> None:
    body = api.post("/odoo/connection/test", json=FORM).json()
    assert body["ok"] is True and body["saved"] is False
    assert body["summary"]["version"] == "19.0"
    assert body["summary"]["companies"][0]["name"] == "Empresa Demo"
    assert body["summary"]["modules"]["account"] is True
    with migrated_db.connect() as conn:
        assert conn.execute(text("SELECT count(*) FROM odoo_connections")).scalar_one() == 0


def test_guardar_cifra_la_clave_y_no_la_devuelve(
    api: TestClient, migrated_db: Engine, tenant: str
) -> None:
    response = api.put("/odoo/connection", json=FORM)
    body = response.json()
    assert body["ok"] is True and body["saved"] is True
    assert body["connection"]["url"] == "https://empresa.odoo.example"
    assert body["connection"]["api_key_last4"] == API_KEY[-4:]
    assert body["connection"]["has_api_key"] is True
    assert (body["connection"]["api"], body["connection"]["odoo_version"]) == ("json2", "19.0")
    assert API_KEY not in response.text

    read = api.get("/odoo/connection")
    assert API_KEY not in read.text
    assert read.json()["summary"]["currency"] == "EUR"

    with migrated_db.connect() as conn:
        row = conn.execute(text("SELECT * FROM odoo_connections")).mappings().one()
        dump = conn.execute(
            text("SELECT row_to_json(c)::text FROM odoo_connections c")
        ).scalar_one()
    blob = bytes(row["api_key_encrypted"])
    # Ni en claro ni en hexadecimal: en la base de datos solo está el cifrado.
    assert API_KEY.encode() not in blob
    assert API_KEY not in dump
    assert API_KEY.encode().hex() not in dump
    assert decrypt_api_key(blob, tenant) == API_KEY


def test_no_se_guarda_si_la_prueba_falla(api: TestClient, migrated_db: Engine) -> None:
    body = api.put("/odoo/connection", json={**FORM, "api_key": "clave-equivocada"}).json()
    assert body["ok"] is False and body["saved"] is False
    assert body["error"]["code"] == "credenciales"
    assert body["error"]["hint"]
    with migrated_db.connect() as conn:
        assert conn.execute(text("SELECT count(*) FROM odoo_connections")).scalar_one() == 0


@pytest.mark.parametrize(
    ("url", "code"),
    [
        ("http://empresa.odoo.example", "url_invalida"),
        ("https://localhost", "url_no_permitida"),
        ("https://usuario:clave@empresa.odoo.example", "url_invalida"),
    ],
)
def test_valida_la_url_antes_de_conectar(
    api: TestClient, fake: FakeOdoo, url: str, code: str
) -> None:
    body = api.post("/odoo/connection/test", json={**FORM, "url": url}).json()
    assert body["error"]["code"] == code
    assert fake.requests == []


def test_se_puede_cambiar_un_dato_sin_reescribir_la_clave(api: TestClient) -> None:
    api.put("/odoo/connection", json=FORM)
    body = api.put(
        "/odoo/connection", json={**FORM, "api_key": "", "url": "empresa.odoo.example"}
    ).json()
    assert body["ok"] is True
    assert body["connection"]["api_key_last4"] == API_KEY[-4:]


def test_sin_clave_escrita_ni_guardada(api: TestClient) -> None:
    body = api.post("/odoo/connection/test", json={**FORM, "api_key": ""}).json()
    assert body["error"]["code"] == "falta_clave"


def test_sustituir_la_clave(api: TestClient, fake: FakeOdoo) -> None:
    api.put("/odoo/connection", json=FORM)
    body = api.put(
        "/odoo/connection", json={**FORM, "api_key": "otra-clave-que-odoo-rechaza"}
    ).json()
    # La clave nueva no es válida: se conserva la anterior.
    assert body["ok"] is False
    assert api.get("/odoo/connection").json()["api_key_last4"] == API_KEY[-4:]


def test_borrar_la_clave_conserva_el_resto(api: TestClient, migrated_db: Engine) -> None:
    api.put("/odoo/connection", json=FORM)
    body = api.delete("/odoo/connection/api-key").json()
    assert body["configured"] is True
    assert body["has_api_key"] is False and body["api_key_last4"] is None
    assert body["url"] == "https://empresa.odoo.example"
    with migrated_db.connect() as conn:
        assert (
            conn.execute(text("SELECT api_key_encrypted FROM odoo_connections")).scalar_one()
            is None
        )


def test_volver_a_probar_la_conexion_guardada(api: TestClient, fake: FakeOdoo) -> None:
    assert api.post("/odoo/connection/check").status_code == 404
    api.put("/odoo/connection", json=FORM)
    assert api.post("/odoo/connection/check").json()["ok"] is True

    fake.api_blocked = True
    body = api.post("/odoo/connection/check").json()
    assert body["ok"] is False
    assert body["error"]["code"] == "api_no_disponible"
    saved = api.get("/odoo/connection").json()
    assert saved["last_test_ok"] is False
    assert saved["error"]["code"] == "api_no_disponible"
    assert saved["has_api_key"] is True


def test_cada_tenant_ve_solo_su_conexion(api: TestClient, migrated_db: Engine) -> None:
    api.put("/odoo/connection", json=FORM)
    with migrated_db.begin() as conn:
        other = str(
            conn.execute(
                text("INSERT INTO tenants (slug, name) VALUES ('otro', 'Otro') RETURNING id")
            ).scalar_one()
        )
    assert api.get("/odoo/connection", headers={"X-Tenant-Id": other}).json()["configured"] is False


def test_la_clave_no_aparece_en_los_logs(api: TestClient, caplog: pytest.LogCaptureFixture) -> None:
    with caplog.at_level(logging.DEBUG):
        api.put("/odoo/connection", json=FORM)
        api.put("/odoo/connection", json={**FORM, "database": "otra"})
        api.post("/odoo/connection/check")
    assert caplog.records, "se esperaba algún registro para que la comprobación tenga sentido"
    assert API_KEY not in caplog.text


@pytest.mark.parametrize(
    "change",
    [
        {"url": "https://otro-servidor.example"},
        {"database": "otra-base"},
        {"login": "otro@example.com"},
    ],
)
def test_la_clave_guardada_no_viaja_a_otro_destino(
    api: TestClient, fake: FakeOdoo, migrated_db: Engine, change: dict[str, str]
) -> None:
    """Sin reescribir la clave no se puede probar ni guardar contra otro servidor, base o usuario."""
    api.put("/odoo/connection", json=FORM)
    before = len(fake.requests)
    for call, path in ((api.post, "/odoo/connection/test"), (api.put, "/odoo/connection")):
        body = call(path, json={**FORM, "api_key": "", **change}).json()
        assert body["ok"] is False
        assert body["error"]["code"] == "falta_clave"
    assert len(fake.requests) == before
    with migrated_db.connect() as conn:
        saved = conn.execute(text("SELECT url, database, login FROM odoo_connections")).one()
    assert saved == ("https://empresa.odoo.example", FORM["database"], FORM["login"])


def _copy_rows(engine: Engine, tenant: str) -> tuple[int, int]:
    """Apuntes copiados de Odoo y asignaciones del plan de cuentas del cliente."""
    with engine.connect() as conn:
        lines = conn.execute(
            text("SELECT count(*) FROM raw.account_move_line WHERE tenant_id = :t"), {"t": tenant}
        ).scalar_one()
        mapped = conn.execute(
            text("SELECT count(*) FROM account_lines WHERE tenant_id = :t"), {"t": tenant}
        ).scalar_one()
    return int(lines), int(mapped)


def _old_copy(engine: Engine, tenant: str) -> None:
    """Una copia del Odoo anterior: un apunte y la cuenta asignada a una línea a mano."""
    with engine.begin() as conn:
        conn.execute(
            text(
                "INSERT INTO raw.account_move_line (tenant_id, odoo_id, move_id, account_id,"
                " company_id, date, balance) VALUES (:t, 1, 1, 524, 1, '2026-01-10', -100)"
            ),
            {"t": tenant},
        )
        conn.execute(
            text(
                "INSERT INTO account_lines (tenant_id, cuenta_id, linea, origen)"
                " VALUES (:t, 524, 'otros_ingresos', 'manual')"
            ),
            {"t": tenant},
        )


def test_el_mismo_odoo_escrito_de_otra_forma_conserva_la_copia(
    api: TestClient, migrated_db: Engine, tenant: str
) -> None:
    api.put("/odoo/connection", json=FORM)
    _old_copy(migrated_db, tenant)
    body = api.put(
        "/odoo/connection", json={**FORM, "api_key": "", "url": "EMPRESA.odoo.example"}
    ).json()
    assert body["ok"] is True and body["copia_borrada"] is False
    assert _copy_rows(migrated_db, tenant) == (1, 1)


def test_cambiar_a_otro_odoo_borra_la_copia_del_anterior(
    api: TestClient, migrated_db: Engine, tenant: str
) -> None:
    """Los identificadores de dos Odoo coinciden por casualidad: mezclarlos da cifras falsas."""
    api.put("/odoo/connection", json=FORM)
    _old_copy(migrated_db, tenant)
    body = api.put("/odoo/connection", json={**FORM, "url": "https://otra.odoo.example"}).json()
    assert body["ok"] is True and body["copia_borrada"] is True
    assert _copy_rows(migrated_db, tenant) == (0, 0)
    # Lo propio del cliente se queda: la conexión nueva y el propio cliente.
    assert body["connection"]["url"].startswith("https://otra.odoo.example")


def test_cambiar_de_base_de_datos_tambien_es_otro_odoo(
    api: TestClient, migrated_db: Engine, tenant: str
) -> None:
    api.put("/odoo/connection", json=FORM)
    _old_copy(migrated_db, tenant)
    body = api.put("/odoo/connection", json={**FORM, "database": "otra"}).json()
    # El Odoo simulado solo conoce su base: la prueba falla y no se toca nada.
    if body["ok"]:
        assert body["copia_borrada"] is True and _copy_rows(migrated_db, tenant) == (0, 0)
    else:
        assert _copy_rows(migrated_db, tenant) == (1, 1)
