"""Deuda tributaria y pagos (05b-12), con el caso D de la guía: 3.200 con pagos de 2.000 y 1.200."""

from datetime import date, timedelta
from decimal import Decimal
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import Engine, text

from engine.bi_plus.deuda import settle
from tests.support import fiscal_cases as cases
from tests.support.crm import insert
from tests.test_bi_plus_fiscal import company, settings

D = Decimal
URL = "/bi-plus/fiscal/deuda"
EVENTS = f"{URL}/eventos"
BOXES = "/bi-plus/fiscal/casillas"
TODAY = date.today()


@pytest.fixture
def base(
    db: tuple[Engine, str], client: TestClient, auth_headers: dict[str, str]
) -> tuple[Engine, str, TestClient, dict[str, str]]:
    engine, tenant = db
    company(engine, tenant)
    headers = {**auth_headers, "X-Tenant-Id": tenant}
    settings(client, headers, "peninsula_baleares")
    return engine, tenant, client, headers


def declare_debt(
    client: TestClient, headers: dict[str, str], amount: str = "3200.00", mapped: bool = True
) -> None:
    cases.declare_case_d(client, headers, amount=amount)
    if mapped:
        response = client.put(
            BOXES,
            headers=headers,
            json={
                "modelo": "111",
                "concepto": "a_ingresar",
                "casillas": [cases.BOX_WITHHOLDINGS],
                "vigente_desde": "2000-01-01",
            },
        )
        assert response.status_code == 200, response.text


def event(client: TestClient, headers: dict[str, str], kind: str = "pago", **extra: object) -> Any:
    payload = {
        "empresa": 1,
        "modelo": "111",
        "ejercicio": cases.YEAR,
        "periodo": "2T",
        "tipo": kind,
        "fecha": (TODAY - timedelta(days=10)).isoformat(),
        "importe": "2000.00",
        "referencia": "TRF-0001",
        "evidencia": "Justificante del cargo en la cuenta del banco.",
        **extra,
    }
    return client.post(EVENTS, headers=headers, json=payload)


def debt(client: TestClient, headers: dict[str, str]) -> dict[str, Any]:
    response = client.get(URL, headers=headers, params={"empresa": 1, "ejercicio": cases.YEAR})
    assert response.status_code == 200, response.text
    [period] = response.json()["deudas"]
    result: dict[str, Any] = period
    return result


def test_el_calculo_del_cierre_coincide_con_el_oraculo_del_caso_d() -> None:
    def pay(id_: int, amount: str, state: str = "acreditado", kind: str = "pago") -> dict[str, Any]:
        return {
            "id": id_, "tipo": kind, "estado": state, "importe": amount, "anulado": False,
            "fecha": "2026-01-15", "vence_nuevo": None,
        }  # fmt: skip

    declared = D(cases.CASE_D.esperado["declarado"])
    both = settle(declared, None, [pay(1, "2000.00"), pay(2, "1200.00")])
    expected = cases.settle_debt(declared, [D("2000.00"), D("1200.00")])
    assert (both["declarado"], both["pagado"], both["saldo"]) == (
        expected["declarado"],
        expected["pagado"],
        expected["pendiente"],
    )
    assert both["estado"] == "saldada"
    # Solo el primer pago acreditado: 2.000 identificados, 1.200 pendientes de acreditar.
    one = settle(declared, None, [pay(1, "2000.00"), pay(2, "1200.00", state="pendiente")])
    assert one["pagado"] == "2000.00" and one["pendiente_de_acreditar"] == "1200.00"
    assert (
        one["saldo"] == cases.CASE_D.esperado["pendiente_con_un_pago"]
        and one["estado"] == "pendiente"
    )
    # Sin declarar no hay saldo ni cero; un resultado a devolver no es deuda a ingresar.
    assert (
        settle(None, "Falta.", [])["estado"] == "sin_declarado"
        and settle(None, "Falta.", [])["saldo"] is None
    )
    assert settle(D("-50.00"), None, [])["estado"] == "sin_deuda"
    assert settle(D(0), None, [])["estado"] == "sin_deuda"
    # Pagar de más es un exceso, no una deuda negativa disfrazada de saldada.
    assert settle(declared, None, [pay(1, "3300.00")])["estado"] == "exceso"


def test_la_suma_de_centimos_es_exacta() -> None:
    def pay(id_: int, amount: str) -> dict[str, Any]:
        return {
            "id": id_, "tipo": "pago", "estado": "acreditado", "importe": amount, "anulado": False,
            "fecha": "2026-01-15", "vence_nuevo": None,
        }  # fmt: skip

    result = settle(D("0.60"), None, [pay(1, "0.10"), pay(2, "0.20"), pay(3, "0.30")])
    # 0,10 + 0,20 + 0,30 = 0,60 exacto: con coma flotante quedaría un resto de 1e-16.
    assert result["saldo"] == "0.00" and result["estado"] == "saldada"


def test_sin_declaracion_o_sin_casilla_no_hay_deuda_conocida(
    base: tuple[Engine, str, TestClient, dict[str, str]],
) -> None:
    _, _, client, headers = base
    assert client.get(URL, headers=headers).json()["deudas"] == []
    declare_debt(client, headers, mapped=False)
    period = debt(client, headers)
    assert period["estado"] == "sin_declarado" and "casilla" in str(period["motivo"])
    assert period["declarado"] is None and period["saldo"] is None
    # Sin declarado no se puede registrar nada sobre esa deuda.
    response = event(client, headers)
    assert response.status_code == 422 and "No se puede registrar" in response.json()["detail"]


def test_caso_d_dos_pagos_cierran_la_deuda_de_3200(
    base: tuple[Engine, str, TestClient, dict[str, str]],
) -> None:
    _, _, client, headers = base
    declare_debt(client, headers)
    assert debt(client, headers)["saldo"] == "3200.00"
    assert event(client, headers).status_code == 200
    middle = debt(client, headers)
    assert (
        middle["pagado"] == "2000.00"
        and middle["saldo"] == "1200.00"
        and middle["estado"] == "pendiente"
    )
    second = event(client, headers, importe="1200.00", referencia="TRF-0002")
    assert second.status_code == 200
    final = debt(client, headers)
    assert (
        final["pagado"] == "3200.00" and final["saldo"] == "0.00" and final["estado"] == "saldada"
    )


def test_un_pago_pendiente_de_acreditar_no_cuenta_y_se_acredita_despues(
    base: tuple[Engine, str, TestClient, dict[str, str]],
) -> None:
    _, _, client, headers = base
    declare_debt(client, headers)
    event(client, headers)
    pending = event(client, headers, importe="1200.00", referencia="ORD-DOM-7", estado="pendiente")
    assert pending.status_code == 200
    period = debt(client, headers)
    # Pago identificado: 2.000. Pendiente de acreditar: 1.200. Una domiciliación no es el cargo.
    assert period["pagado"] == "2000.00" and period["pendiente_de_acreditar"] == "1200.00"
    assert period["saldo"] == "1200.00" and period["estado"] == "pendiente"
    # Cuando llega el cargo se anula la orden y se registra el pago acreditado.
    order = pending.json()["id"]
    cancel = client.post(
        f"{EVENTS}/{order}/anular", headers=headers, json={"motivo": "Llegó el cargo efectivo."}
    )
    assert cancel.status_code == 200
    event(client, headers, importe="1200.00", referencia="CARGO-9")
    assert debt(client, headers)["estado"] == "saldada"


def test_un_aplazamiento_cambia_el_calendario_y_no_extingue_nada(
    base: tuple[Engine, str, TestClient, dict[str, str]],
) -> None:
    _, _, client, headers = base
    declare_debt(client, headers)
    new_due = (TODAY + timedelta(days=60)).isoformat()
    deferral = event(
        client, headers, "aplazamiento", importe="3200.00", referencia="ACUERDO-12", vence_nuevo=new_due,
        estado="pendiente",
    )  # fmt: skip
    assert deferral.status_code == 200
    period = debt(client, headers)
    assert period["saldo"] == "3200.00" and period["estado"] == "pendiente"
    assert period["aplazamiento"] == {"importe": "3200.00", "vence_nuevo": new_due}
    # Sin nueva fecha, o con una anterior, no es un aplazamiento; solo el aplazamiento lleva fecha.
    assert event(client, headers, "aplazamiento", referencia="ACUERDO-13").status_code == 422
    past = (TODAY - timedelta(days=11)).isoformat()
    assert event(client, headers, "aplazamiento", vence_nuevo=past).status_code == 422
    assert event(client, headers, "pago", vence_nuevo=new_due).status_code == 422


def test_compensacion_y_ajuste_cuentan_y_el_exceso_se_senala(
    base: tuple[Engine, str, TestClient, dict[str, str]],
) -> None:
    _, _, client, headers = base
    declare_debt(client, headers)
    event(client, headers, "compensacion", importe="500.00", referencia="COMP-1")
    event(
        client,
        headers,
        "ajuste",
        importe="-100.00",
        referencia="AJ-1",
        evidencia="Corrección de la liquidación aceptada.",
    )
    # 3.200 - 500 de compensación + (-100) de ajuste = 2.600.
    assert debt(client, headers)["saldo"] == "2600.00"
    event(client, headers, importe="2700.00", referencia="TRF-9")
    assert (
        debt(client, headers)["estado"] == "exceso" and debt(client, headers)["saldo"] == "-100.00"
    )


def test_validaciones_de_un_evento(base: tuple[Engine, str, TestClient, dict[str, str]]) -> None:
    _, _, client, headers = base
    declare_debt(client, headers)
    bad: list[dict[str, Any]] = [
        {"importe": "0.00"},
        {"importe": "-5.00"},  # solo un ajuste puede ser negativo
        {"importe": "10,50"},
        {"importe": "10.505"},
        {"importe": 10.5},
        {"referencia": "ab"},
        {"evidencia": "corta"},
        {"tipo": "otro"},
        {"periodo": "9X"},
        {"fecha": (TODAY + timedelta(days=1)).isoformat()},
        {"apunte_banco_id": 0},
    ]
    for extra in bad:
        assert event(client, headers, **extra).status_code == 422, extra
    assert event(client, headers, empresa=99).status_code == 404
    assert debt(client, headers)["pagado"] == "0.00"


def test_un_resultado_a_devolver_no_admite_pagos(
    base: tuple[Engine, str, TestClient, dict[str, str]],
) -> None:
    _, _, client, headers = base
    declare_debt(client, headers, amount="-250.00")
    assert debt(client, headers)["estado"] == "sin_deuda"
    response = event(client, headers)
    assert response.status_code == 422 and "no tiene deuda a ingresar" in response.json()["detail"]


def test_el_enlace_al_extracto_se_verifica_y_no_se_reutiliza(
    base: tuple[Engine, str, TestClient, dict[str, str]],
) -> None:
    engine, tenant, client, headers = base
    declare_debt(client, headers)
    for odoo_id, amount in ((901, "-2000.00"), (902, "-1900.00"), (903, "2000.00")):
        insert(
            engine, "raw.account_bank_statement_line", tenant_id=tenant, odoo_id=odoo_id,
            date=TODAY - timedelta(days=10), amount=D(amount), journal_id=1,
        )  # fmt: skip
    # Importe distinto, entrada de caja en vez de salida, o un apunte que no existe: se rechaza.
    for line in (902, 903, 999):
        assert (
            event(client, headers, apunte_banco_id=line, estado="pendiente").status_code == 422
        ), line
    # Un enlace válido acredita el pago aunque se hubiera marcado como pendiente.
    linked = event(client, headers, apunte_banco_id=901, estado="pendiente")
    assert linked.status_code == 200 and linked.json()["estado"] == "acreditado"
    assert debt(client, headers)["pagado"] == "2000.00"
    # Un apunte no respalda dos eventos, ni una compensación puede enlazarse al extracto.
    assert event(client, headers, apunte_banco_id=901, referencia="TRF-2").status_code == 409
    assert event(client, headers, "compensacion", apunte_banco_id=901).status_code == 422


def test_anular_conserva_el_historial_y_recalcula(
    base: tuple[Engine, str, TestClient, dict[str, str]],
) -> None:
    engine, _, client, headers = base
    declare_debt(client, headers)
    first = event(client, headers)
    event(client, headers, importe="1200.00", referencia="TRF-0002")
    event_id = first.json()["id"]
    cancel = f"{EVENTS}/{event_id}/anular"
    assert client.post(cancel, headers=headers, json={"motivo": "corto"}).status_code == 422
    assert (
        client.post(
            cancel, headers=headers, json={"motivo": "Cargado en el periodo equivocado."}
        ).status_code
        == 200
    )
    assert (
        client.post(
            cancel, headers=headers, json={"motivo": "Otra vez anulado, sin efecto."}
        ).status_code
        == 404
    )
    period = debt(client, headers)
    assert period["pagado"] == "1200.00" and period["saldo"] == "2000.00"
    history = period["eventos"]
    assert [e["anulado"] for e in history] == [True, False]
    assert history[0]["motivo_anulacion"] == "Cargado en el periodo equivocado."
    with engine.connect() as conn:
        assert conn.execute(text("SELECT count(*) FROM tax_debt_events")).scalar_one() == 2


def test_el_estado_de_la_deuda_no_afirma_que_este_vencida(
    base: tuple[Engine, str, TestClient, dict[str, str]],
) -> None:
    _, _, client, headers = base
    declare_debt(client, headers)
    period = debt(client, headers)
    # No hay fecha límite verificada: la respuesta no tiene ningún campo de vencimiento propio.
    assert set(period) == {
        "modelo", "periodo", "declarado", "motivo", "pagado", "compensado",
        "pendiente_de_acreditar", "ajustes", "aplazamiento", "saldo", "estado", "eventos",
    }  # fmt: skip
    assert period["estado"] in {"saldada", "pendiente", "exceso", "sin_deuda", "sin_declarado"}
