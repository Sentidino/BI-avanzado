"""Control de retenciones (05b-9): F06, retenciones contabilizadas contra los modelos 111 y 115."""

from decimal import Decimal

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import Engine, text

from tests.support import fiscal_cases as cases
from tests.support.crm import insert
from tests.test_bi_plus_fiscal import company, settings
from tests.test_bi_plus_resultados import findings, prepare, run

D = Decimal
BOXES = "/bi-plus/fiscal/casillas"
PERIOD = f"111|{cases.YEAR}-2T"


@pytest.fixture
def base(
    db: tuple[Engine, str], client: TestClient, auth_headers: dict[str, str]
) -> tuple[Engine, str, TestClient, dict[str, str]]:
    engine, tenant = db
    prepare(engine, tenant, ledger=False)
    company(engine, tenant)
    return engine, tenant, client, {**auth_headers, "X-Tenant-Id": tenant}


def map_withholdings(
    client: TestClient,
    headers: dict[str, str],
    *,
    model: str = "111",
    boxes: list[str] | None = None,
    accounts: list[str] | None = None,
    since: str = "2000-01-01",
) -> None:
    response = client.put(
        BOXES,
        headers=headers,
        json={
            "modelo": model,
            "concepto": "retenciones",
            "casillas": boxes or [cases.BOX_WITHHOLDINGS],
            "cuentas": accounts or [cases.ACCOUNT_WITHHOLDINGS],
            "vigente_desde": since,
        },
    )
    assert response.status_code == 200, response.text


def huellas(engine: Engine, tenant: str) -> list[str]:
    with engine.connect() as conn:
        rows = conn.execute(
            text("SELECT huella FROM audit_findings WHERE tenant_id = :t AND regla = 'F06'"),
            {"t": tenant},
        )
        return [r[0] for r in rows]


def test_f06_sin_declaracion_o_sin_correspondencia_no_se_prueba(
    base: tuple[Engine, str, TestClient, dict[str, str]],
) -> None:
    engine, tenant, client, headers = base
    settings(client, headers, "peninsula_baleares")
    cases.load_case_d_ledger(engine, tenant)
    result = run(engine, tenant)["F06"]
    assert result["estado"] == "no_probado" and "declaraciones" in result["motivo"]
    cases.declare_case_d(client, headers)
    result = run(engine, tenant)["F06"]
    assert result["estado"] == "no_probado" and "cuentas del libro" in result["motivo"]
    assert (result["poblacion"], result["evaluados"]) == (1, 0)


def test_f06_conforme_si_el_libro_coincide_con_lo_declarado(
    base: tuple[Engine, str, TestClient, dict[str, str]],
) -> None:
    engine, tenant, client, headers = base
    settings(client, headers, "peninsula_baleares")
    cases.load_case_d_ledger(engine, tenant)
    cases.declare_case_d(client, headers)
    map_withholdings(client, headers)
    # A mano: 1.800 + 900 + 300 + 200 = 3.200 contabilizados; declarados 3.200.
    result = run(engine, tenant)["F06"]
    assert result["estado"] == "conforme" and (result["poblacion"], result["evaluados"]) == (1, 1)


def test_f06_una_declaracion_de_3000_deja_un_residuo_de_200_con_su_pista(
    base: tuple[Engine, str, TestClient, dict[str, str]],
) -> None:
    engine, tenant, client, headers = base
    settings(client, headers, "peninsula_baleares")
    cases.load_case_d_ledger(engine, tenant)
    cases.declare_case_d(client, headers, amount="3000.00")
    map_withholdings(client, headers)
    assert run(engine, tenant)["F06"]["estado"] == "incidencia"
    [finding] = findings(engine, tenant, "F06")
    assert huellas(engine, tenant) == [f"F06|1|{PERIOD}"]
    assert finding["importe_observado"] == "200.00" and finding["severidad"] == "alta"
    facts = " ".join(finding["hechos"])
    assert "3200.00" in facts and "3000.00" in facts and "200.00" in facts
    assert "el haber de las cuentas" in facts.replace(
        "(haber de las cuentas", "el haber de las cuentas"
    )
    assert "pista aritmética, no una causa" in facts
    assert [e["referencia"] for e in finding["evidencia"]] == ["PRO/0602"]
    # El debe (pagos a Hacienda) no cuenta: pagar 3.200 no cambia lo contabilizado como practicado.
    insert(
        engine, "raw.account_move_line", tenant_id=tenant, odoo_id=9900, move_id=9900,
        move_name="BNK/1", date=cases.CASE_D_WITHHOLDINGS[0][1], company_id=1,
        parent_state="posted", account_id=475100, journal_id=1, debit=D("3200.00"),
        credit=D(0), balance=D("3200.00"),
    )  # fmt: skip
    run(engine, tenant)
    [again] = findings(engine, tenant, "F06")
    assert again["importe_observado"] == "200.00"


def test_f06_se_cierra_con_una_sustitutiva_que_cuadra(
    base: tuple[Engine, str, TestClient, dict[str, str]],
) -> None:
    engine, tenant, client, headers = base
    settings(client, headers, "peninsula_baleares")
    cases.load_case_d_ledger(engine, tenant)
    cases.declare_case_d(client, headers, amount="3000.00")
    map_withholdings(client, headers)
    assert run(engine, tenant)["F06"]["estado"] == "incidencia"
    cases.declare_case_d(client, headers, amount="3200.00", kind="sustitutiva")
    # Vale la sustitutiva (3.200), no el original más la sustitutiva.
    assert run(engine, tenant)["F06"]["estado"] == "conforme"


def test_f06_el_modelo_115_y_el_111_no_se_mezclan(
    base: tuple[Engine, str, TestClient, dict[str, str]],
) -> None:
    engine, tenant, client, headers = base
    settings(client, headers, "peninsula_baleares")
    cases.load_case_d_ledger(engine, tenant)
    cases.declare_case_d(client, headers)
    # El cliente indica que las cuentas 4751 son del 111 y que el 115 usa otras que no tienen movimientos.
    map_withholdings(client, headers)
    map_withholdings(client, headers, model="115", boxes=["R1"], accounts=["4752"])
    client.post(
        "/bi-plus/fiscal/declaraciones",
        headers=headers,
        json={
            "empresa": 1,
            "modelo": "115",
            "ejercicio": cases.YEAR,
            "periodo": "2T",
            "tipo": "original",
            "fecha_presentacion": f"{cases.YEAR}-07-20",
            "casillas": [{"casilla": "R1", "importe": "0.00"}],
        },
    )
    # 111: libro 3.200 = declarado 3.200. 115: libro 0,00 (4752 sin movimientos) = declarado 0,00.
    result = run(engine, tenant)["F06"]
    assert result["estado"] == "conforme" and (result["poblacion"], result["evaluados"]) == (2, 2)


def test_f06_no_evalua_sin_perfil_ni_en_regimen_foral(
    base: tuple[Engine, str, TestClient, dict[str, str]],
) -> None:
    engine, tenant, client, headers = base
    cases.load_case_d_ledger(engine, tenant)
    cases.declare_case_d(client, headers, amount="3000.00")
    map_withholdings(client, headers)
    sin_perfil = run(engine, tenant)["F06"]
    assert sin_perfil["estado"] == "no_probado" and "sin territorio fiscal" in sin_perfil["motivo"]
    settings(client, headers, "gipuzkoa")
    foral = run(engine, tenant)["F06"]
    assert (
        foral["estado"] == "no_aplica" and "donde no aplica la hacienda estatal" in foral["motivo"]
    )
    # Canarias no es régimen foral: las retenciones de IRPF las gestiona la hacienda estatal.
    settings(client, headers, "canarias")
    assert run(engine, tenant)["F06"]["estado"] == "incidencia"


def test_f06_respeta_la_materialidad_y_las_casillas_que_faltan(
    base: tuple[Engine, str, TestClient, dict[str, str]],
) -> None:
    engine, tenant, client, headers = base
    settings(client, headers, "peninsula_baleares")
    cases.load_case_d_ledger(engine, tenant)
    cases.declare_case_d(client, headers, amount="3000.00")
    map_withholdings(client, headers, boxes=[cases.BOX_WITHHOLDINGS, "FALTA"])
    missing = run(engine, tenant)["F06"]
    assert missing["estado"] == "no_probado" and "sin las casillas FALTA" in missing["motivo"]
    map_withholdings(client, headers)
    client.put("/bi-plus/ajustes", headers=headers, json={"materialidad": "500", "marco": "pgc"})
    small = run(engine, tenant)["F06"]
    assert small["estado"] == "conforme" and "inferior a la materialidad" in small["motivo"]


def test_correspondencia_de_retenciones_validaciones(
    base: tuple[Engine, str, TestClient, dict[str, str]],
) -> None:
    _, _, client, headers = base
    maps = {
        (m["modelo"], m["concepto"]): m for m in client.get(BOXES, headers=headers).json()["mapas"]
    }
    assert maps[("111", "retenciones")]["necesita_cuentas"] is True
    assert maps[("303", "cuota_devengada")]["necesita_cuentas"] is False
    body = {
        "modelo": "111",
        "concepto": "retenciones",
        "casillas": ["1"],
        "vigente_desde": "2026-01-01",
    }
    # Las retenciones necesitan cuentas, y estas son prefijos numéricos sin repetir.
    for accounts in (None, [], ["4751", "4751"], ["47x"], ["1" * 11]):
        response = client.put(BOXES, headers=headers, json={**body, "cuentas": accounts})
        assert response.status_code == 422, accounts
    # Una pareja modelo-concepto que no existe se rechaza; el 303 no admite cuentas.
    bad = {**body, "modelo": "303", "cuentas": ["477"]}
    assert client.put(BOXES, headers=headers, json=bad).status_code == 422
    mixed = {**body, "concepto": "cuota_devengada", "cuentas": ["4751"]}
    assert client.put(BOXES, headers=headers, json=mixed).status_code == 422
    ok = client.put(BOXES, headers=headers, json={**body, "cuentas": ["4751", "47510"]})
    assert ok.status_code == 200
    saved = {(m["modelo"], m["concepto"]): m for m in ok.json()["mapas"]}[("111", "retenciones")]
    assert saved["historial"][0]["cuentas"] == ["4751", "47510"]
