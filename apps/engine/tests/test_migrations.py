import pytest
from alembic import command
from alembic.autogenerate import compare_metadata
from alembic.migration import MigrationContext
from sqlalchemy import Engine, inspect, text
from sqlalchemy.exc import IntegrityError

from engine.migrate import alembic_config
from engine.models import ROLES, Base


def test_la_migracion_crea_las_tablas(migrated_db: Engine) -> None:
    tables = set(inspect(migrated_db).get_table_names())
    assert {"tenants", "users", "audit_log", "alembic_version"} <= tables


def test_modelos_y_migraciones_coinciden(migrated_db: Engine) -> None:
    with migrated_db.connect() as conn:
        diff = compare_metadata(MigrationContext.configure(conn), Base.metadata)
    assert diff == []


def test_la_migracion_se_puede_deshacer(migrated_db: Engine) -> None:
    command.downgrade(alembic_config(), "base")
    assert set(inspect(migrated_db).get_table_names()) == {"alembic_version"}


def test_todas_las_tablas_de_datos_llevan_tenant_id(migrated_db: Engine) -> None:
    inspector = inspect(migrated_db)
    for table in inspector.get_table_names():
        if table in {"tenants", "alembic_version"}:
            continue
        columns = {column["name"] for column in inspector.get_columns(table)}
        assert "tenant_id" in columns, f"{table} no tiene tenant_id"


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
