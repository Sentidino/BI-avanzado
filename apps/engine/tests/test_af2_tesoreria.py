"""AF2-03: plantilla `weekly_liquidity`. Aceptación con el caso de 13 semanas del paquete."""

import json
from collections.abc import Iterator
from datetime import date, datetime, timedelta
from decimal import Decimal
from pathlib import Path
from typing import Any
from zoneinfo import ZoneInfo

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import Engine, text
from sqlalchemy.exc import DBAPIError

from engine.af2.tesoreria import Flow, Move, apply_moves, project, summarize, week_of

D = Decimal
CASE = json.loads(
    (
        Path(__file__).resolve().parents[3]
        / "docs/analisis-financiero-ii/paquete/prueba_tesoreria_13_semanas.json"
    ).read_text()
)
CORTE = date.fromisoformat(CASE["as_of"])
INPUTS = CASE["inputs"]
LINE = D(INPUTS["eligible_undrawn_line_each_week"])
RESERVE = D(INPUTS["operating_reserve_each_week"])
RECEIPT = INPUTS["delayed_receipt"]
TODAY = datetime.now(ZoneInfo("Europe/Madrid")).date()


def _end(week: int) -> date:
    return date.fromisoformat(CASE["expected_series"][week - 1]["end_date"])


def _case_flows() -> list[Flow]:
    """Los flujos netos del archivo, con el cobro grande de la semana 7 como partida aparte."""
    flows = []
    for number, net in enumerate(INPUTS["base_net_flows"], start=1):
        amount = D(net)
        if number == RECEIPT["original_week"]:
            flows.append(Flow("factura:900", _end(number), D(RECEIPT["amount"]), "Cobro grande"))
            amount -= D(RECEIPT["amount"])
        flows.append(Flow(f"neto:{number}", _end(number), amount))
    return flows


def _at(_day: date) -> tuple[Decimal | None, Decimal | None, Decimal]:
    return LINE, RESERVE, D(0)


OPENING = D(INPUTS["opening_unrestricted_cash"])
DELAY = Move("factura:900", _end(RECEIPT["new_week"]))


# ---------------------------------------------------------------------------- cálculo puro


def test_caso_de_13_semanas_del_paquete() -> None:
    base = project(OPENING, _case_flows(), CORTE, _at)
    moved, expired = apply_moves(_case_flows(), [DELAY])
    downside = project(OPENING, moved, CORTE, _at)
    assert expired == []
    assert len(base) == len(downside) == 13
    for expected, b, d in zip(CASE["expected_series"], base, downside, strict=True):
        assert (b.numero, b.hasta.isoformat()) == (expected["week"], expected["end_date"])
        assert b.caja == D(expected["base_cash_before_draw"]), expected["week"]
        assert d.caja == D(expected["downside_cash_before_draw"]), expected["week"]
        assert b.holgura == D(expected["base_headroom"]), expected["week"]
        assert d.holgura == D(expected["downside_headroom"]), expected["week"]
    wanted = CASE["expected_summary"]
    base_summary, downside_summary = summarize(base), summarize(downside)
    assert base_summary.holgura_min == D(wanted["base_min_headroom"]) == D(160000)
    assert base_summary.primera_bajo_reserva is None
    assert base_summary.semanas_bajo_reserva == 0
    assert downside_summary.primera_bajo_reserva == wanted["downside_first_below_reserve_week"] == 7
    assert downside_summary.holgura_min_semana == wanted["downside_min_week"] == 8
    assert downside_summary.holgura_min == D(wanted["downside_min_headroom"]) == D(-60000)
    assert (
        downside_summary.primera_caja_negativa
        == wanted["downside_first_negative_cash_before_draw_week"]
        == 8
    )
    assert downside_summary.recuperacion == wanted["downside_recovery_to_reserve_week"] == 11
    assert downside_summary.semanas_bajo_reserva == 4
    # Mover un cobro no cambia el total: los dos escenarios acaban con la misma caja.
    assert base_summary.caja_final == downside_summary.caja_final == D(320000)


def test_mitigacion_adelantar_60000_de_la_semana_11_a_la_7() -> None:
    """Documento 03: holgura adversa de las semanas 7 a 10 = 25.000, 0, 45.000 y 30.000 €."""
    original, _ = apply_moves(_case_flows(), [DELAY])
    mitigated, expired = apply_moves(_case_flows(), [DELAY, Move("factura:900", _end(7), D(60000))])
    assert expired == []
    weeks = project(OPENING, mitigated, CORTE, _at)
    assert [week.holgura for week in weeks[6:10]] == [D(25000), D(0), D(45000), D(30000)]
    # Desde la 11 coincide con el adverso sin mitigar.
    before = project(OPENING, original, CORTE, _at)
    assert [week.holgura for week in weeks[10:]] == [week.holgura for week in before[10:]]
    assert summarize(weeks).primera_bajo_reserva is None
    assert summarize(weeks).holgura_min == D(0)


def test_holgura_instantanea_con_caja_restringida() -> None:
    """PDF, cap. 19: caja 300, restringida 80, línea 150, caja mínima 100 → holgura 270."""
    weeks = project(D(300), [], CORTE, lambda _day: (D(150), D(100), D(80)))
    assert weeks[0].caja == D(220)
    assert weeks[0].holgura == D(270)


def test_la_semana_1_empieza_al_dia_siguiente_del_corte() -> None:
    assert week_of(CORTE, CORTE) == 1  # lo que vence el mismo día del corte aún está por pagar
    assert week_of(CORTE + timedelta(days=1), CORTE) == 1
    assert week_of(CORTE + timedelta(days=7), CORTE) == 1
    assert week_of(CORTE + timedelta(days=8), CORTE) == 2
    assert week_of(CORTE + timedelta(days=91), CORTE) == 13
    assert week_of(CORTE + timedelta(days=92), CORTE) == 14
    # Lo que cae más allá de las 13 semanas no se cuenta.
    late = [Flow("factura:1", CORTE + timedelta(days=92), D(500))]
    assert summarize(project(D(100), late, CORTE, _at)).caja_final == D(100)


def test_la_linea_deja_de_contar_cuando_vence_y_sin_reserva_no_hay_holgura() -> None:
    expiry = _end(4)

    def at(day: date) -> tuple[Decimal | None, Decimal | None, Decimal]:
        return (LINE if day <= expiry else None), RESERVE, D(0)

    weeks = project(OPENING, _case_flows(), CORTE, at)
    assert weeks[3].holgura == D(295000)  # semana 4: 345.000 + 100.000 - 150.000
    assert weeks[4].holgura == D(135000)  # semana 5: 285.000 + 0 - 150.000
    assert weeks[4].linea is None
    without = project(OPENING, _case_flows(), CORTE, lambda _day: (LINE, None, D(0)))
    assert all(week.holgura is None for week in without)
    summary = summarize(without)
    assert (summary.holgura_min, summary.semanas_bajo_reserva) == (None, None)
    assert summary.caja_min == D(210000)  # la caja sí se conoce


def test_un_supuesto_que_ya_no_se_puede_aplicar_caduca_sin_inventar_nada() -> None:
    flows = _case_flows()
    # La factura ya no está en el calendario (se cobró) o se pide mover más de lo que queda.
    moved, expired = apply_moves(
        flows,
        [Move("factura:404", _end(11)), Move("factura:900", _end(11), D("220000.01"))],
    )
    assert expired == ["factura:404", "factura:900"]
    assert moved == flows
    # Mover un pago conserva su signo.
    paid, _ = apply_moves([Flow("factura:5", _end(2), D(-1000))], [Move("factura:5", _end(3))])
    assert paid == [Flow("factura:5", _end(3), D(-1000))]
    part, _ = apply_moves([Flow("factura:5", _end(2), D(-1000))],
                          [Move("factura:5", _end(3), D(400))])  # fmt: skip
    assert [(flow.fecha, flow.importe) for flow in part] == [
        (_end(2), D(-600)),
        (_end(3), D(-400)),
    ]


# ---------------------------------------------------------------------------- con datos


@pytest.fixture(scope="module")
def data(ledger_db: tuple[Engine, str]) -> Iterator[tuple[Engine, str]]:
    engine, tenant = ledger_db
    with engine.begin() as conn:
        conn.execute(
            text(
                "INSERT INTO sync_runs (tenant_id, trigger, status, stage, finished_at)"
                " VALUES (:t, 'manual', 'correcta', 'fin', now())"
            ),
            {"t": tenant},
        )
    yield ledger_db


def _headers(auth_headers: dict[str, str], tenant: str) -> dict[str, str]:
    return {**auth_headers, "X-Tenant-Id": tenant}


def _run(client: TestClient, headers: dict[str, str], empresa: int = 1, **params: Any) -> Any:
    return client.post(
        "/af2/run",
        json={"plantilla": "weekly_liquidity", "empresa": empresa, "parametros": params},
        headers=headers,
    )


def _facts(package: dict[str, Any]) -> dict[str, Any]:
    return {fact["id"]: fact["valor"] for fact in package["hechos"]}


def _points(package: dict[str, Any], series: str) -> list[Decimal]:
    found = next(item for item in package["series"] if item["id"] == series)
    return [D(point["valor"]) for point in found["puntos"]]


def test_sin_reserva_ni_lineas_da_la_caja_y_deja_pendiente_el_colchon(
    client: TestClient, auth_headers: dict[str, str], data: tuple[Engine, str]
) -> None:
    response = _run(client, _headers(auth_headers, data[1]))
    assert response.status_code == 201, response.text
    package = response.json()
    assert (package["plantilla"], package["informe"]) == ("weekly_liquidity", "I05")
    assert package["estado"] == "partial"
    assert package["conciliacion"] == "no_medida"
    facts = _facts(package)
    # Empresa 1: 12.875 € en bancos (libro de pruebas). Sin caja restringida.
    assert facts["saldo_bancos"] == facts["caja_utilizable"] == "12875.00"
    assert facts["caja_restringida"] == "0.00"
    # Sin dato no hay cero: reserva, línea y colchón quedan a null.
    assert facts["reserva"] is None and facts["linea_disponible"] is None
    assert facts["holgura_hoy"] is None and facts["base_min"] is None
    assert "base_argmin" not in facts
    codes = {limit["codigo"]: limit["afecta"] for limit in package["limitaciones"]}
    assert codes == {
        "sin_reserva_operativa": ["reserva", "holgura_hoy", "base_min"],
        "sin_lineas_de_credito": ["linea_disponible"],
    }
    # La caja sí se da: 13 semanas, y solo la gráfica de caja (no hay colchón que dibujar).
    assert [item["id"] for item in package["series"]] == ["caja_base"]
    assert [chart["id"] for chart in package["graficas"]] == ["cash_by_week"]
    cash = _points(package, "caja_base")
    assert len(cash) == 13
    assert D(facts["base_caja_final"]) == cash[-1]
    assert D(facts["base_caja_min"]) == min(cash)
    first = next(item for item in package["series"] if item["id"] == "caja_base")["puntos"][0]
    assert first["x"] == (TODAY + timedelta(days=7)).isoformat()
    assert (first["estado"], first["etiqueta"]) == ("previsto", "Semana 1")


def test_cada_empresa_tiene_su_tesoreria(
    client: TestClient, auth_headers: dict[str, str], data: tuple[Engine, str]
) -> None:
    engine, tenant = data
    headers = _headers(auth_headers, tenant)
    one, two = _run(client, headers, 1).json(), _run(client, headers, 2).json()
    assert one["perimetro"]["empresa_id"] == 1 and two["perimetro"]["empresa_id"] == 2
    with engine.connect() as conn:
        total = conn.execute(
            text(
                "SELECT COALESCE(sum(f.saldo), 0) FROM mart.fact_asientos f"
                "  JOIN account_lines al ON al.tenant_id = f.tenant_id"
                "   AND al.cuenta_id = f.cuenta_id AND al.linea = 'tesoreria'"
                " WHERE f.tenant_id = :t AND f.fecha <= :c"
            ),
            {"t": tenant, "c": TODAY},
        ).scalar_one()
    # La suma de las dos empresas es el saldo de todas; ninguna enseña el de la otra.
    saldo_one = D(_facts(one)["saldo_bancos"])
    saldo_two = D(_facts(two)["saldo_bancos"]) if two["estado"] != "missing" else D(0)
    assert saldo_one + saldo_two == D(total).quantize(D("0.01"))
    assert saldo_one == D("12875.00")

    # Las partidas del calendario de una empresa no aparecen en el de la otra.
    def keys(package: dict[str, Any]) -> set[str]:
        return {
            item["referencia"]["clave"]
            for item in package["evidencias"]
            if item["id"].startswith("partida_factura")
        }

    assert keys(one) and not (keys(one) & keys(two))


def test_con_reserva_linea_caja_restringida_y_un_cobro_retrasado(
    client: TestClient, auth_headers: dict[str, str], data: tuple[Engine, str]
) -> None:
    engine, tenant = data
    headers = _headers(auth_headers, tenant)
    for body in (
        {"tipo": "reserva", "nombre": "Reserva", "importe": "3000"},
        {"tipo": "linea", "nombre": "Póliza", "importe": "5000", "dispuesto": "1000"},
        {"tipo": "restringida", "nombre": "Aval", "importe": "875"},
    ):
        created = client.post(
            "/af2/liquidez", json={"empresa": 1, "vigente_desde": "2020-01-01", **body},
            headers=headers,
        )  # fmt: skip
        assert created.status_code == 201, created.text
    base_only = _run(client, headers).json()
    assert base_only["estado"] == "ok", base_only["limitaciones"]
    facts = _facts(base_only)
    # 12.875 - 875 = 12.000 utilizables; + 4.000 de línea - 3.000 de reserva = 13.000.
    assert facts["caja_utilizable"] == "12000.00"
    assert facts["linea_disponible"] == "4000.00"
    assert facts["liquidez_disponible"] == "16000.00"
    assert facts["holgura_hoy"] == "13000.00"
    cash, headroom = _points(base_only, "caja_base"), _points(base_only, "holgura_base")
    assert [h - c for c, h in zip(cash, headroom, strict=True)] == [D(1000)] * 13
    assert D(facts["base_min"]) == min(headroom)
    assert [chart["id"] for chart in base_only["graficas"]] == ["headroom_by_week", "cash_by_week"]
    assert base_only["graficas"][0]["umbral_etiqueta"] == "Reserva operativa cubierta"

    # Escenario adverso: el mayor cobro previsto se retrasa cuatro semanas.
    receipts = [
        item["referencia"]
        for item in base_only["evidencias"]
        if item["id"].startswith("partida_factura") and D(item["referencia"]["importe"]) > 0
    ]
    biggest = max(receipts, key=lambda ref: D(ref["importe"]))
    assert biggest["semana"] <= 9, "el libro de pruebas debe tener un cobro en las primeras semanas"
    new_date = date.fromisoformat(biggest["fecha"]) + timedelta(days=28)
    created = client.post(
        "/af2/supuestos",
        json={
            "empresa": 1,
            "nombre": "Cobro grande cuatro semanas tarde",
            "supuestos": [{"clave": biggest["clave"], "a_fecha": new_date.isoformat()}],
        },
        headers=headers,
    )
    assert created.status_code == 201, created.text
    assumption = created.json()
    assert (assumption["version"], assumption["origen_id"]) == (1, None)
    package = _run(client, headers, supuestos=assumption["id"]).json()
    assert package["supuestos_version"] == f"supuestos-{assumption['id']}-v1"
    assert [item["id"] for item in package["series"]] == [
        "caja_base", "holgura_base", "caja_downside", "holgura_downside",
    ]  # fmt: skip
    base, downside = _points(package, "caja_base"), _points(package, "caja_downside")
    start, end = biggest["semana"], biggest["semana"] + 4
    amount = D(biggest["importe"])
    # Entre la semana original y la nueva falta exactamente ese cobro; antes y después, nada.
    for number, (b, d) in enumerate(zip(base, downside, strict=True), start=1):
        assert b - d == (amount if start <= number < end else D(0)), number
    assert _facts(package)["base_caja_final"] == _facts(package)["downside_caja_final"]
    assert D(_facts(package)["downside_min"]) <= D(_facts(package)["base_min"])
    assert package["estado"] == "ok"

    # Una versión nueva del conjunto apunta a la anterior; la primera no se modifica.
    second = client.post(
        "/af2/supuestos",
        json={
            "empresa": 1,
            "nombre": "Cobro grande y una factura que ya no existe",
            "origen": assumption["id"],
            "supuestos": [
                {"clave": biggest["clave"], "a_fecha": new_date.isoformat()},
                {"clave": "factura:999999", "a_fecha": new_date.isoformat(), "importe": "10.00"},
            ],
        },
        headers=headers,
    ).json()
    assert (second["version"], second["origen_id"]) == (2, assumption["id"])
    expired = _run(client, headers, supuestos=second["id"]).json()
    assert expired["estado"] == "partial"
    assert expired["limitaciones"] == [
        {
            "codigo": "supuesto_caducado",
            "mensaje": expired["limitaciones"][0]["mensaje"],
            "afecta": ["caja_downside"],
            "detalle": "factura:999999",
        }
    ]
    # El supuesto que sí vale se aplica igual.
    assert _points(expired, "caja_downside") == downside
    listed = client.get("/af2/supuestos", params={"empresa": 1}, headers=headers).json()
    assert [item["id"] for item in listed["conjuntos"]] == [second["id"], assumption["id"]]
    with pytest.raises(DBAPIError, match="solo crece"), engine.begin() as conn:
        conn.execute(text("UPDATE af2_assumption_sets SET nombre = 'x' WHERE tenant_id = :t"),
                     {"t": tenant})  # fmt: skip


def test_supuestos_de_otra_empresa_o_mal_escritos_no_valen(
    client: TestClient, auth_headers: dict[str, str], data: tuple[Engine, str]
) -> None:
    headers = _headers(auth_headers, data[1])
    other = client.post(
        "/af2/supuestos",
        json={"empresa": 2, "nombre": "De la filial",
              "supuestos": [{"clave": "factura:1", "a_fecha": "2027-01-01"}]},
        headers=headers,
    ).json()  # fmt: skip
    # Un conjunto de la empresa 2 no sirve para ejecutar la 1, ni como origen de una versión.
    assert _run(client, headers, 1, supuestos=other["id"]).status_code == 404
    assert _run(client, headers, 1, supuestos=987654).status_code == 404
    bad_origin = client.post(
        "/af2/supuestos",
        json={"empresa": 1, "nombre": "X", "origen": other["id"],
              "supuestos": [{"clave": "factura:1", "a_fecha": "2027-01-01"}]},
        headers=headers,
    )  # fmt: skip
    assert bad_origin.status_code == 404
    for wrong in (
        [],
        [{"clave": "factura:1"}],
        [{"clave": "DROP TABLE", "a_fecha": "2027-01-01"}],
        [{"clave": "factura:1", "a_fecha": "2027-01-01", "importe": 10.5}],
        [{"clave": "factura:1", "a_fecha": "2027-01-01", "importe": "-5"}],
        [{"clave": "factura:1", "a_fecha": "2027-01-01", "tipo": "borrar"}],
    ):
        response = client.post(
            "/af2/supuestos", json={"empresa": 1, "nombre": "X", "supuestos": wrong},
            headers=headers,
        )  # fmt: skip
        assert response.status_code == 422, wrong
    assert _run(client, headers, 1, supuestos="1; DROP").status_code == 422
    assert _run(client, headers, 1, escenarios=["upside"]).status_code == 422
