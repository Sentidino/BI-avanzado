"""Controles de IVA (05b-8): F04, libro contra la declaración del 303, y F10, rectificativas."""

from datetime import date, timedelta
from decimal import Decimal

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import Engine, text

from engine.bi_plus.declaraciones import period_bounds
from tests.support import fiscal_cases as cases
from tests.support.crm import insert
from tests.test_bi_plus_fiscal import company, settings
from tests.test_bi_plus_resultados import findings, prepare, run

D = Decimal
TODAY = date.today()
BOXES = "/bi-plus/fiscal/casillas"
DECLARATIONS = "/bi-plus/fiscal/declaraciones"
PERIOD = f"303|{cases.YEAR}-3T"


@pytest.fixture
def base(
    db: tuple[Engine, str], client: TestClient, auth_headers: dict[str, str]
) -> tuple[Engine, str, TestClient, dict[str, str]]:
    engine, tenant = db
    prepare(engine, tenant, ledger=False)
    company(engine, tenant)
    return engine, tenant, client, {**auth_headers, "X-Tenant-Id": tenant}


def huellas(engine: Engine, tenant: str, rule: str) -> list[str]:
    with engine.connect() as conn:
        rows = conn.execute(
            text(
                "SELECT huella FROM audit_findings WHERE tenant_id = :t AND regla = :r ORDER BY 1"
            ),
            {"t": tenant, "r": rule},
        )
        return [r[0] for r in rows]


def map_boxes(
    client: TestClient, headers: dict[str, str], boxes: list[str], since: str = "2000-01-01"
) -> None:
    response = client.put(
        BOXES,
        headers=headers,
        json={
            "modelo": "303",
            "concepto": "cuota_devengada",
            "casillas": boxes,
            "vigente_desde": since,
        },
    )
    assert response.status_code == 200, response.text


def ready(
    base: tuple[Engine, str, TestClient, dict[str, str]],
) -> tuple[Engine, str, TestClient, dict[str, str]]:
    """Caso A completo: facturas, declaración del 303, perfil estatal y casillas indicadas."""
    engine, tenant, client, headers = base
    settings(client, headers, "peninsula_baleares")
    cases.load_case_a(engine, tenant, client, headers)
    map_boxes(client, headers, [cases.BOX_QUOTA])
    return base


def test_los_periodos_de_una_declaracion() -> None:
    assert period_bounds(2026, "3T") == (date(2026, 7, 1), date(2026, 9, 30))
    assert period_bounds(2026, "4T") == (date(2026, 10, 1), date(2026, 12, 31))
    assert period_bounds(2024, "02") == (date(2024, 2, 1), date(2024, 2, 29))
    assert period_bounds(2026, "12") == (date(2026, 12, 1), date(2026, 12, 31))
    # Anual y pagos fraccionados no se concilian con este control.
    assert period_bounds(2026, "0A") is None and period_bounds(2026, "1P") is None


def test_f04_sin_declaracion_o_sin_casillas_no_se_prueba(
    base: tuple[Engine, str, TestClient, dict[str, str]],
) -> None:
    engine, tenant, client, headers = base
    settings(client, headers, "peninsula_baleares")
    cases.load_case_a(engine, tenant, client, headers, declare=False)
    result = run(engine, tenant)["F04"]
    # El libro tiene 12.810 de cuota, pero sin declaración no hay residuo: ni cero ni 12.810.
    assert result["estado"] == "no_probado" and "declaraciones" in result["motivo"]
    cases.declare_case_a(client, headers)
    result = run(engine, tenant)["F04"]
    assert result["estado"] == "no_probado" and "casillas" in result["motivo"]
    assert result["poblacion"] == 1 and result["evaluados"] == 0


def test_f04_caso_a_deja_un_residuo_de_210_con_la_pista_de_la_factura(
    base: tuple[Engine, str, TestClient, dict[str, str]],
) -> None:
    engine, tenant, _, _ = ready(base)
    result = run(engine, tenant)["F04"]
    assert result["estado"] == "incidencia" and (result["poblacion"], result["evaluados"]) == (1, 1)
    [finding] = findings(engine, tenant, "F04")
    assert huellas(engine, tenant, "F04") == [f"F04|1|{PERIOD}"]
    assert finding["importe_observado"] == "210.00" and finding["severidad"] == "alta"
    facts = " ".join(finding["hechos"])
    # A mano: 4.000 + 3.500 + 2.800 + 2.300 + 210 = 12.810; declarado 12.600; residuo 210.
    assert "12810.00" in facts and "12600.00" in facts and "210.00" in facts
    assert "explicada con documentación: 0,00" in facts
    assert "pista aritmética, no una causa" in facts
    assert [e["referencia"] for e in finding["evidencia"]] == ["V-184"]
    assert any("sustitutiva" in h for h in finding["hipotesis"])


def test_f04_se_cierra_cuando_la_declaracion_corregida_cuadra(
    base: tuple[Engine, str, TestClient, dict[str, str]],
) -> None:
    engine, tenant, client, headers = ready(base)
    assert run(engine, tenant)["F04"]["estado"] == "incidencia"
    corrected = {
        "empresa": 1,
        "modelo": "303",
        "ejercicio": cases.YEAR,
        "periodo": "3T",
        "tipo": "sustitutiva",
        "fecha_presentacion": f"{cases.YEAR}-11-05",
        "casillas": [{"casilla": cases.BOX_QUOTA, "importe": "12810.00"}],
    }
    assert client.post(DECLARATIONS, headers=headers, json=corrected).status_code == 200
    # Vale la sustitutiva (12.810), no el original más la sustitutiva.
    assert run(engine, tenant)["F04"]["estado"] == "conforme"


def test_f04_suma_varias_casillas_y_exige_que_esten_todas(
    base: tuple[Engine, str, TestClient, dict[str, str]],
) -> None:
    engine, tenant, client, headers = ready(base)
    # Dos casillas que suman lo mismo que antes: 12.000 + 600 = 12.600.
    headers_with = headers
    for box, amount in (("A1", "12000.00"), ("A2", "600.00")):
        client.post(
            DECLARATIONS,
            headers=headers_with,
            json={
                "empresa": 1,
                "modelo": "303",
                "ejercicio": cases.YEAR,
                "periodo": "2T",
                "tipo": "original" if box == "A1" else "complementaria",
                "alcance": "completa" if box == "A1" else "incremental",
                "fecha_presentacion": f"{cases.YEAR}-07-{20 if box == 'A1' else 21}",
                "casillas": [{"casilla": box, "importe": amount}],
            },
        )
    # La complementaria incremental no puede abrir una casilla nueva: el periodo 2T queda solo con A1.
    map_boxes(client, headers, ["A1", "A2"])
    result = run(engine, tenant)["F04"]
    # 3T no tiene A1 ni A2 y 2T no tiene A2: ningún periodo se puede evaluar.
    assert result["estado"] == "no_probado" and result["evaluados"] == 0
    assert "sin las casillas" in result["motivo"]


def test_f04_respeta_la_materialidad_del_cliente(
    base: tuple[Engine, str, TestClient, dict[str, str]],
) -> None:
    engine, tenant, client, headers = ready(base)
    response = client.put(
        "/bi-plus/ajustes", headers=headers, json={"materialidad": "500", "marco": "pgc"}
    )
    assert response.status_code == 200
    result = run(engine, tenant)["F04"]
    # 210 < 500: la diferencia no abre hallazgo, pero queda dicho.
    assert result["estado"] == "conforme" and "inferior a la materialidad" in result["motivo"]
    assert findings(engine, tenant, "F04") == []


def test_f04_sin_perfil_o_en_regimen_foral_no_concilia(
    db: tuple[Engine, str], client: TestClient, auth_headers: dict[str, str]
) -> None:
    engine, tenant = db
    headers = {**auth_headers, "X-Tenant-Id": tenant}
    prepare(engine, tenant, ledger=False)
    company(engine, tenant)
    cases.load_case_a(engine, tenant, client, headers)
    map_boxes(client, headers, [cases.BOX_QUOTA])
    # Sin territorio fiscal de la empresa: no probado.
    sin_perfil = run(engine, tenant)["F04"]
    assert sin_perfil["estado"] == "no_probado" and "sin territorio fiscal" in sin_perfil["motivo"]
    # Régimen foral: el IVA estatal no aplica.
    settings(client, headers, "navarra")
    foral = run(engine, tenant)["F04"]
    assert foral["estado"] == "no_aplica" and "donde no aplica el IVA estatal" in foral["motivo"]


def test_f04_usa_las_casillas_vigentes_en_el_periodo(
    base: tuple[Engine, str, TestClient, dict[str, str]],
) -> None:
    engine, tenant, client, headers = base
    settings(client, headers, "peninsula_baleares")
    cases.load_case_a(engine, tenant, client, headers)
    # La correspondencia solo empieza después del periodo: no se le aplica retroactivamente.
    map_boxes(client, headers, [cases.BOX_QUOTA], since=f"{cases.YEAR + 1}-01-01")
    result = run(engine, tenant)["F04"]
    assert (
        result["estado"] == "no_probado" and "anteriores a la correspondencia" in result["motivo"]
    )


def test_correspondencia_de_casillas_validaciones_e_historial(
    base: tuple[Engine, str, TestClient, dict[str, str]],
) -> None:
    _, _, client, headers = base
    empty = client.get(BOXES, headers=headers).json()
    assert empty["mapas"][0]["modelo"] == "303" and empty["mapas"][0]["historial"] == []
    body = {"modelo": "303", "concepto": "cuota_devengada", "vigente_desde": "2026-01-01"}
    for boxes in ([], ["07", "07"], ["no válida!"], ["x"] * 41):
        assert (
            client.put(BOXES, headers=headers, json={**body, "casillas": boxes}).status_code == 422
        )
    assert (
        client.put(
            BOXES, headers=headers, json={**body, "modelo": "111", "casillas": ["1"]}
        ).status_code
        == 422
    )
    map_boxes(client, headers, ["27"], since="2026-01-01")
    map_boxes(client, headers, ["27", "28"], since="2027-01-01")
    # La misma fecha corrige; otra añade.
    map_boxes(client, headers, ["29"], since="2027-01-01")
    history = client.get(BOXES, headers=headers).json()["mapas"][0]["historial"]
    assert [(h["vigente_desde"], h["casillas"]) for h in history] == [
        ("2027-01-01", ["29"]),
        ("2026-01-01", ["27"]),
    ]


# --- F10 ----------------------------------------------------------------------------------------


def refund(
    engine: Engine,
    tenant: str,
    odoo_id: int,
    kind: str,
    vat: str,
    *,
    origin: int | None = 1,
    company_id: int = 1,
) -> None:
    """Rectificativa con su línea de IVA: saldo positivo = al debe, negativo = al haber."""
    day = TODAY - timedelta(days=30)
    account = 477000 if kind == "out_refund" else 472000
    insert(
        engine, "raw.account_move", tenant_id=tenant, odoo_id=odoo_id, name=f"R/{odoo_id}",
        move_type=kind, state="posted", date=day, company_id=company_id, amount_tax=D("21.00"),
        reversed_entry_id=origin,
    )  # fmt: skip
    amount = D(vat)
    insert(
        engine, "raw.account_move_line", tenant_id=tenant, odoo_id=odoo_id * 10, move_id=odoo_id,
        date=day, company_id=company_id, parent_state="posted", account_id=account, journal_id=1,
        debit=max(amount, D(0)), credit=max(-amount, D(0)), balance=amount, display_type="tax",
    )  # fmt: skip


@pytest.fixture
def refunds(
    base: tuple[Engine, str, TestClient, dict[str, str]],
) -> tuple[Engine, str, TestClient, dict[str, str]]:
    engine, tenant, client, headers = base
    settings(client, headers, "peninsula_baleares")
    for account_id, code, name in (
        (477000, "477000", "IVA repercutido"),
        (472000, "472000", "IVA soportado"),
    ):
        insert(
            engine, "raw.account_account", tenant_id=tenant, odoo_id=account_id, code=code,
            name=name, account_type="liability_current",
        )  # fmt: skip
    return base


def test_f10_sin_rectificativas_no_aplica(
    refunds: tuple[Engine, str, TestClient, dict[str, str]],
) -> None:
    engine, tenant, _, _ = refunds
    assert run(engine, tenant)["F10"]["estado"] == "no_aplica"


def test_f10_conforme_si_el_iva_reduce_y_hay_factura_de_origen(
    refunds: tuple[Engine, str, TestClient, dict[str, str]],
) -> None:
    engine, tenant, _, _ = refunds
    refund(engine, tenant, 1, "out_refund", "21.00")  # 477 al debe: reduce lo repercutido
    refund(engine, tenant, 2, "in_refund", "-21.00")  # 472 al haber: reduce lo soportado
    result = run(engine, tenant)["F10"]
    assert result["estado"] == "conforme" and result["poblacion"] == 2


def test_f10_detecta_la_cuota_en_sentido_contrario(
    refunds: tuple[Engine, str, TestClient, dict[str, str]],
) -> None:
    engine, tenant, _, _ = refunds
    refund(engine, tenant, 1, "out_refund", "-21.00")  # 477 al haber: suma en vez de restar
    refund(engine, tenant, 2, "in_refund", "10.50")  # 472 al debe: suma en vez de restar
    refund(engine, tenant, 3, "out_refund", "5.00")  # correcta
    result = run(engine, tenant)["F10"]
    assert result["estado"] == "incidencia" and result["poblacion"] == 3
    [finding] = findings(engine, tenant, "F10")
    assert huellas(engine, tenant, "F10") == ["F10|1|signo_de_la_cuota"]
    assert finding["naturaleza"] == "error_confirmado" and finding["importe_observado"] == "31.50"
    assert sorted(e["registro_id"] for e in finding["evidencia"]) == [1, 2]


def test_f10_una_rectificativa_sin_origen_es_una_mejora_de_trazabilidad(
    refunds: tuple[Engine, str, TestClient, dict[str, str]],
) -> None:
    engine, tenant, _, _ = refunds
    refund(engine, tenant, 1, "out_refund", "21.00", origin=None)
    result = run(engine, tenant)["F10"]
    assert result["estado"] == "revision"
    [finding] = findings(engine, tenant, "F10")
    assert huellas(engine, tenant, "F10") == ["F10|1|sin_factura_de_origen"]
    assert finding["naturaleza"] == "mejora" and finding["severidad"] == "leve"
    assert finding["importe_observado"] is None


def test_f10_no_evalua_empresas_sin_iva_estatal(
    refunds: tuple[Engine, str, TestClient, dict[str, str]],
) -> None:
    engine, tenant, client, headers = refunds
    settings(client, headers, "canarias")
    refund(engine, tenant, 1, "out_refund", "-21.00")
    result = run(engine, tenant)["F10"]
    assert result["estado"] == "no_aplica" and "sin IVA estatal" in result["motivo"]


def test_las_reglas_nuevas_dejan_un_registro_por_ejecucion(
    base: tuple[Engine, str, TestClient, dict[str, str]],
) -> None:
    engine, tenant, _, _ = ready(base)
    run(engine, tenant)
    with engine.connect() as conn:
        versions = conn.execute(
            text(
                "SELECT regla, version FROM audit_rule_results WHERE regla IN ('F04', 'F10') ORDER BY 1"
            )
        ).all()
    assert [tuple(v) for v in versions] == [("F04", 1), ("F10", 1)]
