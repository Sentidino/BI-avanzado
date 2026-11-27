"""Situación fiscal por empresa y ejercicio (05b-13): todo lo fiscal en una vista, con lo que falta."""

import uuid
from datetime import date
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import Engine
from sqlalchemy.orm import Session

from engine.bi_plus.situacion import _tax_summary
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


def board_tax(engine: Engine, tenant: str) -> dict[str, Any]:
    """Bloque fiscal del tablero de la empresa 1, tal como lo compone `situacion`."""
    with Session(engine) as db:
        return _tax_summary(db, uuid.UUID(tenant), date.today(), 1)


def test_el_tablero_resume_conciliaciones_y_documentacion_pendiente_sin_dar_nada_por_bueno(
    base: tuple[Engine, str, TestClient, dict[str, str]],
) -> None:
    engine, tenant, _, _ = base
    tax = board_tax(engine, tenant)
    # Sin revisión ni declaraciones: ningún control es conforme y se dice qué falta.
    assert tax["conciliaciones_resumen"] == {"conformes": 0, "con_hallazgos": 0, "sin_concluir": 5}
    assert {c["regla"] for c in tax["conciliaciones"]} == {"F01", "F04", "F06", "F08", "F10"}
    assert {item["id"] for item in tax["documentacion_pendiente"]} >= {
        "territorio",
        "declaraciones",
    }
    assert tax["deuda"] == {
        "ejercicios": [YEAR, YEAR + 1],
        "periodos": 0,
        "con_saldo": 0,
        "saldo_pendiente": "0.00",
        "sin_declarado": 0,
    }


def test_el_tablero_cuenta_el_hallazgo_fiscal_abierto_y_la_deuda_con_saldo(
    base: tuple[Engine, str, TestClient, dict[str, str]],
) -> None:
    engine, tenant, client, headers = base
    settings(client, headers, "peninsula_baleares")
    cases.load_case_a(engine, tenant, client, headers)
    client.put(
        BOXES,
        headers=headers,
        json={
            "modelo": "303",
            "concepto": "cuota_devengada",
            "casillas": [cases.BOX_QUOTA],
            "vigente_desde": "2000-01-01",
        },
    )
    run(engine, tenant)
    tax = board_tax(engine, tenant)
    assert tax["ejercicio"] == date.today().year and tax["deuda"]["ejercicios"] == [YEAR, YEAR + 1]
    assert tax["conciliaciones_resumen"]["con_hallazgos"] == 1
    f04 = next(c for c in tax["conciliaciones"] if c["regla"] == "F04")
    assert f04["hallazgos_abiertos"] == 1 and f04["importe_abierto"] == "210.00"
    # El 303 está cargado, pero su importe a ingresar no se conoce: no cuenta como deuda cero.
    assert tax["deuda"]["periodos"] == 1 and tax["deuda"]["sin_declarado"] == 1
    assert tax["deuda"]["con_saldo"] == 0 and tax["deuda"]["saldo_pendiente"] == "0.00"
    # La documentación pendiente es la del ejercicio en curso: de él aún no hay declaraciones.
    pending = {item["id"]: item["texto"] for item in tax["documentacion_pendiente"]}
    assert str(date.today().year) in pending["declaraciones"]


def test_el_tablero_suma_el_saldo_pendiente_de_las_deudas(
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
    # Declarado 3.200,00 sin ningún pago acreditado: todo el saldo está pendiente.
    assert board_tax(engine, tenant)["deuda"] == {
        "ejercicios": [YEAR, YEAR + 1],
        "periodos": 1,
        "con_saldo": 1,
        "saldo_pendiente": "3200.00",
        "sin_declarado": 0,
    }
