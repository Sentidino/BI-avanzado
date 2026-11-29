"""Presupuesto teórico de los proyectos (PRO-3): derivado de Odoo, propio con versiones y avisos."""

from decimal import Decimal
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import Engine

from tests.support.crm import insert
from tests.test_proyectos_economia import _data

D = Decimal


@pytest.fixture
def data(db: tuple[Engine, str]) -> tuple[Engine, str]:
    engine, tenant = db
    _data(engine, tenant)
    # Tres tareas del proyecto 1 con 16 + 20 + 4 horas asignadas (y una archivada, que no cuenta).
    for odoo_id, hours, active in (
        (1, "16", True),
        (2, "20", True),
        (3, "4", True),
        (4, "30", False),
    ):
        insert(
            engine, "raw.project_task", tenant_id=tenant, odoo_id=odoo_id, project_id=1,
            allocated_hours=D(hours), active=active,
        )  # fmt: skip
    return engine, tenant


def _url(key: str) -> str:
    return f"/proyectos/{key}/presupuesto"


def _get(client: TestClient, headers: dict[str, str], tenant: str, key: str, **kw: Any) -> Any:
    return client.get(_url(key), params=kw, headers={**headers, "X-Tenant-Id": tenant})


def _put(
    client: TestClient, headers: dict[str, str], tenant: str, key: str, body: Any, **kw: Any
) -> Any:
    return client.put(_url(key), json=body, params=kw, headers={**headers, "X-Tenant-Id": tenant})


def test_derivado_de_odoo_con_importes_a_mano(
    client: TestClient, auth_headers: dict[str, str], data: tuple[Engine, str]
) -> None:
    body = _get(client, auth_headers, data[1], "p-1").json()
    derived = body["derivado"]
    # Ingresos: pedido 1 entero (8.000) y la línea del proyecto del pedido 2 (4.000). El borrador no cuenta.
    assert derived["ingresos"] == "12000.00"
    # Personal: 40 h asignadas (la tarea archivada no cuenta) por 30 €/h (780 € / 26 h de partes).
    assert derived["horas"] == "40.00"
    assert derived["personal"] == "1200.00"
    # Compras: P1 2.000 al 50 % y P2 700 al 100 %, el total del pedido (no solo lo pendiente).
    assert derived["compras"] == "1700.00"
    assert derived["otros"] is None
    assert derived["costes"] == "2900.00"
    assert derived["margen"] == "9100.00"
    assert derived["margen_pct"] == "75.83"
    # Falta «otros»: el margen es parcial y se dice.
    assert derived["completo"] is False and derived["faltan"] == ["otros"]
    assert body["vigente"]["fuente"] == "derivado"
    assert body["versiones"] == []


def test_presupuesto_propio_con_versiones(
    client: TestClient, auth_headers: dict[str, str], data: tuple[Engine, str]
) -> None:
    tenant = data[1]
    first = _put(
        client, auth_headers, tenant, "p-1",
        {"ingresos": "15000", "personal": "3000", "compras": "2000", "otros": "500.50",
         "horas": "100", "motivo": "Alta del presupuesto"},
    )  # fmt: skip
    assert first.status_code == 200, first.text
    effective = first.json()["vigente"]
    assert effective["fuente"] == "propio"
    assert (effective["costes"], effective["margen"], effective["margen_pct"]) == (
        "5500.50", "9499.50", "63.33",
    )  # fmt: skip
    assert effective["completo"] is True and effective["horas"] == "100.00"
    second = _put(client, auth_headers, tenant, "p-1", {"ingresos": "16000", "motivo": "Amplía"})
    versions = second.json()["versiones"]
    # Una versión nueva no pisa la anterior; vale la última.
    assert [v["version"] for v in versions] == [2, 1]
    assert versions[1]["ingresos"] == "15000.00" and versions[1]["otros"] == "500.50"
    assert second.json()["vigente"]["ingresos"] == "16000.00"
    # El derivado sigue disponible para compararlo.
    assert second.json()["derivado"]["ingresos"] == "12000.00"


def test_sin_datos_no_se_inventa_nada(
    client: TestClient, auth_headers: dict[str, str], data: tuple[Engine, str]
) -> None:
    body = _get(client, auth_headers, data[1], "p-2").json()
    assert body["vigente"]["fuente"] == "ninguno"
    assert body["derivado"]["ingresos"] is None and body["derivado"]["margen"] is None
    assert body["derivado"]["completo"] is False
    account_only = _get(client, auth_headers, data[1], "c-9").json()
    assert any("sin proyecto de Odoo" in n for n in account_only["derivado"]["notas"])


def test_validacion_ambito_y_aislamiento(
    client: TestClient, auth_headers: dict[str, str], data: tuple[Engine, str]
) -> None:
    tenant = data[1]
    assert _put(client, auth_headers, tenant, "p-1", {"ingresos": "-5"}).status_code == 422
    assert _put(client, auth_headers, tenant, "p-1", {"ingresos": "1e3"}).status_code == 422
    assert _put(client, auth_headers, tenant, "p-1", {"user_id": "no-es-uuid"}).status_code == 422
    assert _put(client, auth_headers, tenant, "p-999", {}).status_code == 404
    # Un responsable no ve ni cambia el presupuesto de un proyecto ajeno.
    assert _get(client, auth_headers, tenant, "p-1", responsable=8).status_code == 404
    assert _put(client, auth_headers, tenant, "p-1", {}, responsable=8).status_code == 404
    other = "00000000-0000-0000-0000-00000000beef"
    assert _get(client, auth_headers, other, "p-1").status_code == 404
    assert _put(client, auth_headers, other, "p-1", {}).status_code == 404
