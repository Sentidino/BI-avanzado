"""Situación fiscal por empresa y ejercicio (05b-13): todo lo fiscal en una vista, con lo que falta."""

from datetime import date
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import Engine

from tests.support import fiscal_cases as cases
from tests.test_bi_plus_fiscal import company, settings
from tests.test_bi_plus_resultados import prepare, run

URL = "/bi-plus/fiscal/resumen"
BOXES = "/bi-plus/fiscal/casillas"
YEAR = cases.YEAR


@pytest.fixture
def base(
    db: tuple[Engine, str], client: TestClient, auth_headers: dict[str, str]
) -> tuple[Engine, str, TestClient, dict[str, str]]:
    engine, tenant = db
    prepare(engine, tenant, ledger=False)
    company(engine, tenant)
    return engine, tenant, client, {**auth_headers, "X-Tenant-Id": tenant}


def summary(client: TestClient, headers: dict[str, str], **query: Any) -> dict[str, Any]:
    response = client.get(URL, headers=headers, params={"empresa": 1, "ejercicio": YEAR, **query})
    assert response.status_code == 200, response.text
    body: dict[str, Any] = response.json()
    return body


def missing(body: dict[str, Any]) -> set[str]:
    return {item["id"] for item in body["faltan"]}


def test_sin_nada_cargado_dice_que_falta_cada_cosa_y_ningun_control_tiene_resultado(
    base: tuple[Engine, str, TestClient, dict[str, str]],
) -> None:
    _, _, client, headers = base
    body = summary(client, headers)
    assert body["perfil"]["territorio"] is None and body["periodos"] == []
    # Sin revisión, un control no está «bien»: no se ha ejecutado.
    assert [c["estado"] for c in body["controles"]] == ["sin_ejecutar"] * 5
    assert missing(body) == {"territorio", "revision", "declaraciones"}
    assert {item["enlace"] for item in body["faltan"]} <= {
        "/ajustes/fiscalidad",
        "/bi-plus",
        "/bi-plus/fiscalidad/declaraciones",
    }
    assert "no sustituye a la asesoría" in body["nota"]


def test_caso_a_con_declaracion_y_casillas_muestra_el_hallazgo_abierto(
    base: tuple[Engine, str, TestClient, dict[str, str]],
) -> None:
    engine, tenant, client, headers = base
    settings(client, headers, "peninsula_baleares")
    cases.load_case_a(engine, tenant, client, headers)
    # La declaración está cargada, pero no se han indicado las casillas: lo dice y F04 no se prueba.
    run(engine, tenant)
    body = summary(client, headers)
    assert "casillas-303-cuota_devengada" in missing(body)
    assert "territorio" not in missing(body) and "declaraciones" not in missing(body)
    f04 = next(c for c in body["controles"] if c["regla"] == "F04")
    assert f04["estado"] == "no_probado" and f04["hallazgos_abiertos"] == 0
    # Con las casillas indicadas, F04 encuentra el residuo de 210,00 y queda un hallazgo abierto.
    response = client.put(
        BOXES,
        headers=headers,
        json={
            "modelo": "303",
            "concepto": "cuota_devengada",
            "casillas": [cases.BOX_QUOTA],
            "vigente_desde": "2000-01-01",
        },
    )
    assert response.status_code == 200
    run(engine, tenant)
    body = summary(client, headers)
    assert "casillas-303-cuota_devengada" not in missing(body)
    f04 = next(c for c in body["controles"] if c["regla"] == "F04")
    assert f04["estado"] == "incidencia"
    assert f04["hallazgos_abiertos"] == 1 and f04["importe_abierto"] == "210.00"
    [period] = body["periodos"]
    assert (period["modelo"], period["periodo"]) == ("303", "3T")
    assert period["declaracion"]["tipo"] == "original" and period["deuda"] is None
    assert body["revision"] is not None


def test_la_deuda_de_un_periodo_aparece_en_la_misma_vista(
    base: tuple[Engine, str, TestClient, dict[str, str]],
) -> None:
    engine, tenant, client, headers = base
    settings(client, headers, "peninsula_baleares")
    cases.load_case_d_ledger(engine, tenant)
    cases.declare_case_d(client, headers)
    client.put(
        BOXES,
        headers=headers,
        json={
            "modelo": "111",
            "concepto": "a_ingresar",
            "casillas": [cases.BOX_WITHHOLDINGS],
            "vigente_desde": "2000-01-01",
        },
    )
    payment: dict[str, Any] = {
        "empresa": 1,
        "modelo": "111",
        "ejercicio": YEAR,
        "periodo": "2T",
        "tipo": "pago",
        "fecha": date.today().isoformat(),
        "importe": "2000.00",
        "referencia": "TRF-0001",
        "evidencia": "Justificante del cargo en la cuenta del banco.",
    }
    assert (
        client.post("/bi-plus/fiscal/deuda/eventos", headers=headers, json=payment).status_code
        == 200
    )
    [period] = summary(client, headers)["periodos"]
    assert period["deuda"] == {
        "estado": "pendiente",
        "declarado": "3200.00",
        "saldo": "1200.00",
        "pendiente_de_acreditar": "0.00",
    }


def test_sin_tipo_de_sociedades_lo_dice_y_otro_ejercicio_esta_vacio(
    base: tuple[Engine, str, TestClient, dict[str, str]],
) -> None:
    engine, tenant, client, headers = base
    settings(client, headers, "peninsula_baleares")
    year = cases.CASE_B_YEAR
    cases.declare_case_b(client, headers, {"BASE": "82000.00"})
    body = summary(client, headers, ejercicio=year)
    assert "tipo-sociedades" in missing(body)
    # Un ejercicio sin declaraciones no hereda lo de otro.
    other = summary(client, headers, ejercicio=year - 3)
    assert other["periodos"] == [] and "declaraciones" in missing(other)
    assert run(engine, tenant)["F08"]["estado"] == "no_probado"


def test_empresa_inexistente_y_sin_empresas(
    base: tuple[Engine, str, TestClient, dict[str, str]],
) -> None:
    _, _, client, headers = base
    assert client.get(URL, headers=headers, params={"empresa": 99}).status_code == 404
    other = {**headers, "X-Tenant-Id": "00000000-0000-0000-0000-000000000001"}
    empty = client.get(URL, headers=other).json()
    assert empty["empresa"] is None and empty["periodos"] == [] and empty["faltan"] == []
