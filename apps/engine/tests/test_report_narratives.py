"""Narrativas de informe (07c): la tabla guarda lo verificado y exige una huella SHA-256."""

import json

import pytest
from sqlalchemy import Engine, text
from sqlalchemy.exc import IntegrityError


def add(engine: Engine, tenant: str, huella: str = "a" * 64) -> None:
    with engine.begin() as conn:
        conn.execute(
            text(
                "INSERT INTO report_narratives (tenant_id, report_slug, alcance, corte, "
                "huella_datos, contenido, model) VALUES (:t, 'auditoria-integral', "
                "CAST(:a AS jsonb), '2026-10-31', :h, CAST(:c AS jsonb), 'modelo')"
            ),
            {"t": tenant, "a": json.dumps({"empresa": None}), "h": huella, "c": json.dumps({})},
        )


def test_guarda_varias_narrativas_del_mismo_informe(db: tuple[Engine, str]) -> None:
    engine, tenant = db
    add(engine, tenant)
    add(engine, tenant)  # volver a redactarla con los mismos datos es otra fila
    with engine.begin() as conn:
        assert conn.execute(text("SELECT count(*) FROM report_narratives")).scalar_one() == 2


def test_la_huella_de_los_datos_tiene_que_ser_un_sha256(db: tuple[Engine, str]) -> None:
    engine, tenant = db
    with pytest.raises(IntegrityError):
        add(engine, tenant, huella="corta")


def test_al_borrar_el_cliente_se_borran_sus_narrativas(db: tuple[Engine, str]) -> None:
    engine, tenant = db
    add(engine, tenant)
    with engine.begin() as conn:
        conn.execute(text("DELETE FROM tenants WHERE id = :t"), {"t": tenant})
        assert conn.execute(text("SELECT count(*) FROM report_narratives")).scalar_one() == 0
