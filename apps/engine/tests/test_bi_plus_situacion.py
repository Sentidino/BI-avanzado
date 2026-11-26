"""Tablero «Situación de la empresa» (TAB-1): compone lo que el motor ya calcula, por empresa."""

import uuid
from datetime import date
from decimal import Decimal

from fastapi.testclient import TestClient
from sqlalchemy import Engine
from sqlalchemy.orm import Session

from engine.bi_plus import audit
from engine.bi_plus.situacion import reading, situacion, window
from tests.test_bi_plus_resultados import prepare, run

D = Decimal
DAY = date(2026, 12, 31)


def board(engine: Engine, tenant: str, company: int | None = None) -> dict:  # type: ignore[type-arg]
    with Session(engine) as db:
        return situacion(db, uuid.UUID(tenant), DAY, company)


def indicators(result: dict) -> dict[str, dict]:  # type: ignore[type-arg]
    return {i["id"]: i for b in result["indicadores"]["bloques"] for i in b["indicadores"]}


def test_la_lectura_depende_del_sentido_de_la_metrica_y_no_del_signo() -> None:
    assert reading("sube_bueno", "120", "100") == "mejora"
    assert reading("sube_bueno", "80", "100") == "empeora"
    # Tardar más días en cobrar es peor aunque la cifra suba.
    assert reading("sube_malo", "45", "30") == "empeora"
    assert reading("sube_malo", "20", "30") == "mejora"
    assert reading("neutro", "45", "30") == "neutro"
    assert reading("sube_bueno", "100.0", "100") == "igual"
    # Sin dato no hay lectura: nunca se trata como cero.
    assert reading("sube_bueno", None, "100") == "no_evaluable"
    assert reading("sube_bueno", "100", None) == "no_evaluable"


def test_la_ventana_son_doce_meses_naturales() -> None:
    assert window(date(2026, 3, 15)) == (date(2025, 4, 1), date(2026, 3, 31))
    assert window(date(2026, 12, 31)) == (date(2026, 1, 1), date(2026, 12, 31))


def test_indicadores_de_la_empresa_con_cifras_a_mano(db: tuple[Engine, str]) -> None:
    engine, tenant = db
    prepare(engine, tenant)
    result = board(engine, tenant, 1)
    assert result["empresa"] == {"id": 1, "nombre": "Empresa Demo", "moneda": "EUR"}
    assert [c["id"] for c in result["empresas"]] == [1, 2]
    assert result["indicadores"]["periodo"] == {"desde": "2026-01-01", "hasta": "2026-12-31"}
    assert result["indicadores"]["periodo_comparacion"] == {
        "desde": "2025-01-01",
        "hasta": "2025-12-31",
    }
    values = indicators(result)
    # Ingresos: 1.400 de enero + 2.000 de febrero; el año anterior, los 1.000 de enero de 2025.
    assert D(values["ingresos"]["valor"]) == D(3400)
    assert D(values["ingresos"]["anterior"]) == D(1000)
    assert D(values["ingresos"]["variacion"]) == D(2400)
    assert values["ingresos"]["lectura"] == "mejora"
    # EBITDA: 580 + 2.030. Neto: 510 + 2.005 - 10 de amortización de marzo.
    assert D(values["ebitda"]["valor"]) == D(2610) and D(values["ebitda"]["anterior"]) == D(700)
    assert D(values["resultado_neto"]["valor"]) == D(2505)
    # Margen bruto: (3.400 - 320) / 3.400 = 90,59 %; el año anterior no hubo coste de ventas.
    assert D(values["margen_bruto_pct"]["valor"]).quantize(D("0.01")) == D("90.59")
    assert values["margen_bruto_pct"]["lectura"] == "empeora"
    # Bancos: 12.875 desde fin de marzo de 2026; 11.210 a fin de 2025.
    assert D(values["tesoreria"]["valor"]) == D(12875)
    assert D(values["tesoreria"]["anterior"]) == D(11210)
    assert result["indicadores"]["comparacion_completa"] is True
    # El periodo medio de pago es neutro en el catálogo: no se califica.
    assert values["periodo_medio_pago"]["lectura"] == "neutro"
    for indicator in values.values():
        assert indicator["formula"] and indicator["descripcion"] and indicator["nombre"]


def test_sin_el_anio_anterior_completo_no_hay_comparacion(db: tuple[Engine, str]) -> None:
    engine, tenant = db
    prepare(engine, tenant)
    # A 31 de marzo, los doce meses anteriores empiezan en abril de 2024 y la contabilidad en
    # enero de 2025: comparar daría una mejora falsa.
    with Session(engine) as session:
        result = situacion(session, uuid.UUID(tenant), date(2026, 3, 31), 1)
    assert result["indicadores"]["comparacion_completa"] is False
    assert result["indicadores"]["primer_apunte"] == "2025-01-20"
    values = indicators(result)
    assert D(values["ingresos"]["valor"]) == D(3400)
    for indicator in values.values():
        assert indicator["anterior"] is None and indicator["variacion"] is None
        assert indicator["lectura"] == "no_evaluable"


def test_nunca_se_suman_empresas(db: tuple[Engine, str]) -> None:
    engine, tenant = db
    prepare(engine, tenant)
    one = indicators(board(engine, tenant, 1))
    two = indicators(board(engine, tenant, 2))
    assert D(one["ingresos"]["valor"]) == D(3400)
    assert two["ingresos"]["valor"] != one["ingresos"]["valor"]
    # Sin empresa se muestra la primera, no el agregado.
    assert board(engine, tenant)["empresa"]["id"] == 1


def test_hallazgos_de_la_empresa_y_los_que_no_son_de_ninguna(db: tuple[Engine, str]) -> None:
    engine, tenant = db
    prepare(engine, tenant)
    run(engine, tenant, DAY)
    with Session(engine) as session:
        everything = audit.list_findings(
            session, uuid.UUID(tenant), states=list(audit.PENDING_STATES), severities=[],
            rules=[], order="severidad", page=1, per_page=50,
        )["hallazgos"]  # fmt: skip
    assert everything
    for company in (1, 2):
        expected = [h for h in everything if h["empresa_id"] in (company, None)]
        attention = board(engine, tenant, company)["atencion"]
        assert attention["resumen"]["pendientes"] == len(expected) == attention["total"]
        assert [h["id"] for h in attention["principales"]] == [h["id"] for h in expected[:3]]
    result = board(engine, tenant, 1)
    assert result["fiabilidad"]["cuadre_correcto"] is True
    assert result["fiabilidad"]["revision"]["cobertura"]["total"] == 116
    assert result["fiscal"]["declaraciones_cargadas"] == 0
    assert sum(result["fiscal"]["por_estado"].values()) == result["fiscal"]["obligaciones"]


def test_sin_datos_no_hay_ceros_inventados(db: tuple[Engine, str]) -> None:
    engine, tenant = db
    result = board(engine, tenant)
    assert result["empresas"] == [] and result["empresa"] is None
    assert result["indicadores"] is None and result["motivo"]
    assert result["fiabilidad"]["revision"] is None


def test_endpoint(db: tuple[Engine, str], client: TestClient, auth_headers: dict[str, str]) -> None:
    engine, tenant = db
    prepare(engine, tenant)
    headers = {**auth_headers, "X-Tenant-Id": tenant}
    response = client.get("/bi-plus/situacion?empresa=2", headers=headers)
    assert response.status_code == 200
    assert response.json()["empresa"]["nombre"] == "Filial Lisboa"
    # Los importes viajan como cadenas.
    body = client.get("/bi-plus/situacion", headers=headers).json()
    assert all(
        isinstance(i["valor"], str)
        for b in body["indicadores"]["bloques"]
        for i in b["indicadores"]
    )
    assert client.get("/bi-plus/situacion?empresa=99", headers=headers).status_code == 404
    assert client.get("/bi-plus/situacion").status_code in (401, 403)
