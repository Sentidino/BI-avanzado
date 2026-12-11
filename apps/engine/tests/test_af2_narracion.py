"""Narración verificada (AF2-05): el servidor guarda solo lo que cuadra con la ejecución."""

import uuid
from collections.abc import Iterator
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import text
from sqlalchemy.exc import DBAPIError

from engine.af2 import plantillas
from tests.test_af2_ejecuciones import TEST, _company, _headers, _run


@pytest.fixture
def data(db: tuple[Any, str]) -> Iterator[tuple[Any, str]]:
    _company(*db)
    yield db


@pytest.fixture
def activa(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(plantillas, "TEMPLATES", {**plantillas.TEMPLATES, TEST.id: TEST})


def _explicacion(run: dict[str, Any], **changes: Any) -> dict[str, Any]:
    """Una explicación válida sobre la ejecución: cada referencia existe en su paquete."""
    fact = next(item["id"] for item in run["hechos"] if item["valor"] is not None)
    evidence = run["evidencias"][0]["id"]
    body: dict[str, Any] = {
        "estado": run["estado"],
        "fuente": "ia",
        "aviso": None,
        "grafica": run["graficas"][0]["id"],
        "afirmaciones": [
            {
                "seccion": "answer", "tipo": "observado", "texto": "Tu colchón está bien.",
                "fact_ids": [fact], "evidence_ids": [evidence], "veredicto": "pass", "motivo": None,
            },
            {
                "seccion": "limit", "tipo": "observado", "texto": "Falta la línea de crédito.",
                "fact_ids": [], "evidence_ids": [], "veredicto": "revise", "motivo": "Sin hecho que lo respalde.",
            },
        ],
    }  # fmt: skip
    body.update(changes)
    return body


def _ejecutar(client: TestClient, headers: dict[str, str]) -> dict[str, Any]:
    response = _run(client, headers)
    assert response.status_code == 201, response.text
    package: dict[str, Any] = response.json()
    return package


def test_guarda_la_explicacion_y_se_lee_sin_volver_a_calcular(
    client: TestClient, auth_headers: dict[str, str], data: tuple[Any, str], activa: None
) -> None:
    _, tenant = data
    headers = _headers(auth_headers, tenant)
    run = _ejecutar(client, headers)
    assert client.get(f"/af2/run/{run['run_id']}/narracion", headers=headers).json() == {
        "narracion": None
    }

    saved = client.post(
        f"/af2/run/{run['run_id']}/narracion", json=_explicacion(run), headers=headers
    )
    assert saved.status_code == 201, saved.text
    read = client.get(f"/af2/run/{run['run_id']}/narracion", headers=headers).json()["narracion"]
    assert read["narracion_id"] == saved.json()["narracion_id"]
    assert (read["estado"], read["grafica"]) == (run["estado"], run["graficas"][0]["id"])
    assert (read["fuente"], read["aviso"]) == ("ia", None)
    assert [item["veredicto"] for item in read["afirmaciones"]] == ["pass", "revise"]
    assert read["afirmaciones"][0]["fact_ids"] == _explicacion(run)["afirmaciones"][0]["fact_ids"]


def test_la_explicacion_mas_reciente_es_la_vigente(
    client: TestClient, auth_headers: dict[str, str], data: tuple[Any, str], activa: None
) -> None:
    _, tenant = data
    headers = _headers(auth_headers, tenant)
    run = _ejecutar(client, headers)
    url = f"/af2/run/{run['run_id']}/narracion"
    client.post(url, json=_explicacion(run), headers=headers)
    second = client.post(
        url,
        json=_explicacion(run, afirmaciones=[_explicacion(run)["afirmaciones"][0]]),
        headers=headers,
    ).json()
    read = client.get(url, headers=headers).json()["narracion"]
    assert read["narracion_id"] == second["narracion_id"]
    assert len(read["afirmaciones"]) == 1


@pytest.mark.parametrize(
    ("changes", "message"),
    [
        ({"estado": "missing"}, "no coincide con el del análisis"),
        ({"grafica": "no_existe"}, "no es de este análisis"),
    ],
)
def test_una_explicacion_que_no_cuadra_con_el_analisis_no_se_guarda(
    client: TestClient, auth_headers: dict[str, str], data: tuple[Any, str], activa: None,
    changes: dict[str, Any], message: str,
) -> None:  # fmt: skip
    _, tenant = data
    headers = _headers(auth_headers, tenant)
    run = _ejecutar(client, headers)
    response = client.post(
        f"/af2/run/{run['run_id']}/narracion", json=_explicacion(run, **changes), headers=headers
    )
    assert response.status_code == 422, response.text
    assert message in response.json()["detail"]
    assert client.get(f"/af2/run/{run['run_id']}/narracion", headers=headers).json() == {
        "narracion": None
    }


def test_una_referencia_que_el_analisis_no_tiene_se_rechaza(
    client: TestClient, auth_headers: dict[str, str], data: tuple[Any, str], activa: None
) -> None:
    _, tenant = data
    headers = _headers(auth_headers, tenant)
    run = _ejecutar(client, headers)
    url = f"/af2/run/{run['run_id']}/narracion"
    body = _explicacion(run)
    body["afirmaciones"][0]["fact_ids"] = ["cifra_de_otro_analisis"]
    response = client.post(url, json=body, headers=headers)
    assert response.status_code == 422
    assert "cifra_de_otro_analisis" in response.json()["detail"]
    body = _explicacion(run)
    body["afirmaciones"][0]["evidence_ids"] = ["extracto_inventado"]
    assert "extracto_inventado" in client.post(url, json=body, headers=headers).json()["detail"]


def test_una_afirmacion_no_valida_lleva_su_motivo(
    client: TestClient, auth_headers: dict[str, str], data: tuple[Any, str], activa: None
) -> None:
    _, tenant = data
    headers = _headers(auth_headers, tenant)
    run = _ejecutar(client, headers)
    body = _explicacion(run)
    body["afirmaciones"][1]["motivo"] = None
    response = client.post(f"/af2/run/{run['run_id']}/narracion", json=body, headers=headers)
    assert response.status_code == 422
    assert "necesita su motivo" in response.json()["detail"]


def test_la_explicacion_es_de_este_cliente_y_no_se_modifica(
    client: TestClient, auth_headers: dict[str, str], data: tuple[Any, str], activa: None
) -> None:
    engine, tenant = data
    headers = _headers(auth_headers, tenant)
    run = _ejecutar(client, headers)
    client.post(f"/af2/run/{run['run_id']}/narracion", json=_explicacion(run), headers=headers)
    other = {**auth_headers, "X-Tenant-Id": str(uuid.uuid4())}
    assert client.get(f"/af2/run/{run['run_id']}/narracion", headers=other).status_code == 404
    assert client.post(f"/af2/run/{run['run_id']}/narracion", json=_explicacion(run),
                       headers=other).status_code == 404  # fmt: skip
    with pytest.raises(DBAPIError, match="solo crece"), engine.begin() as conn:
        conn.execute(
            text("UPDATE af2_claims SET veredicto = 'pass' WHERE tenant_id = :t"), {"t": tenant}
        )


def test_una_ejecucion_que_no_existe_no_tiene_explicacion(
    client: TestClient, auth_headers: dict[str, str], data: tuple[Any, str], activa: None
) -> None:
    _, tenant = data
    headers = _headers(auth_headers, tenant)
    url = f"/af2/run/{uuid.uuid4()}/narracion"
    assert client.get(url, headers=headers).status_code == 404
    body = _explicacion(_ejecutar(client, headers))
    assert client.post(url, json=body, headers=headers).status_code == 404
