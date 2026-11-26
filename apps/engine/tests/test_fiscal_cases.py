"""Casos fiscales de prueba (05b-7): los ejemplos A, B y D de la guía, con cifras escritas a mano."""

import ast
from datetime import date
from decimal import Decimal
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import Engine, create_engine

from engine.bi_plus import declaraciones
from tests.support import fiscal_cases as cases
from tests.test_bi_plus_fiscal import company
from tests.test_bi_plus_resultados import prepare

D = Decimal
ENGINE_DIR = Path(__file__).resolve().parents[1] / "engine"


def fixture(
    db: tuple[Engine, str], client: TestClient, auth_headers: dict[str, str]
) -> tuple[Engine, str, dict[str, str]]:
    engine, tenant = db
    prepare(engine, tenant, ledger=False)
    company(engine, tenant)
    return engine, tenant, {**auth_headers, "X-Tenant-Id": tenant}


def test_caso_a_el_libro_supera_a_la_declaracion_en_210(
    db: tuple[Engine, str], client: TestClient, auth_headers: dict[str, str]
) -> None:
    engine, tenant, headers = fixture(db, client, auth_headers)
    case = cases.load_case_a(engine, tenant, client, headers)
    start, end = cases.quarter(cases.YEAR, 3)
    rebuilt = cases.ledger_residual(engine, tenant, start, end)
    # Lo declarado sale de la versión eficaz del periodo, no de una constante del test.
    [period] = client.get(
        "/bi-plus/fiscal/declaraciones",
        headers=headers,
        params={"empresa": 1, "ejercicio": cases.YEAR},
    ).json()["periodos"]
    declared = D(period["vigente"]["casillas"][0]["importe"])
    assert (period["modelo"], period["periodo"]) == ("303", "3T")
    assert rebuilt == D("12810.00") and declared == D("12600.00")
    residual = rebuilt - declared
    assert cases.money(residual) == case.esperado["residuo"] == "210.00"
    # La coincidencia aritmética es una pista, no una causa: una factura tiene exactamente ese importe.
    matches = [n for n, _, quota in cases.CASE_A_INVOICES if quota == residual]
    assert matches == [case.esperado["factura_pista"]]
    # La pista apunta a una entrega del último día del trimestre: ¿septiembre u octubre?
    assert cases.CASE_A_INVOICES[-1][1] == date(cases.YEAR, 9, 30)


def test_caso_a_sin_declaracion_lo_declarado_es_desconocido(
    db: tuple[Engine, str], client: TestClient, auth_headers: dict[str, str]
) -> None:
    engine, tenant, headers = fixture(db, client, auth_headers)
    cases.load_case_a(engine, tenant, client, headers, declare=False)
    body = client.get(
        "/bi-plus/fiscal/declaraciones",
        headers=headers,
        params={"empresa": 1, "ejercicio": cases.YEAR},
    ).json()
    # El libro tiene cuota, pero sin declaración no hay residuo: ni cero ni 12.810.
    assert body["periodos"] == []
    start, end = cases.quarter(cases.YEAR, 3)
    assert cases.ledger_residual(engine, tenant, start, end) == D("12810.00")


def test_caso_b_impuesto_sobre_sociedades_a_ingresar() -> None:
    result = cases.simulate_corporate_tax(cases.CASE_B_INPUT)
    assert result == cases.CASE_B.esperado
    # A mano: 80.000 + 2.000 = 82.000; 25 % = 20.500; 20.500 - 6.000 - 500 = 14.000.
    assert result["base_imponible"] == "82000.00" and result["cuota"] == "20500.00"
    assert result["a_ingresar"] == "14000.00"
    # La sanción no deducible eleva la cuota en 500 y la empresa ya adelantó 6.500.
    assert (
        result["efecto_de_la_sancion_en_la_cuota"] == "500.00" and result["adelantado"] == "6500.00"
    )


def test_caso_b_un_tipo_con_decimales_no_pierde_centimos() -> None:
    odd = cases.CorporateTaxCase(D("1000.10"), D("0.00"), D("17"), D("0.00"), D("0.00"))
    # 1.000,10 por 17 % = 170,017 -> 170,02 (redondeo al céntimo, no coma flotante).
    assert cases.simulate_corporate_tax(odd)["cuota"] == "170.02"


def test_caso_d_los_dos_pagos_cierran_la_deuda() -> None:
    declared = D(cases.CASE_D.esperado["declarado"])
    payments = [amount for _, _, amount in cases.CASE_D_PAYMENTS]
    both = cases.settle_debt(declared, payments)
    assert both == {"declarado": "3200.00", "pagado": "3200.00", "pendiente": "0.00"}
    # Solo el primer justificante: 2.000 identificados y 1.200 pendientes de acreditar.
    one = cases.settle_debt(declared, payments[:1])
    assert (
        one["pagado"] == "2000.00"
        and one["pendiente"] == cases.CASE_D.esperado["pendiente_con_un_pago"]
    )


def test_la_version_eficaz_de_un_caso_con_correccion(
    db: tuple[Engine, str], client: TestClient, auth_headers: dict[str, str]
) -> None:
    engine, tenant, headers = fixture(db, client, auth_headers)
    cases.load_case_a(engine, tenant, client, headers)
    # La empresa presenta después una sustitutiva con la cuota del libro: el residuo se cierra.
    response = client.post(
        "/bi-plus/fiscal/declaraciones",
        headers=headers,
        json={
            "empresa": 1,
            "modelo": "303",
            "ejercicio": cases.YEAR,
            "periodo": "3T",
            "tipo": "sustitutiva",
            "fecha_presentacion": f"{cases.YEAR}-11-05",
            "casillas": [{"casilla": cases.BOX_QUOTA, "importe": "12810.00"}],
        },
    )
    assert response.status_code == 200
    import uuid

    from sqlalchemy.orm import Session

    with Session(engine) as session:
        version = declaraciones.effective(session, uuid.UUID(tenant), 1, "303", cases.YEAR, "3T")
    assert version is not None
    # 12.810, no 12.600 + 12.810.
    assert version["casillas"] == [{"casilla": cases.BOX_QUOTA, "importe": "12810.00"}]


# --- La fábrica es solo de pruebas ------------------------------------------------------------


def test_la_fabrica_se_niega_a_escribir_en_una_base_remota() -> None:
    remote = create_engine("postgresql+psycopg://u:p@db.example.com:5432/produccion")
    with pytest.raises(cases.NotATestDatabase):
        cases.ensure_test_database(remote)
    cases.ensure_test_database(create_engine("postgresql+psycopg://u:p@localhost:5433/test"))
    cases.ensure_test_database(create_engine("postgresql+psycopg:///test"))


def test_ningun_modulo_del_producto_importa_codigo_de_pruebas() -> None:
    offenders: list[str] = []
    for path in sorted(ENGINE_DIR.rglob("*.py")):
        tree = ast.parse(path.read_text(encoding="utf-8"))
        for node in ast.walk(tree):
            names: list[str] = []
            if isinstance(node, ast.Import):
                names = [alias.name for alias in node.names]
            elif isinstance(node, ast.ImportFrom) and node.module:
                names = [node.module]
            if any(name == "tests" or name.startswith("tests.") for name in names):
                offenders.append(f"{path.relative_to(ENGINE_DIR)}: {', '.join(names)}")
    assert offenders == []


def test_el_producto_no_tiene_modo_demo_ni_datos_ficticios() -> None:
    forbidden = ("fiscal_cases", "demo-empresa", "modo demo", "datos ficticios", "MODE=DEMO")
    hits = [
        f"{path.relative_to(ENGINE_DIR)}: {word}"
        for path in sorted(ENGINE_DIR.rglob("*.py"))
        for word in forbidden
        if word.lower() in path.read_text(encoding="utf-8").lower()
    ]
    assert hits == [], hits
