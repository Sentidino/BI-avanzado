"""Declaraciones presentadas (05b-6): carga manual, versión eficaz y anulación."""

import uuid
from datetime import date, timedelta
from decimal import Decimal
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import Engine, text
from sqlalchemy.orm import Session

from engine.bi_plus.audit import config_fingerprint
from engine.bi_plus.declaraciones import effective_version
from tests.test_bi_plus_fiscal import company, settings

TODAY = date.today()
YEAR = TODAY.year
URL = "/bi-plus/fiscal/declaraciones"


def declaration(**extra: Any) -> dict[str, Any]:
    return {
        "empresa": 1,
        "modelo": "303",
        "ejercicio": YEAR,
        "periodo": "1T",
        "tipo": "original",
        "fecha_presentacion": (TODAY - timedelta(days=20)).isoformat(),
        "casillas": [
            {"casilla": "07", "importe": "1000.00"},
            {"casilla": "09", "importe": "210.00"},
        ],
        **extra,
    }


@pytest.fixture
def api(
    db: tuple[Engine, str], client: TestClient, auth_headers: dict[str, str]
) -> tuple[Engine, str, TestClient, dict[str, str]]:
    engine, tenant = db
    company(engine, tenant)
    return engine, tenant, client, {**auth_headers, "X-Tenant-Id": tenant}


def boxes(period: dict[str, Any]) -> dict[str, str]:
    return {c["casilla"]: c["importe"] for c in period["vigente"]["casillas"]}


def periods(client: TestClient, headers: dict[str, str], **query: Any) -> list[dict[str, Any]]:
    params = {"empresa": 1, "ejercicio": YEAR, **query}
    response = client.get(URL, headers=headers, params=params)
    assert response.status_code == 200, response.text
    return response.json()["periodos"]  # type: ignore[no-any-return]


def test_sin_declaraciones_lo_declarado_es_desconocido(
    api: tuple[Engine, str, TestClient, dict[str, str]],
) -> None:
    _, _, client, headers = api
    body = client.get(URL, headers=headers).json()
    # Sin nada cargado no hay periodos ni cifras: nunca un cero inventado.
    assert body["periodos"] == [] and body["ejercicio"] == YEAR
    assert body["empresa"]["id"] == 1 and "303" in body["modelos"]


def test_carga_manual_original_con_importes_exactos(
    api: tuple[Engine, str, TestClient, dict[str, str]],
) -> None:
    engine, _, client, headers = api
    created = client.post(URL, headers=headers, json=declaration(justificante="1234567890123"))
    assert created.status_code == 200, created.text
    assert created.json()["origen"] == "manual" and created.json()["anulada"] is False
    [period] = periods(client, headers)
    assert (period["modelo"], period["periodo"]) == ("303", "1T")
    assert (
        period["vigente"]["tipo"] == "original"
        and period["vigente"]["justificante"] == "1234567890123"
    )
    assert boxes(period) == {"07": "1000.00", "09": "210.00"}
    with engine.connect() as conn:
        stored = conn.execute(
            text("SELECT importe FROM tax_declaration_boxes WHERE casilla = '09'")
        ).scalar_one()
    assert stored == Decimal("210.00")


def test_la_sustitutiva_reemplaza_y_no_se_suma_al_original(
    api: tuple[Engine, str, TestClient, dict[str, str]],
) -> None:
    _, _, client, headers = api
    client.post(URL, headers=headers, json=declaration())
    later = (TODAY - timedelta(days=5)).isoformat()
    corrected = declaration(
        tipo="sustitutiva",
        fecha_presentacion=later,
        casillas=[{"casilla": "07", "importe": "1200.00"}, {"casilla": "09", "importe": "252.00"}],
    )
    assert client.post(URL, headers=headers, json=corrected).status_code == 200
    [period] = periods(client, headers)
    # 1.200, no 2.200: el corregido sustituye al original. Ambos siguen en el historial.
    assert boxes(period) == {"07": "1200.00", "09": "252.00"}
    assert [d["tipo"] for d in period["historial"]] == ["original", "sustitutiva"]
    assert period["vigente"]["composicion"] == [period["historial"][1]["id"]]
    # La sustitutiva trae su propia lista de casillas: una que no repite se pierde, no se arrastra.
    third = declaration(
        tipo="sustitutiva",
        fecha_presentacion=TODAY.isoformat(),
        casillas=[{"casilla": "07", "importe": "1300.00"}],
    )
    assert client.post(URL, headers=headers, json=third).status_code == 200
    assert boxes(periods(client, headers)[0]) == {"07": "1300.00"}


def test_la_complementaria_incremental_suma_a_la_base_casilla_a_casilla(
    api: tuple[Engine, str, TestClient, dict[str, str]],
) -> None:
    _, _, client, headers = api
    client.post(URL, headers=headers, json=declaration())
    extra = declaration(
        tipo="complementaria",
        alcance="incremental",
        fecha_presentacion=(TODAY - timedelta(days=5)).isoformat(),
        casillas=[{"casilla": "07", "importe": "300.00"}, {"casilla": "09", "importe": "-10.50"}],
    )
    assert client.post(URL, headers=headers, json=extra).status_code == 200
    [period] = periods(client, headers)
    # 1.000 + 300 y 210 - 10,50, exactos al céntimo.
    assert boxes(period) == {"07": "1300.00", "09": "199.50"}
    assert (
        len(period["vigente"]["composicion"]) == 2 and period["vigente"]["tipo"] == "complementaria"
    )
    # Una completa posterior vuelve a empezar desde sus propios datos.
    full = declaration(
        tipo="complementaria",
        fecha_presentacion=TODAY.isoformat(),
        casillas=[{"casilla": "07", "importe": "1500.00"}],
    )
    assert client.post(URL, headers=headers, json=full).status_code == 200
    assert boxes(periods(client, headers)[0]) == {"07": "1500.00"}


def test_reglas_de_la_cadena_de_un_periodo(
    api: tuple[Engine, str, TestClient, dict[str, str]],
) -> None:
    _, _, client, headers = api
    # Una corrección necesita el original.
    assert (
        client.post(URL, headers=headers, json=declaration(tipo="sustitutiva")).status_code == 422
    )
    assert client.post(URL, headers=headers, json=declaration()).status_code == 200
    # Un segundo original del mismo periodo no cabe.
    assert client.post(URL, headers=headers, json=declaration()).status_code == 409
    # Una incremental solo ajusta casillas que ya constan.
    unknown = declaration(
        tipo="complementaria",
        alcance="incremental",
        casillas=[{"casilla": "99", "importe": "5.00"}],
    )
    response = client.post(URL, headers=headers, json=unknown)
    assert response.status_code == 422 and "99" in response.json()["detail"]
    # No puede presentarse antes que la anterior ni en el futuro, ni antes de su ejercicio.
    early = declaration(
        tipo="sustitutiva", fecha_presentacion=(TODAY - timedelta(days=30)).isoformat()
    )
    assert client.post(URL, headers=headers, json=early).status_code == 422
    future = declaration(
        tipo="sustitutiva", fecha_presentacion=(TODAY + timedelta(days=1)).isoformat()
    )
    assert client.post(URL, headers=headers, json=future).status_code == 422
    old = declaration(periodo="2T", ejercicio=YEAR - 1, fecha_presentacion=f"{YEAR - 2}-12-31")
    assert client.post(URL, headers=headers, json=old).status_code == 422


def test_validaciones_de_entrada(api: tuple[Engine, str, TestClient, dict[str, str]]) -> None:
    _, _, client, headers = api
    cases: list[dict[str, Any]] = [
        {"modelo": "999"},
        {"periodo": "5T"},
        {"periodo": "13"},
        {"tipo": "otra"},
        {"alcance": "incremental"},  # solo la complementaria puede serlo
        {"casillas": []},
        {"casillas": [{"casilla": "07", "importe": "10,50"}]},  # coma decimal
        {"casillas": [{"casilla": "07", "importe": "10.505"}]},  # más de dos decimales
        {"casillas": [{"casilla": "07", "importe": 10.5}]},  # número, no cadena
        {"casillas": [{"casilla": "07", "importe": "1"}, {"casilla": "07", "importe": "2"}]},
        {"casillas": [{"casilla": "no válida!", "importe": "1"}]},
        {"ejercicio": 1999},
    ]
    for extra in cases:
        status = client.post(URL, headers=headers, json=declaration(**extra)).status_code
        assert status == 422, extra
    assert client.post(URL, headers=headers, json=declaration(empresa=99)).status_code == 404
    assert client.get(f"{URL}?empresa=99", headers=headers).status_code == 404


def test_anular_conserva_el_historial_y_recalcula_la_version_eficaz(
    api: tuple[Engine, str, TestClient, dict[str, str]],
) -> None:
    engine, _, client, headers = api
    client.post(URL, headers=headers, json=declaration())
    corrected = declaration(
        tipo="sustitutiva",
        fecha_presentacion=(TODAY - timedelta(days=5)).isoformat(),
        casillas=[{"casilla": "07", "importe": "1200.00"}],
    )
    client.post(URL, headers=headers, json=corrected)
    [period] = periods(client, headers)
    sustitutiva = period["historial"][1]["id"]
    cancel = f"{URL}/{sustitutiva}/anular"
    assert client.post(cancel, headers=headers, json={"motivo": "corto"}).status_code == 422
    done = client.post(
        cancel, headers=headers, json={"motivo": "Cargada con el periodo equivocado."}
    )
    assert done.status_code == 200
    [period] = periods(client, headers)
    # Vuelve el original; la anulada sigue visible con su motivo y no cuenta.
    assert boxes(period) == {"07": "1000.00", "09": "210.00"}
    assert [d["anulada"] for d in period["historial"]] == [False, True]
    assert period["historial"][1]["motivo_anulacion"] == "Cargada con el periodo equivocado."
    assert (
        client.post(cancel, headers=headers, json={"motivo": "Otra vez anulada."}).status_code
        == 404
    )
    # Anulado el original, el periodo queda sin versión eficaz: declarado vuelve a ser desconocido.
    first = period["historial"][0]["id"]
    client.post(f"{URL}/{first}/anular", headers=headers, json={"motivo": "Declaración errónea."})
    [period] = periods(client, headers)
    assert period["vigente"] is None
    # Con el periodo vacío se puede cargar un original nuevo.
    assert client.post(URL, headers=headers, json=declaration()).status_code == 200
    with engine.connect() as conn:
        assert conn.execute(text("SELECT count(*) FROM tax_declarations")).scalar_one() == 3


def test_no_se_puede_anular_la_base_de_una_incremental(
    api: tuple[Engine, str, TestClient, dict[str, str]],
) -> None:
    _, _, client, headers = api
    base = client.post(URL, headers=headers, json=declaration()).json()
    extra = declaration(
        tipo="complementaria",
        alcance="incremental",
        fecha_presentacion=TODAY.isoformat(),
        casillas=[{"casilla": "07", "importe": "300.00"}],
    )
    client.post(URL, headers=headers, json=extra)
    response = client.post(
        f"{URL}/{base['id']}/anular", headers=headers, json={"motivo": "Quiero anularla ya."}
    )
    assert response.status_code == 409 and "incrementales" in response.json()["detail"]


def test_la_matriz_fiscal_y_la_revision_notan_las_declaraciones(
    api: tuple[Engine, str, TestClient, dict[str, str]],
) -> None:
    engine, tenant, client, headers = api
    settings(client, headers, "peninsula_baleares")

    def obligations() -> dict[str, dict[str, Any]]:
        body = client.get("/bi-plus/fiscal?empresa=1", headers=headers).json()
        return {o["id"]: o for o in body["obligaciones"]}

    assert obligations()["iva_303"]["declaracion"] == "no_cargada"
    client.post(URL, headers=headers, json=declaration())
    iva = obligations()["iva_303"]
    # Cargada no es «cumple»: sin fecha límite verificada no se marca cumplimiento.
    assert iva["declaracion"] == "cargada" and iva["declaraciones"] == 1
    assert iva["cumplimiento"] is None and iva["fecha_limite"] is None
    assert obligations()["iva_390"]["declaracion"] == "no_cargada"
    # Cargar una declaración cambia la huella de configuración: la revisión de hoy ya no vale.

    with Session(engine) as session:
        before = config_fingerprint(session, uuid.UUID(tenant))
    client.post(URL, headers=headers, json=declaration(periodo="2T"))
    with Session(engine) as session:
        assert config_fingerprint(session, uuid.UUID(tenant)) != before


def test_calculo_de_la_version_eficaz_sin_base_de_datos() -> None:
    def item(id_: int, scope: str, amount: str, cancelled: bool = False) -> dict[str, Any]:
        return {
            "id": id_,
            "alcance": scope,
            "anulada": cancelled,
            "tipo": "original",
            "fecha_presentacion": "2026-01-01",
            "justificante": None,
            "version_formulario": None,
            "casillas": [{"casilla": "07", "importe": amount}],
        }

    assert effective_version([]) is None
    assert effective_version([item(1, "completa", "10.00", cancelled=True)]) is None
    # Solo incrementales, sin base: no hay versión eficaz.
    assert effective_version([item(1, "incremental", "10.00")]) is None
    chain = [
        item(1, "completa", "0.10"),
        item(2, "incremental", "0.20"),
        item(3, "incremental", "0.30"),
    ]
    # 0,10 + 0,20 + 0,30 = 0,60 exacto (con coma flotante saldría 0,6000000000000001).
    assert effective_version(chain)["casillas"] == [{"casilla": "07", "importe": "0.60"}]  # type: ignore[index]
