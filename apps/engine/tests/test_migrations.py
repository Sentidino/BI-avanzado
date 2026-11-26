from decimal import Decimal
from typing import Any

import pytest
from alembic import command
from alembic.autogenerate import compare_metadata
from alembic.migration import MigrationContext
from fastapi.testclient import TestClient
from sqlalchemy import Engine, inspect, text
from sqlalchemy.exc import IntegrityError

from engine.migrate import alembic_config
from engine.models import ROLES, Base


def test_la_migracion_crea_las_tablas(migrated_db: Engine) -> None:
    tables = set(inspect(migrated_db).get_table_names())
    assert {"tenants", "users", "audit_log", "alembic_version"} <= tables


def test_modelos_y_migraciones_coinciden(migrated_db: Engine) -> None:
    with migrated_db.connect() as conn:
        context = MigrationContext.configure(
            conn,
            opts={
                "include_schemas": True,
                "include_name": lambda name, type_, _parents: (
                    name in (None, "raw") if type_ == "schema" else True
                ),
            },
        )
        diff = compare_metadata(context, Base.metadata)
    assert diff == []


def test_la_migracion_se_puede_deshacer(migrated_db: Engine) -> None:
    command.downgrade(alembic_config(), "base")
    inspector = inspect(migrated_db)
    assert set(inspector.get_table_names()) == {"alembic_version"}
    assert {"raw", "mart"}.isdisjoint(inspector.get_schema_names())


def test_todas_las_tablas_de_datos_llevan_tenant_id(migrated_db: Engine) -> None:
    inspector = inspect(migrated_db)
    checked = 0
    for schema in ("public", "raw"):
        for table in inspector.get_table_names(schema=schema):
            # rate_limits no guarda datos de cliente: contadores con la clave en hash.
            if table in {"tenants", "alembic_version", "rate_limits"}:
                continue
            columns = {column["name"] for column in inspector.get_columns(table, schema=schema)}
            assert "tenant_id" in columns, f"{schema}.{table} no tiene tenant_id"
            checked += 1
    assert checked >= 25
    for view in inspector.get_materialized_view_names(schema="mart"):
        columns = {column["name"] for column in inspector.get_columns(view, schema="mart")}
        assert "tenant_id" in columns, f"mart.{view} no tiene tenant_id"


def test_el_dinero_nunca_es_coma_flotante(migrated_db: Engine) -> None:
    with migrated_db.connect() as conn:
        floats = (
            conn.execute(
                text(
                    "SELECT table_schema || '.' || table_name || '.' || column_name "
                    "FROM information_schema.columns "
                    "WHERE table_schema IN ('public', 'raw', 'mart') "
                    "AND data_type IN ('real', 'double precision')"
                )
            )
            .scalars()
            .all()
        )
        # Las vistas materializadas no aparecen en information_schema: se miran aparte.
        mart_floats = (
            conn.execute(
                text(
                    "SELECT c.relname || '.' || a.attname FROM pg_attribute a "
                    "JOIN pg_class c ON c.oid = a.attrelid "
                    "JOIN pg_namespace n ON n.oid = c.relnamespace "
                    "WHERE n.nspname = 'mart' AND a.attnum > 0 "
                    "AND a.atttypid IN ('float4'::regtype, 'float8'::regtype)"
                )
            )
            .scalars()
            .all()
        )
    assert floats == []
    assert mart_floats == []


def _tenant(conn) -> str:  # type: ignore[no-untyped-def]
    return str(
        conn.execute(
            text("INSERT INTO tenants (slug, name) VALUES ('demo', 'Demo') RETURNING id")
        ).scalar_one()
    )


def _user(conn, tenant_id: str, email: str, role: str) -> None:  # type: ignore[no-untyped-def]
    conn.execute(
        text(
            "INSERT INTO users (tenant_id, email, name, password_hash, role) "
            "VALUES (:t, :e, 'Nombre', 'hash', :r)"
        ),
        {"t": tenant_id, "e": email, "r": role},
    )


def test_los_tres_roles_son_validos_y_el_resto_no(migrated_db: Engine) -> None:
    with migrated_db.begin() as conn:
        tenant_id = _tenant(conn)
        for index, role in enumerate(ROLES):
            _user(conn, tenant_id, f"u{index}@example.com", role)
    with pytest.raises(IntegrityError), migrated_db.begin() as conn:
        _user(conn, tenant_id, "otro@example.com", "superusuario")


def test_el_email_es_unico_sin_distinguir_mayusculas(migrated_db: Engine) -> None:
    with migrated_db.begin() as conn:
        tenant_id = _tenant(conn)
        _user(conn, tenant_id, "ana@example.com", "lector")
    with pytest.raises(IntegrityError), migrated_db.begin() as conn:
        _user(conn, tenant_id, "ANA@example.com", "lector")


def test_valores_por_defecto_del_tenant(migrated_db: Engine) -> None:
    with migrated_db.begin() as conn:
        tenant_id = _tenant(conn)
        row = conn.execute(
            text("SELECT currency, fiscal_year_start_month FROM tenants WHERE id = :t"),
            {"t": tenant_id},
        ).one()
    assert row.currency == "EUR"
    assert row.fiscal_year_start_month == 1


def test_la_0020_repara_una_0017_que_no_llego_a_aplicarse(migrated_db: Engine) -> None:
    """Lo que pasó en producción: otra migración 0017 marcó la base sin crear las tablas."""
    config = alembic_config()
    command.downgrade(config, "0016")
    command.stamp(config, "0017")
    command.upgrade(config, "head")
    tables = set(inspect(migrated_db).get_table_names())
    assert {"sales_targets", "pipeline_snapshots", "crm_alerts"} <= tables
    # En una base sana no hace nada: volver a pasar por la 0020 no falla.
    command.downgrade(config, "0019")
    command.upgrade(config, "head")


def test_tras_migrar_todas_las_vistas_de_mart_estan_pobladas(migrated_db: Engine) -> None:
    from engine.sync.mart import MART_VIEWS

    with migrated_db.connect() as conn:
        rows = conn.execute(
            text("SELECT matviewname, ispopulated FROM pg_matviews WHERE schemaname = 'mart'")
        ).all()
    assert {row.matviewname for row in rows} == set(MART_VIEWS)
    assert [row.matviewname for row in rows if not row.ispopulated] == []


def test_sin_sincronizar_las_consultas_devuelven_vacio_y_no_500(
    migrated_db: Engine, client: TestClient, auth_headers: dict[str, str]
) -> None:
    """Instalación recién hecha: el Resumen pide cifras antes de la primera sincronización."""
    from engine.metrics.catalog import get_catalog

    with migrated_db.begin() as conn:
        tenant_id = _tenant(conn)
    client.headers.update({**auth_headers, "X-Tenant-Id": tenant_id})
    period = {"desde": "2026-01-01", "hasta": "2026-03-31"}

    assert client.get("/reports/companies").json() == []
    metrics = sorted(get_catalog().metricas)
    bodies: list[dict[str, Any]] = [
        {"metricas": metrics[start : start + 25]} for start in range(0, len(metrics), 25)
    ]
    # Evolución mensual, como la gráfica del Resumen (las fotos del momento no la admiten).
    bodies.append({"metricas": ["ingresos", "tesoreria"], "granularidad": "mes"})
    for body in bodies:
        response = client.post("/query", json={**body, "periodo": period})
        assert response.status_code == 200, response.text
        for row in response.json()["filas"]:
            for metric, value in row["valores"].items():
                assert value is None or Decimal(value) == 0, (metric, value)
    by_company = client.post(
        "/query", json={"metricas": ["ingresos"], "periodo": period, "dimensiones": ["empresa"]}
    )
    assert by_company.status_code == 200, by_company.text
    assert by_company.json()["filas"] == []


def test_el_rol_asesoria_se_admite_y_los_desconocidos_no(db: tuple[Engine, str]) -> None:
    engine, tenant = db
    insert_user = text(
        "INSERT INTO users (tenant_id, email, name, password_hash, role) "
        "VALUES (:t, :e, 'Prueba', 'x', :r)"
    )
    with engine.begin() as conn:
        conn.execute(insert_user, {"t": tenant, "e": "asesoria@prueba.es", "r": "asesoria"})
    with pytest.raises(IntegrityError), engine.begin() as conn:
        conn.execute(insert_user, {"t": tenant, "e": "otro@prueba.es", "r": "superusuario"})


def test_la_0038_copia_el_ajuste_fiscal_a_cada_empresa(db: tuple[Engine, str]) -> None:
    engine, tenant = db
    config = alembic_config()
    command.downgrade(config, "0037")
    with engine.begin() as conn:
        conn.execute(
            text(
                "INSERT INTO raw.res_company (tenant_id, odoo_id, name) "
                "VALUES (:t, 1, 'Uno'), (:t, 2, 'Dos')"
            ),
            {"t": tenant},
        )
        conn.execute(
            text(
                "INSERT INTO tax_settings (tenant_id, territorio, criterio_caja) "
                "VALUES (:t, 'navarra', false)"
            ),
            {"t": tenant},
        )
    command.upgrade(config, "head")
    with engine.connect() as conn:
        rows = conn.execute(
            text(
                "SELECT empresa_id, vigente_desde::text, territorio, criterio_caja, sii "
                "FROM tax_profiles WHERE tenant_id = :t ORDER BY empresa_id"
            ),
            {"t": tenant},
        ).all()
    assert [tuple(r) for r in rows] == [
        (1, "1900-01-01", "navarra", False, None),
        (2, "1900-01-01", "navarra", False, None),
    ]
    assert "tax_settings" not in inspect(engine).get_table_names()
    # Deshacerla devuelve un ajuste por cliente.
    command.downgrade(config, "0037")
    with engine.connect() as conn:
        assert conn.execute(text("SELECT territorio FROM tax_settings")).scalar_one() == "navarra"
    command.upgrade(config, "head")


def test_la_0040_relee_los_apuntes_para_rellenar_los_impuestos(db: tuple[Engine, str]) -> None:
    engine, tenant = db
    config = alembic_config()
    command.downgrade(config, "0039")
    with engine.begin() as conn:
        conn.execute(
            text(
                "INSERT INTO sync_state (tenant_id, model, status, cursor_write_date, "
                "null_dates_done, initial_load_done) VALUES "
                "(:t, 'account.move.line', 'al_dia', now(), true, true), "
                "(:t, 'account.move', 'al_dia', now(), true, true)"
            ),
            {"t": tenant},
        )
    command.upgrade(config, "head")
    with engine.connect() as conn:
        rows = {
            r[0]: (r[1], r[2])
            for r in conn.execute(
                text(
                    "SELECT model, cursor_write_date IS NULL, null_dates_done FROM sync_state "
                    "WHERE tenant_id = :t"
                ),
                {"t": tenant},
            )
        }
    # Solo los apuntes vuelven a leerse enteros; los asientos conservan su cursor.
    assert rows == {"account.move.line": (True, False), "account.move": (False, True)}
