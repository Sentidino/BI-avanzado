"""Puente fiscal del impuesto sobre sociedades y F08 (05b-10), con el caso B de la guía."""

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import Engine, text

from tests.support import fiscal_cases as cases
from tests.test_bi_plus_fiscal import settings
from tests.test_bi_plus_resultados import findings, prepare, run

YEAR = cases.CASE_B_YEAR
BRIDGE = "/bi-plus/fiscal/sociedades"
ADJUSTMENTS = f"{BRIDGE}/ajustes"
BOXES = "/bi-plus/fiscal/casillas"
PARAMETERS = "/bi-plus/fiscal/parametros/ajustes"


@pytest.fixture
def base(
    db: tuple[Engine, str], client: TestClient, auth_headers: dict[str, str]
) -> tuple[Engine, str, TestClient, dict[str, str]]:
    engine, tenant = db
    prepare(engine, tenant)  # libro de pruebas: 700,00 de resultado en 2025 para la empresa 1
    cases.load_case_b_ledger(engine, tenant)
    headers = {**auth_headers, "X-Tenant-Id": tenant}
    settings(client, headers, "peninsula_baleares")
    return engine, tenant, client, headers


def adjust(
    client: TestClient,
    headers: dict[str, str],
    kind: str,
    concept: str,
    amount: str,
    support: str = "Resolución sancionadora del expediente 2025/17.",
) -> int:
    response = client.post(
        ADJUSTMENTS,
        headers=headers,
        json={
            "empresa": 1,
            "ejercicio": YEAR,
            "tipo": kind,
            "concepto": concept,
            "importe": amount,
            "soporte": support,
        },
    )
    assert response.status_code == 200, response.text
    return int(response.json()["id"])


def case_b_inputs(client: TestClient, headers: dict[str, str]) -> None:
    adjust(client, headers, "ajuste_base", "Sanción contabilizada como gasto", "2000.00")
    adjust(
        client,
        headers,
        "pago_a_cuenta",
        "Pagos fraccionados del ejercicio",
        "6000.00",
        "Modelos 202 presentados.",
    )
    adjust(
        client,
        headers,
        "pago_a_cuenta",
        "Retenciones soportadas",
        "500.00",
        "Certificados de retenciones.",
    )


def rate(client: TestClient, headers: dict[str, str], value: str = "25") -> None:
    response = client.post(
        PARAMETERS,
        headers=headers,
        json={
            "parametro": "is.tipo_general",
            "valor": value,
            "vigente_desde": "2000-01-01",
            "motivo": "Tipo del ejemplo confirmado por la asesoría del cliente.",
        },
    )
    assert response.status_code == 200, response.text


def bridge(client: TestClient, headers: dict[str, str]) -> dict[str, object]:
    response = client.get(BRIDGE, headers=headers, params={"empresa": 1, "ejercicio": YEAR})
    assert response.status_code == 200, response.text
    return response.json()["puente"]  # type: ignore[no-any-return]


def mapping(client: TestClient, headers: dict[str, str], concept: str, box: str) -> None:
    response = client.put(
        BOXES,
        headers=headers,
        json={
            "modelo": "200",
            "concepto": concept,
            "casillas": [box],
            "vigente_desde": "2000-01-01",
        },
    )
    assert response.status_code == 200, response.text


def test_el_puente_sin_ajustes_parte_del_resultado_del_libro(
    base: tuple[Engine, str, TestClient, dict[str, str]],
) -> None:
    _, _, client, headers = base
    puente = bridge(client, headers)
    # 700,00 del libro de pruebas + 79.300,00 del caso = 80.000,00; sin ajustes, base = resultado.
    assert puente["resultado_contable"] == "80000.00" and puente["base_imponible"] == "80000.00"
    assert puente["total_ajustes"] == "0.00" and puente["ajustes"] == []
    # Sin tipo verificado ni ajuste del cliente, la cuota y el importe a ingresar no se evalúan.
    assert puente["cuota"] is None and puente["a_ingresar"] is None
    assert puente["tipo"]["valor"] is None and "borrador" in puente["tipo"]["motivo"]  # type: ignore[index]


def test_caso_b_14000_a_ingresar_con_tipo_del_cliente(
    base: tuple[Engine, str, TestClient, dict[str, str]],
) -> None:
    _, _, client, headers = base
    case_b_inputs(client, headers)
    rate(client, headers)
    puente = bridge(client, headers)
    expected = cases.simulate_corporate_tax(cases.CASE_B_INPUT)
    # A mano: 80.000 + 2.000 = 82.000; 25 % = 20.500; 20.500 - 6.000 - 500 = 14.000.
    assert puente["base_imponible"] == expected["base_imponible"] == "82000.00"
    assert puente["cuota"] == expected["cuota"] == "20500.00"
    assert puente["total_pagos"] == expected["adelantado"] == "6500.00"
    assert puente["a_ingresar"] == expected["a_ingresar"] == "14000.00"
    assert puente["tipo"]["origen"] == "cliente"  # type: ignore[index]


def test_un_ajuste_sin_soporte_no_existe(
    base: tuple[Engine, str, TestClient, dict[str, str]],
) -> None:
    _, _, client, headers = base
    body = {
        "empresa": 1,
        "ejercicio": YEAR,
        "tipo": "ajuste_base",
        "concepto": "Sanción",
        "importe": "2000.00",
    }
    assert (
        client.post(ADJUSTMENTS, headers=headers, json={**body, "soporte": "corto"}).status_code
        == 422
    )
    assert client.post(ADJUSTMENTS, headers=headers, json=body).status_code == 422
    ok = {**body, "soporte": "Resolución sancionadora del expediente 2025/17."}
    bad = (
        {**ok, "importe": "0.00"},
        {**ok, "importe": "10,50"},
        {**ok, "importe": "10.505"},
        {**ok, "importe": 10.5},
        {**ok, "tipo": "otro"},
        {**ok, "concepto": "x"},
        {**ok, "tipo": "pago_a_cuenta", "importe": "-500.00"},
        {**ok, "ejercicio": 1999},
    )
    for payload in bad:
        assert client.post(ADJUSTMENTS, headers=headers, json=payload).status_code == 422, payload
    assert client.post(ADJUSTMENTS, headers=headers, json={**ok, "empresa": 99}).status_code == 404
    assert bridge(client, headers)["ajustes"] == []


def test_un_ajuste_negativo_reduce_la_base_y_anular_lo_quita(
    base: tuple[Engine, str, TestClient, dict[str, str]],
) -> None:
    _, _, client, headers = base
    keep = adjust(client, headers, "ajuste_base", "Sanción", "2000.00")
    reduction = adjust(
        client,
        headers,
        "ajuste_base",
        "Reducción aplicable",
        "-500.50",
        "Cálculo del asesor, hoja 3.",
    )
    assert bridge(client, headers)["base_imponible"] == "81499.50"
    cancel = f"{ADJUSTMENTS}/{reduction}/anular"
    assert client.post(cancel, headers=headers, json={"motivo": "corto"}).status_code == 422
    assert (
        client.post(
            cancel, headers=headers, json={"motivo": "Cargada con el ejercicio equivocado."}
        ).status_code
        == 200
    )
    assert (
        client.post(
            cancel, headers=headers, json={"motivo": "Otra vez anulada, sin efecto."}
        ).status_code
        == 404
    )
    assert bridge(client, headers)["base_imponible"] == "82000.00"
    # La anulada sigue en el historial, con su motivo.
    history = client.get(BRIDGE, headers=headers, params={"empresa": 1, "ejercicio": YEAR}).json()[
        "historial"
    ]
    assert [(h["id"], h["anulado"]) for h in history] == [(keep, False), (reduction, True)]
    assert history[1]["motivo_anulacion"] == "Cargada con el ejercicio equivocado."


def test_sin_perfil_foral_o_sin_resultado_no_hay_puente(
    db: tuple[Engine, str], client: TestClient, auth_headers: dict[str, str]
) -> None:
    engine, tenant = db
    prepare(engine, tenant)
    headers = {**auth_headers, "X-Tenant-Id": tenant}
    sin_perfil = client.get(
        BRIDGE, headers=headers, params={"empresa": 1, "ejercicio": YEAR}
    ).json()
    assert sin_perfil["puente"] is None and "territorio fiscal" in sin_perfil["motivo"]
    settings(client, headers, "navarra")
    foral = client.get(BRIDGE, headers=headers, params={"empresa": 1, "ejercicio": YEAR}).json()
    assert foral["puente"] is None and "foral" in foral["motivo"]
    settings(client, headers, "peninsula_baleares")
    empty = client.get(BRIDGE, headers=headers, params={"empresa": 1, "ejercicio": 2010}).json()
    assert empty["puente"] is None and "No hay resultado contable" in empty["motivo"]
    assert client.get(BRIDGE, headers=headers, params={"empresa": 99}).status_code == 404


# --- F08 ----------------------------------------------------------------------------------------


def full_case(client: TestClient, headers: dict[str, str]) -> None:
    case_b_inputs(client, headers)
    rate(client, headers)
    mapping(client, headers, "resultado_contable", "RES")
    mapping(client, headers, "base_imponible", "BASE")
    mapping(client, headers, "a_ingresar", "ING")


def test_f08_sin_declaracion_o_sin_casillas_no_se_prueba(
    base: tuple[Engine, str, TestClient, dict[str, str]],
) -> None:
    engine, tenant, client, headers = base
    result = run(engine, tenant)["F08"]
    assert result["estado"] == "no_probado" and "modelo 200" in result["motivo"]
    cases.declare_case_b(client, headers, {"BASE": "82000.00"})
    result = run(engine, tenant)["F08"]
    assert result["estado"] == "no_probado" and "casillas del modelo 200" in result["motivo"]
    assert (result["poblacion"], result["evaluados"]) == (1, 0)


def test_f08_caso_b_conforme_cuando_la_declaracion_cuadra_con_el_puente(
    base: tuple[Engine, str, TestClient, dict[str, str]],
) -> None:
    engine, tenant, client, headers = base
    full_case(client, headers)
    cases.declare_case_b(
        client, headers, {"RES": "80000.00", "BASE": "82000.00", "ING": "14000.00"}
    )
    result = run(engine, tenant)["F08"]
    assert result["estado"] == "conforme" and (result["poblacion"], result["evaluados"]) == (3, 3)


def test_f08_una_base_sin_ajustes_con_soporte_se_senala(
    base: tuple[Engine, str, TestClient, dict[str, str]],
) -> None:
    engine, tenant, client, headers = base
    # Sin la sanción registrada: la declaración aparta la base del resultado y nada lo justifica.
    rate(client, headers)
    mapping(client, headers, "base_imponible", "BASE")
    cases.declare_case_b(client, headers, {"BASE": "82000.00"})
    assert run(engine, tenant)["F08"]["estado"] == "incidencia"
    [finding] = findings(engine, tenant, "F08")
    assert finding["importe_observado"] == "2000.00" and finding["severidad"] == "alta"
    facts = " ".join(finding["hechos"])
    assert "80000.00" in facts and "82000.00" in facts
    assert "2000.00 € no tienen soporte registrado" in facts
    # Registrado el ajuste con su soporte, el hallazgo desaparece.
    adjust(client, headers, "ajuste_base", "Sanción contabilizada como gasto", "2000.00")
    assert run(engine, tenant)["F08"]["estado"] == "conforme"


def test_f08_detecta_un_importe_a_ingresar_distinto_y_se_cierra_con_la_sustitutiva(
    base: tuple[Engine, str, TestClient, dict[str, str]],
) -> None:
    engine, tenant, client, headers = base
    full_case(client, headers)
    cases.declare_case_b(
        client, headers, {"RES": "80000.00", "BASE": "82000.00", "ING": "13500.00"}
    )
    result = run(engine, tenant)["F08"]
    assert result["estado"] == "incidencia" and (result["poblacion"], result["evaluados"]) == (3, 3)
    [finding] = findings(engine, tenant, "F08")
    assert finding["importe_observado"] == "500.00"
    with engine.connect() as conn:
        keys = [
            r[0]
            for r in conn.execute(text("SELECT huella FROM audit_findings WHERE regla = 'F08'"))
        ]
    assert keys == [f"F08|1|200|{YEAR}|a_ingresar"]
    assert "20500.00" in " ".join(finding["hechos"])
    # La sustitutiva con 14.000 cierra la diferencia: vale ella, no el original más ella.
    cases.declare_case_b(
        client,
        headers,
        {"RES": "80000.00", "BASE": "82000.00", "ING": "14000.00"},
        kind="sustitutiva",
    )
    assert run(engine, tenant)["F08"]["estado"] == "conforme"


def test_f08_sin_tipo_verificado_no_evalua_el_importe_a_ingresar(
    base: tuple[Engine, str, TestClient, dict[str, str]],
) -> None:
    engine, tenant, client, headers = base
    case_b_inputs(client, headers)
    mapping(client, headers, "base_imponible", "BASE")
    mapping(client, headers, "a_ingresar", "ING")
    cases.declare_case_b(client, headers, {"BASE": "82000.00", "ING": "14000.00"})
    result = run(engine, tenant)["F08"]
    # La base se concilia; el importe a ingresar, sin tipo verificado, no: no puede salir «conforme».
    assert result["estado"] == "no_probado"
    assert (result["poblacion"], result["evaluados"]) == (2, 1)
    assert "sin tipo de gravamen verificado" in result["motivo"]


def test_f08_respeta_materialidad_foral_y_casillas_que_faltan(
    base: tuple[Engine, str, TestClient, dict[str, str]],
) -> None:
    engine, tenant, client, headers = base
    full_case(client, headers)
    cases.declare_case_b(client, headers, {"BASE": "82000.00"})
    missing = run(engine, tenant)["F08"]
    assert missing["estado"] == "no_probado" and "sin las casillas RES" in missing["motivo"]
    cases.declare_case_b(
        client,
        headers,
        {"RES": "80000.00", "BASE": "82000.00", "ING": "13990.00"},
        kind="sustitutiva",
    )
    client.put("/bi-plus/ajustes", headers=headers, json={"materialidad": "500", "marco": "pgc"})
    small = run(engine, tenant)["F08"]
    assert small["estado"] == "conforme" and "inferior a la materialidad" in small["motivo"]
    settings(client, headers, "alava")
    foral = run(engine, tenant)["F08"]
    assert (
        foral["estado"] == "no_aplica" and "donde no aplica el impuesto estatal" in foral["motivo"]
    )


def test_el_modelo_200_tiene_tres_conceptos_con_su_correspondencia(
    base: tuple[Engine, str, TestClient, dict[str, str]],
) -> None:
    _, _, client, headers = base
    maps = {
        (m["modelo"], m["concepto"]): m for m in client.get(BOXES, headers=headers).json()["mapas"]
    }
    for concept, label in (
        ("resultado_contable", "resultado contable"),
        ("base_imponible", "base imponible"),
        ("a_ingresar", "importe a ingresar"),
    ):
        assert maps[("200", concept)]["etiqueta"] == label
        assert maps[("200", concept)]["necesita_cuentas"] is False
    # Las cuentas no se admiten en el 200: lo reconstruido sale del puente.
    body = {
        "modelo": "200",
        "concepto": "base_imponible",
        "casillas": ["1"],
        "cuentas": ["630"],
        "vigente_desde": "2026-01-01",
    }
    assert client.put(BOXES, headers=headers, json=body).status_code == 422
