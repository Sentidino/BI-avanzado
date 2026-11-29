"""Exportar y borrar los datos de un cliente, y registro de errores sin datos."""

import uuid
from collections.abc import Iterator

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import Engine, text

from engine.tenant_data import DELETE_SCHEMAS, tenant_tables
from tests.support.ledger import load_ledger


@pytest.fixture
def two_tenants(migrated_db: Engine) -> Iterator[tuple[Engine, str, str]]:
    """Dos clientes con contabilidad, usuarios, informes y auditoría."""
    ids = []
    with migrated_db.begin() as conn:
        for slug, name in (("uno", "Cliente Uno, S.L."), ("dos", "Cliente Dos, S.A.")):
            tenant = str(
                conn.execute(
                    text("INSERT INTO tenants (slug, name) VALUES (:s, :n) RETURNING id"),
                    {"s": slug, "n": name},
                ).scalar_one()
            )
            user = conn.execute(
                text(
                    "INSERT INTO users (tenant_id, email, name, password_hash, role) "
                    "VALUES (:t, :e, 'Ana', '$2b$12$hash-secreto', 'cliente_admin') RETURNING id"
                ),
                {"t": tenant, "e": f"ana@{slug}.es"},
            ).scalar_one()
            conn.execute(
                text(
                    "INSERT INTO audit_log (tenant_id, user_id, action) "
                    "VALUES (:t, :u, 'login.correcto')"
                ),
                {"t": tenant, "u": user},
            )
            conn.execute(
                text(
                    "INSERT INTO odoo_connections (tenant_id, url, database, login, "
                    "api_key_encrypted, api_key_last4) "
                    "VALUES (:t, 'https://x.example', 'db', 'bi@x.es', 'cifrado', 'abcd')"
                ),
                {"t": tenant},
            )
            ids.append(tenant)
    for tenant in ids:
        load_ledger(migrated_db, tenant)
    yield migrated_db, ids[0], ids[1]


def counts(engine: Engine, tenant: str) -> dict[str, int]:
    from sqlalchemy.orm import Session

    with Session(engine) as db:
        tables = tenant_tables(db, DELETE_SCHEMAS)
        result = {
            f"{schema}.{table}": int(
                db.execute(
                    # Nombres sacados del catálogo de la propia base de datos.
                    text(f'SELECT count(*) FROM {schema}."{table}" WHERE tenant_id = :t'),  # noqa: S608
                    {"t": tenant},
                ).scalar_one()
            )
            for schema, table in tables
        }
        for (view,) in db.execute(
            text("SELECT matviewname FROM pg_matviews WHERE schemaname = 'mart'")
        ).all():
            result[f"mart.{view}"] = int(
                db.execute(
                    text(f"SELECT count(*) FROM mart.{view} WHERE tenant_id = :t"),  # noqa: S608
                    {"t": tenant},
                ).scalar_one()
            )
    return result


def api(client: TestClient, auth_headers: dict[str, str], tenant: str) -> TestClient:
    client.headers.update({**auth_headers, "X-Tenant-Id": tenant})
    return client


def test_la_exportacion_incluye_lo_propio_y_ningun_secreto(
    two_tenants: tuple[Engine, str, str], client: TestClient, auth_headers: dict[str, str]
) -> None:
    _, uno, _ = two_tenants
    body = api(client, auth_headers, uno).get("/tenant/export").json()
    assert body["cliente"] == "Cliente Uno, S.L."
    tables = body["tablas"]
    assert [u["email"] for u in tables["users"]] == ["ana@uno.es"]
    assert tables["audit_log"][0]["action"] == "login.correcto"
    assert tables["odoo_connections"][0]["api_key_last4"] == "abcd"
    # Ni contraseñas ni claves (solo se dice que se han omitido), ni datos del otro cliente.
    assert "password_hash" not in tables["users"][0]
    assert "api_key_encrypted" not in tables["odoo_connections"][0]
    dump = str(body["tablas"])
    for secret in ("hash-secreto", "cifrado", "dos.es", "Cliente Dos"):
        assert secret not in dump
    assert body["omitido"]["secretos"]["users"] == ["password_hash"]
    # La copia de Odoo no viaja en la exportación.
    assert not any(name.startswith(("raw", "account_move")) for name in tables)
    assert "copia_de_odoo" in body["omitido"]


def test_borrar_exige_el_nombre_exacto(
    two_tenants: tuple[Engine, str, str], client: TestClient, auth_headers: dict[str, str]
) -> None:
    engine, uno, _ = two_tenants
    before = counts(engine, uno)
    response = api(client, auth_headers, uno).post(
        "/tenant/delete", json={"confirmacion": "Cliente Uno"}
    )
    assert response.status_code == 422
    assert counts(engine, uno) == before


def test_borrar_un_cliente_no_deja_nada_y_no_toca_al_otro(
    two_tenants: tuple[Engine, str, str], client: TestClient, auth_headers: dict[str, str]
) -> None:
    engine, uno, dos = two_tenants
    before_uno, before_dos = counts(engine, uno), counts(engine, dos)
    assert before_uno["raw.account_move_line"] > 0
    assert before_uno["mart.fact_asientos"] > 0
    assert before_uno["public.users"] == 1

    body = (
        api(client, auth_headers, uno)
        .post("/tenant/delete", json={"confirmacion": "Cliente Uno, S.L."})
        .json()
    )
    assert body["borrado"] is True
    assert body["filas"]["raw.account_move_line"] == before_uno["raw.account_move_line"]

    assert all(value == 0 for value in counts(engine, uno).values()), counts(engine, uno)
    assert counts(engine, dos) == before_dos
    with engine.connect() as conn:
        assert (
            conn.execute(
                text("SELECT count(*) FROM tenants WHERE id = :t"), {"t": uno}
            ).scalar_one()
            == 0
        )


def test_la_lista_de_datos_copiados_de_odoo(
    client: TestClient, auth_headers: dict[str, str]
) -> None:
    models = client.get("/odoo/models", headers=auth_headers).json()
    names = {m["modelo"] for m in models}
    assert {"account.move.line", "res.partner", "crm.lead"} <= names
    partner = next(m for m in models if m["modelo"] == "res.partner")
    assert any(f["campo"] == "vat" for f in partner["campos"])
    assert client.get("/odoo/models").status_code == 401


def test_un_error_no_previsto_se_registra_sin_datos(
    two_tenants: tuple[Engine, str, str],
    client: TestClient,
    auth_headers: dict[str, str],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    engine, uno, _ = two_tenants
    from engine.routers import tenant as tenant_router

    def boom(*_args: object) -> None:
        raise RuntimeError("dato privado: Cliente Uno debe 1.234,56 €")

    monkeypatch.setattr(tenant_router, "export_tenant", boom)
    safe = TestClient(client.app, raise_server_exceptions=False)
    response = safe.get("/tenant/export", headers={**auth_headers, "X-Tenant-Id": uno})
    assert response.status_code == 500
    assert "privado" not in response.text
    with engine.connect() as conn:
        row = conn.execute(text("SELECT tenant_id, source, kind, place FROM error_log")).one()
    assert (str(row[0]), row[1], row[2], row[3]) == (
        uno,
        "motor",
        "RuntimeError",
        "GET /tenant/export",
    )
    # Una cabecera de cliente inventada no rompe el registro.
    safe.get("/tenant/export", headers={**auth_headers, "X-Tenant-Id": str(uuid.uuid4())})


# Tablas de public que no son de ningún cliente, con el motivo.
SIN_CLIENTE = {
    "tenants": "es el propio cliente; se borra al final",
    "alembic_version": "versión del esquema",
    "rate_limits": "contador por ventana con clave hash (correo/IP cifrados): sin datos de cliente",
}


def test_toda_tabla_de_public_es_de_un_cliente_o_esta_justificada(migrated_db: Engine) -> None:
    """Una tabla nueva sin `tenant_id` se quedaría fuera de la exportación y del borrado."""
    with migrated_db.connect() as conn:
        tables = {
            str(row[0])
            for row in conn.execute(
                text(
                    "SELECT table_name FROM information_schema.tables "
                    "WHERE table_schema = 'public' AND table_type = 'BASE TABLE'"
                )
            )
        }
    with_tenant = {table for schema, table in tenant_tables_of(migrated_db) if schema == "public"}
    assert tables - with_tenant == set(SIN_CLIENTE)
    # Las de BI+ más recientes entran por descubrimiento, sin lista que mantener.
    assert {
        "report_runs",
        "report_narratives",
        "dashboard_pins",
        "audit_findings",
        "improvement_actions",
        "scenario_bases",
    } <= with_tenant


def tenant_tables_of(engine: Engine) -> list[tuple[str, str]]:
    from sqlalchemy.orm import Session

    with Session(engine) as db:
        return tenant_tables(db, DELETE_SCHEMAS)


def test_borrar_la_copia_de_odoo_exige_confirmacion_y_conserva_lo_propio(
    two_tenants: tuple[Engine, str, str], client: TestClient, auth_headers: dict[str, str]
) -> None:
    engine, uno, dos = two_tenants
    before_uno, before_dos = counts(engine, uno), counts(engine, dos)
    assert before_uno["raw.account_move_line"] > 0 and before_uno["mart.fact_asientos"] > 0
    cl = api(client, auth_headers, uno)
    assert cl.post("/tenant/odoo-copy/reset", json={"confirmacion": "si"}).status_code == 422
    assert counts(engine, uno) == before_uno

    body = cl.post("/tenant/odoo-copy/reset", json={"confirmacion": "borrar"}).json()
    assert body["borrado"] is True and body["total"] > 0
    after = counts(engine, uno)
    # Toda la copia de Odoo y el modelo analítico, a cero.
    # El calendario (dim_fecha) es del cliente, no una copia de Odoo: se queda.
    copied = [k for k in after if k.startswith(("raw.", "mart.")) and k != "mart.dim_fecha"]
    left = {k: after[k] for k in copied if after[k]}
    assert left == {}, left
    assert after["public.account_lines"] == 0
    # Usuarios, conexión y registro de actividad, intactos; el cliente sigue existiendo.
    for key in ("public.users", "public.odoo_connections", "public.audit_log"):
        assert after[key] == before_uno[key], key
    # El otro cliente, ni tocado.
    assert counts(engine, dos) == before_dos
