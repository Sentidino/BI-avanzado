"""Métricas a medida: fórmulas y métricas filtradas, contra el libro de pruebas."""

import json
from decimal import Decimal
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import Engine, text

D = Decimal
JAN = {"desde": "2026-01-01", "hasta": "2026-01-31"}
BASE = {"categoria": "resultados", "unidad": "moneda", "sentido": "sube_bueno"}


@pytest.fixture
def api(
    client: TestClient, ledger_db: tuple[Engine, str], auth_headers: dict[str, str]
) -> TestClient:
    client.headers.update({**auth_headers, "X-Tenant-Id": ledger_db[1]})
    with ledger_db[0].begin() as conn:
        conn.execute(text("DELETE FROM custom_metrics"))
    return client


def put(api: TestClient, metric_id: str, **body: Any):
    return api.put(f"/metrics/custom/{metric_id}", json={**BASE, **body})


def value(api: TestClient, metric: str, **extra: Any) -> str | None:
    response = api.post(
        "/query", json={"metricas": [metric], "periodo": JAN, "filtros": {"empresa": [1]}, **extra}
    )
    assert response.status_code == 200, response.text
    return response.json()["filas"][0]["valores"][metric]


def test_formula_sobre_metricas_existentes(api: TestClient) -> None:
    saved = put(
        api,
        "gastos_estructura",
        nombre="Gastos de estructura",
        tipo="formula",
        expresion="gastos_personal + otros_gastos_explotacion",
        sentido="sube_malo",
    )
    assert saved.status_code == 200, saved.text
    # Enero: personal 350 y otros gastos 150.
    assert value(api, "gastos_estructura") == "500"
    listed = api.get("/metrics/custom").json()
    assert [m["id"] for m in listed] == ["gastos_estructura"]
    catalog = {m["id"]: m for m in api.get("/catalog").json()["metricas"]}
    assert catalog["gastos_estructura"]["propia"] is True
    assert catalog["ingresos"]["propia"] is False
    # Hereda las dimensiones que admiten sus componentes.
    assert "cuenta" in catalog["gastos_estructura"]["dimensiones"]


def test_cociente_y_division_entre_cero(api: TestClient) -> None:
    put(
        api,
        "personal_sobre_ingresos",
        nombre="Peso del personal",
        tipo="formula",
        expresion="gastos_personal / ingresos * 100",
        unidad="porcentaje",
    )
    # 350 / 1.400 = 25 %
    assert D(value(api, "personal_sobre_ingresos") or "0") == D("25")
    empty = api.post(
        "/query",
        json={
            "metricas": ["personal_sobre_ingresos"],
            "periodo": {"desde": "2024-01-01", "hasta": "2024-01-31"},
        },
    ).json()
    # Sin ingresos no hay porcentaje: sin valor, no un cero engañoso.
    assert empty["filas"][0]["valores"]["personal_sobre_ingresos"] is None


def test_metrica_filtrada_por_cuenta(api: TestClient, ledger_db: tuple[Engine, str]) -> None:
    saved = put(
        api,
        "gasto_alquiler",
        nombre="Alquileres",
        tipo="filtrada",
        metrica="otros_gastos_explotacion",
        filtros={"cuenta": [621000]},
        sentido="sube_malo",
    )
    assert saved.status_code == 200, saved.text
    by_account = api.post(
        "/query",
        json={
            "metricas": ["otros_gastos_explotacion"],
            "periodo": JAN,
            "filtros": {"empresa": [1], "cuenta": [621000]},
        },
    ).json()["filas"][0]["valores"]["otros_gastos_explotacion"]
    assert value(api, "gasto_alquiler") == by_account
    # Un filtro de la consulta sobre la misma dimensión se cruza con el fijo: otra cuenta, cero.
    assert value(api, "gasto_alquiler", filtros={"empresa": [1], "cuenta": [640000]}) == "0"


def test_una_metrica_a_medida_puede_usar_otra(api: TestClient) -> None:
    put(
        api,
        "estructura",
        nombre="Estructura",
        tipo="formula",
        expresion="gastos_personal + otros_gastos_explotacion",
    )
    saved = put(
        api,
        "margen_tras_estructura",
        nombre="Margen tras estructura",
        tipo="formula",
        expresion="margen_bruto - estructura",
    )
    assert saved.status_code == 200, saved.text
    # Margen bruto de enero 1.080 (1.400 - 320) menos 500.
    assert value(api, "margen_tras_estructura") == "580"
    # No se puede borrar la que otra usa.
    blocked = api.delete("/metrics/custom/estructura")
    assert blocked.status_code == 422 and "Margen tras estructura" in blocked.json()["detail"]
    assert api.delete("/metrics/custom/margen_tras_estructura").status_code == 200
    assert api.delete("/metrics/custom/estructura").status_code == 200
    assert api.get("/metrics/custom").json() == []


@pytest.mark.parametrize(
    ("metric_id", "body", "fragment"),
    [
        (
            "ingresos",
            {"nombre": "Otra", "tipo": "formula", "expresion": "ebitda"},
            "catálogo común",
        ),
        (
            "mala",
            {"nombre": "Mala", "tipo": "formula", "expresion": "__import__('os')"},
            "no permitida",
        ),
        (
            "mala",
            {"nombre": "Mala", "tipo": "formula", "expresion": "ingresos ** 2"},
            "no permitida",
        ),
        ("mala", {"nombre": "Mala", "tipo": "formula", "expresion": "ingresos +"}, "no válida"),
        (
            "mala",
            {"nombre": "Mala", "tipo": "formula", "expresion": "ingresos - no_existe"},
            "no existe",
        ),
        (
            "mala",
            {"nombre": "Mala", "tipo": "formula", "expresion": "100 * 2"},
            "al menos una métrica",
        ),
        ("mala", {"nombre": "Mala", "tipo": "formula", "expresion": "mala + ingresos"}, "circular"),
        (
            "mala",
            {"nombre": "Mala", "tipo": "formula", "expresion": "pendiente_cobro / ingresos"},
            "fotos de hoy",
        ),
        (
            "mala",
            {
                "nombre": "Mala",
                "tipo": "filtrada",
                "metrica": "ingresos",
                "filtros": {"producto": [1]},
            },
            "no se puede filtrar",
        ),
        (
            "mala",
            {"nombre": "Mala", "tipo": "filtrada", "metrica": "ingresos", "filtros": {}},
            "al menos un filtro",
        ),
        (
            "mala",
            {
                "nombre": "Mala",
                "tipo": "filtrada",
                "metrica": "no_existe",
                "filtros": {"cuenta": [1]},
            },
            "no existe",
        ),
        ("Mala-1", {"nombre": "Mala", "tipo": "formula", "expresion": "ingresos"}, "identificador"),
    ],
)
def test_definiciones_que_no_valen(
    api: TestClient, metric_id: str, body: dict[str, Any], fragment: str
) -> None:
    response = put(api, metric_id, **body)
    assert response.status_code == 422, response.text
    assert fragment in str(response.json()["detail"])
    assert api.get("/metrics/custom").json() == []


def test_no_admite_campos_de_fuentes_ni_sql(api: TestClient) -> None:
    response = put(
        api, "mala", nombre="Mala", tipo="formula", expresion="ingresos", fuente="raw.account_move"
    )
    assert response.status_code == 422


def test_las_metricas_a_medida_son_de_cada_cliente(
    api: TestClient, ledger_db: tuple[Engine, str]
) -> None:
    put(api, "solo_mia", nombre="Solo mía", tipo="formula", expresion="ingresos - coste_ventas")
    with ledger_db[0].begin() as conn:
        other = str(
            conn.execute(
                text(
                    "INSERT INTO tenants (slug, name) VALUES ('otro', 'Otro') "
                    "ON CONFLICT (slug) DO UPDATE SET name = EXCLUDED.name RETURNING id"
                )
            ).scalar_one()
        )
    api.headers.update({"X-Tenant-Id": other})
    assert api.get("/metrics/custom").json() == []
    assert "solo_mia" not in {m["id"] for m in api.get("/catalog").json()["metricas"]}
    denied = api.post("/query", json={"metricas": ["solo_mia"], "periodo": JAN})
    assert denied.status_code == 422


def test_una_definicion_rota_no_tumba_el_catalogo(
    api: TestClient, ledger_db: tuple[Engine, str]
) -> None:
    put(api, "buena", nombre="Buena", tipo="formula", expresion="ingresos - coste_ventas")
    with ledger_db[0].begin() as conn:
        good = conn.execute(
            text(
                "SELECT definition FROM custom_metrics WHERE tenant_id = :t AND metric_id = 'buena'"
            ),
            {"t": ledger_db[1]},
        ).scalar_one()
        orphan = {
            **good,
            "id": "huerfana",
            "calculo": {"tipo": "formula", "expresion": "ya_no_existe * 2"},
        }
        for metric_id, definition in (("rota", {"id": "rota", "calculo": 1}), ("huerfana", orphan)):
            conn.execute(
                text(
                    "INSERT INTO custom_metrics (tenant_id, metric_id, definition) "
                    "VALUES (:t, :m, CAST(:d AS jsonb))"
                ),
                {"t": ledger_db[1], "m": metric_id, "d": json.dumps(definition)},
            )
    ids = {m["id"] for m in api.get("/catalog").json()["metricas"]}
    assert "buena" in ids and "rota" not in ids and "huerfana" not in ids
    assert value(api, "buena") == "1080"
