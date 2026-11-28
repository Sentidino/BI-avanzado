"""Elementos fijados en «Mi dashboard» (DASH-1): referencias únicas por usuario y borrado en cascada."""

import pytest
from sqlalchemy import Engine, text
from sqlalchemy.exc import IntegrityError


def make_user(engine: Engine, tenant: str, email: str) -> str:
    with engine.begin() as conn:
        return str(
            conn.execute(
                text(
                    "INSERT INTO users (tenant_id, email, name, password_hash, role) "
                    "VALUES (:t, :e, 'Ana', 'x', 'lector') RETURNING id"
                ),
                {"t": tenant, "e": email},
            ).scalar_one()
        )


def pin(
    engine: Engine, tenant: str, user: str, slug: str = "resumen", element: str = "kpis"
) -> None:
    with engine.begin() as conn:
        conn.execute(
            text(
                "INSERT INTO dashboard_pins (tenant_id, user_id, report_slug, element_id) "
                "VALUES (:t, :u, :s, :e)"
            ),
            {"t": tenant, "u": user, "s": slug, "e": element},
        )


def count(engine: Engine) -> int:
    with engine.begin() as conn:
        return int(conn.execute(text("SELECT count(*) FROM dashboard_pins")).scalar_one())


def test_un_elemento_se_fija_una_sola_vez_por_usuario(db: tuple[Engine, str]) -> None:
    engine, tenant = db
    ana = make_user(engine, tenant, "ana@e2e.es")
    pin(engine, tenant, ana)
    with pytest.raises(IntegrityError):
        pin(engine, tenant, ana)
    # Otro elemento, otro informe u otro usuario sí.
    pin(engine, tenant, ana, element="grafica")
    pin(engine, tenant, ana, slug="ventas")
    pin(engine, tenant, make_user(engine, tenant, "luis@e2e.es"))
    assert count(engine) == 4


def test_al_borrar_el_usuario_o_el_cliente_se_borran_sus_elementos(db: tuple[Engine, str]) -> None:
    engine, tenant = db
    ana = make_user(engine, tenant, "ana@e2e.es")
    luis = make_user(engine, tenant, "luis@e2e.es")
    pin(engine, tenant, ana)
    pin(engine, tenant, luis)
    with engine.begin() as conn:
        conn.execute(text("DELETE FROM users WHERE id = :u"), {"u": ana})
    assert count(engine) == 1
    with engine.begin() as conn:
        conn.execute(text("DELETE FROM tenants WHERE id = :t"), {"t": tenant})
    assert count(engine) == 0
