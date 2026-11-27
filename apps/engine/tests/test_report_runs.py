"""Registro de ejecuciones de informe (07b): solo crece y no repite la misma salida."""

import json
from collections.abc import Mapping
from typing import Any

import pytest
from sqlalchemy import Engine, text
from sqlalchemy.exc import DBAPIError, IntegrityError

HASH = "a" * 64
SCOPE: Mapping[str, Any] = {
    "periodo": {"desde": "2026-01-01", "hasta": "2026-12-31"},
    "empresa": None,
}


def add(
    engine: Engine, tenant: str, *, huella: str = HASH, scope: Mapping[str, Any] = SCOPE
) -> None:
    with engine.begin() as conn:
        conn.execute(
            text(
                "INSERT INTO report_runs (tenant_id, report_slug, plantilla, alcance, corte, "
                "version_reglas, huella) VALUES (:t, 'cierre-mensual', 'cierre-mensual', "
                "CAST(:a AS jsonb), '2026-10-31', '2026-11-29.1', :h)"
            ),
            {"t": tenant, "a": json.dumps(scope), "h": huella},
        )


def test_una_ejecucion_registrada_no_se_modifica(db: tuple[Engine, str]) -> None:
    engine, tenant = db
    add(engine, tenant)
    with pytest.raises(DBAPIError, match="solo crece"), engine.begin() as conn:
        conn.execute(text("UPDATE report_runs SET huella = :h"), {"h": "b" * 64})


def test_la_misma_salida_con_el_mismo_alcance_no_repite_fila(db: tuple[Engine, str]) -> None:
    engine, tenant = db
    add(engine, tenant)
    with pytest.raises(IntegrityError):
        add(engine, tenant)
    # Otro alcance, o otra salida, sí es otra ejecución.
    add(engine, tenant, scope={**SCOPE, "empresa": 2})
    add(engine, tenant, huella="c" * 64)
    with engine.begin() as conn:
        assert conn.execute(text("SELECT count(*) FROM report_runs")).scalar_one() == 3


def test_la_huella_tiene_que_ser_un_sha256(db: tuple[Engine, str]) -> None:
    engine, tenant = db
    with pytest.raises(IntegrityError):
        add(engine, tenant, huella="corta")
