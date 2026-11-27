"""Ficha del cliente (CLI-2): las métricas que usa tienen que admitir el filtro de cliente."""

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import Engine

# Lo que enseña la ficha con el filtro de cliente (apps/web/src/app/(app)/clientes/[id]).
FICHA_METRICS = ["facturacion", "num_facturas", "ticket_medio", "pendiente_cobro"]


def test_las_metricas_de_la_ficha_admiten_el_filtro_de_cliente(
    db: tuple[Engine, str], client: TestClient, auth_headers: dict[str, str]
) -> None:
    _, tenant = db
    response = client.get("/catalog", headers={**auth_headers, "X-Tenant-Id": tenant})
    assert response.status_code == 200, response.text
    filters = {m["id"]: m["filtros"] for m in response.json()["metricas"]}
    for metric in FICHA_METRICS:
        assert metric in filters, metric
        assert "cliente" in filters[metric], f"{metric} no admite el filtro de cliente"


@pytest.mark.parametrize("metric", ["pendiente_cobro"])
def test_la_foto_de_hoy_no_admite_comparacion(
    db: tuple[Engine, str], client: TestClient, auth_headers: dict[str, str], metric: str
) -> None:
    _, tenant = db
    response = client.get("/catalog", headers={**auth_headers, "X-Tenant-Id": tenant})
    info = {m["id"]: m for m in response.json()["metricas"]}[metric]
    assert info["foto_actual"] is True
