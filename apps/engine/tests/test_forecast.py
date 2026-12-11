"""Tesorería a 13 semanas y previsiones guardadas."""

from datetime import date, timedelta
from decimal import Decimal

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import Engine, text
from sqlalchemy.orm import Session

from engine.forecast import store
from engine.forecast.series import SERIES, SeriesBuilder
from engine.forecast.treasury import (
    WEEKS,
    Delays,
    OpenItem,
    TreasuryForecast,
    average_delays,
    backtest,
    build_weeks,
    expected_date,
)
from engine.metrics.catalog import get_catalog

D = Decimal
TODAY = date(2026, 11, 2)
NO_HISTORY = Delays({}, 0.0, 0, 0)


def _item(kind: str, due: date, amount: str, contact: int | None = 1, **extra) -> OpenItem:
    return OpenItem(kind, "F001", contact, "Contacto", due, D(amount), **extra)


# --- Retrasos -----------------------------------------------------------------------------


def test_retraso_medio_por_contacto_ponderado_por_importe():
    due = date(2026, 6, 1)
    rows = [
        (1, due, due + timedelta(days=10), D(100)),
        (1, due, due + timedelta(days=40), D(300)),
        (2, due, due - timedelta(days=5), D(200)),
    ]
    delays = average_delays(rows)
    assert delays.by_contact[1] == pytest.approx(32.5)
    assert delays.by_contact[2] == pytest.approx(-5)
    # (10*100 + 40*300 - 5*200) / 600
    assert delays.default == pytest.approx(20)
    assert delays.of(99) == pytest.approx(20) and delays.of(None) == pytest.approx(20)
    assert delays.contacts == 2 and delays.invoices == 3


def test_el_retraso_se_acota_para_que_un_caso_extremo_no_mande():
    due = date(2025, 1, 1)
    assert average_delays([(1, due, due + timedelta(days=400), D(10))]).by_contact[1] == 120


def test_sin_historial_el_retraso_es_cero():
    assert average_delays([]).default == 0


# --- Fecha esperada por escenario ---------------------------------------------------------


def test_cobro_no_vencido_en_cada_escenario():
    delays = Delays({1: 20.0}, 10.0, 1, 5)
    item = _item("cobros", TODAY + timedelta(days=30), "1000")
    assert expected_date(item, "esperado", delays, TODAY) == TODAY + timedelta(days=50)
    assert expected_date(item, "optimista", delays, TODAY) == TODAY + timedelta(days=30)
    # Prudente: vez y media el retraso habitual más una semana.
    assert expected_date(item, "prudente", delays, TODAY) == TODAY + timedelta(days=67)


def test_cobro_muy_vencido_no_se_cuenta_en_el_prudente():
    item = _item("cobros", TODAY - timedelta(days=120), "1000")
    assert expected_date(item, "prudente", NO_HISTORY, TODAY) is None
    assert expected_date(item, "esperado", NO_HISTORY, TODAY) == TODAY + timedelta(days=45)
    assert expected_date(item, "optimista", NO_HISTORY, TODAY) == TODAY + timedelta(days=3)


def test_pago_en_fecha_en_el_prudente_y_con_retraso_habitual_en_los_demas():
    delays = Delays({1: 12.0}, 0.0, 1, 3)
    item = _item("pagos", TODAY + timedelta(days=10), "500")
    assert expected_date(item, "prudente", delays, TODAY) == TODAY + timedelta(days=10)
    assert expected_date(item, "esperado", delays, TODAY) == TODAY + timedelta(days=22)
    assert expected_date(item, "optimista", delays, TODAY) == TODAY + timedelta(days=22)


def test_nominas_e_impuestos_no_se_mueven_de_fecha():
    payroll = _item("nominas", TODAY + timedelta(days=28), "900", None, recurring=True)
    for scenario in ("prudente", "esperado", "optimista"):
        assert expected_date(payroll, scenario, NO_HISTORY, TODAY) == TODAY + timedelta(days=28)


# --- Reparto por semanas ------------------------------------------------------------------


def test_saldo_semana_a_semana_cuadra_con_las_partidas():
    items = [
        _item("cobros", TODAY + timedelta(days=8), "1000"),
        _item("pagos", TODAY + timedelta(days=15), "400"),
        _item("nominas", TODAY + timedelta(days=28), "900", None, recurring=True),
        _item("cobros_recurrentes", TODAY + timedelta(days=20), "300", recurring=True),
        _item("cobros", TODAY + timedelta(days=200), "5000"),  # fuera de las 13 semanas
    ]
    scenarios, beyond, detail = build_weeks(items, D("2000"), TODAY, NO_HISTORY, NO_HISTORY)
    expected = {s["id"]: s for s in scenarios}["esperado"]
    weeks = expected["semanas"]
    assert len(weeks) == WEEKS
    assert weeks[0]["saldo"] == "2000.00"
    assert weeks[1]["cobros"] == "1000.00" and weeks[1]["saldo"] == "3000.00"
    # El pago vence en la semana 3 y, sin retraso conocido, se paga entonces.
    assert weeks[2]["pagos"] == "400.00" and weeks[2]["cobros_recurrentes"] == "300.00"
    assert weeks[2]["saldo"] == "2900.00"
    assert weeks[4]["nominas"] == "900.00" and weeks[4]["saldo"] == "2000.00"
    assert expected["saldo_final"] == "2000.00"
    assert expected["saldo_minimo"] == "2000.00" and expected["semana_descubierto"] is None
    assert beyond["esperado"]["cobros"] == D("5000")
    # El prudente no cuenta con la facturación recurrente.
    prudent = {s["id"]: s for s in scenarios}["prudente"]
    assert all(w["cobros_recurrentes"] == "0.00" for w in prudent["semanas"])
    assert prudent["saldo_final"] == "1700.00"
    # El detalle va en negativo para los pagos y marca lo estimado.
    by_kind = {row["tipo"]: row for row in detail}
    assert by_kind["pagos"]["importe"] == "-400.00" and not by_kind["pagos"]["estimado"]
    assert by_kind["nominas"]["estimado"]


def test_se_marca_la_primera_semana_en_descubierto():
    items = [_item("pagos", TODAY + timedelta(days=16), "900")]
    scenarios, _beyond, _detail = build_weeks(items, D("500"), TODAY, NO_HISTORY, NO_HISTORY)
    prudent = {s["id"]: s for s in scenarios}["prudente"]
    assert prudent["semana_descubierto"] == 3
    assert prudent["saldo_minimo"] == "-400.00" and prudent["semana_minima"] == 3


# --- Error histórico ----------------------------------------------------------------------


def test_error_historico_predice_cada_cobro_con_lo_que_se_sabia_antes():
    rows = []
    for n in range(12):
        due = TODAY - timedelta(days=170 - 10 * n)
        # El cliente siempre paga 20 días tarde: tras la primera factura, el error es cero.
        rows.append((1, due, due + timedelta(days=20), D(100)))
    result = backtest(rows, TODAY)
    assert result is not None
    assert result["facturas"] == 12
    # Solo falla la primera (se predijo 0 y fueron 20): 20 / 12 = 1,7 días.
    assert result["desviacion_media_dias"] == "1.7"
    assert result["en_su_semana_pct"] == "91.7"


def test_sin_cobros_suficientes_no_se_da_error_historico():
    due = TODAY - timedelta(days=30)
    assert backtest([(1, due, due + timedelta(days=3), D(1))] * 5, TODAY) is None


# --- Con el libro de pruebas --------------------------------------------------------------


@pytest.fixture
def api(
    client: TestClient, ledger_db: tuple[Engine, str], auth_headers: dict[str, str]
) -> TestClient:
    client.headers.update({**auth_headers, "X-Tenant-Id": ledger_db[1]})
    return client


def test_series_parten_de_meses_completos_y_cuadran_con_el_libro(ledger_db):
    engine, tenant = ledger_db
    with Session(engine) as db:
        builder = SeriesBuilder(db, tenant, get_catalog(), today=date(2026, 3, 15))
        payload = builder.build(SERIES[0])
    history = {row["mes"]: row["valor"] for row in payload["historia"]}
    # Enero de 2025 a febrero de 2026: marzo está a medias y queda fuera.
    months = list(history)
    assert months[0] == "2025-01-01" and months[-1] == "2026-02-01"
    # Las previsiones suman todas las empresas: 1.400 de la empresa 1 y 100 de la filial.
    assert history["2026-01-01"] == "1500.00" and history["2026-02-01"] == "2000.00"
    assert history["2025-01-01"] == "1000.00" and history["2025-06-01"] == "0.00"
    assert payload["meses_historia"] == 14
    assert payload["mes_en_curso"]["mes"] == "2026-03-01"
    assert payload["disponible"] and not payload["estacional"]
    close = payload["cierre_ejercicio"]
    assert close["desde"] == "2026-01-01" and close["hasta"] == "2026-12-31"
    assert close["real"] == "3500.00" and close["meses_reales"] == 2
    assert close["meses_previstos"] == 10
    assert D(close["total"]) == D(close["real"]) + D(close["previsto"])


def test_gastos_suma_coste_de_ventas_personal_y_otros(ledger_db):
    engine, tenant = ledger_db
    with Session(engine) as db:
        builder = SeriesBuilder(db, tenant, get_catalog(), today=date(2026, 3, 15))
        payload = builder.build(SERIES[1])
    history = {row["mes"]: row["valor"] for row in payload["historia"]}
    assert history["2026-01-01"] == "820.00"  # 320 + 350 + 150


def test_con_menos_de_12_meses_la_serie_dice_por_que_no_hay_prevision(ledger_db):
    engine, tenant = ledger_db
    with Session(engine) as db:
        builder = SeriesBuilder(db, tenant, get_catalog(), today=date(2025, 8, 10))
        payload = builder.build(SERIES[0])
    assert not payload["disponible"]
    assert payload["meses_historia"] == 7 and "12" in payload["motivo"]
    assert payload["puntos"] == [] and payload["cierre_ejercicio"] is None


def test_tesoreria_parte_del_saldo_de_bancos_y_de_las_facturas_abiertas(ledger_db):
    engine, tenant = ledger_db
    with Session(engine) as db:
        forecast = TreasuryForecast(db, tenant, get_catalog())
        payload = forecast.build()
        pending = db.execute(
            text(
                "SELECT COALESCE(sum(pendiente) FILTER (WHERE tipo = 'venta'), 0), "
                "COALESCE(sum(pendiente) FILTER (WHERE tipo = 'compra'), 0) "
                "FROM mart.fact_facturas WHERE tenant_id = :t AND pendiente > 0 "
                "AND NOT rectificativa"
            ),
            {"t": tenant},
        ).one()
    # Empresa 1 (12.875) más los movimientos de bancos de la filial.
    assert D(payload["saldo_inicial"]) >= D("12875")
    assert len(payload["semanas"]) == 13 and len(payload["escenarios"]) == 3
    assert [s["id"] for s in payload["escenarios"]] == ["prudente", "esperado", "optimista"]
    optimistic = payload["escenarios"][2]
    counted = sum(D(w["cobros"]) for w in optimistic["semanas"])
    outside = D(payload["fuera_de_horizonte"]["optimista"]["cobros"])
    assert counted + outside == D(pending[0]).quantize(D("0.01"))
    paid = sum(D(w["pagos"]) for w in optimistic["semanas"])
    assert paid + D(payload["fuera_de_horizonte"]["optimista"]["pagos"]) == D(pending[1]).quantize(
        D("0.01")
    )
    # Sin conciliaciones en el libro de pruebas: se avisa y no se da error histórico.
    assert payload["error_historico"] is None
    assert any("conciliados" in note for note in payload["avisos"])
    assert any("No incluye ventas" in note for note in payload["avisos"])
    for scenario in payload["escenarios"]:
        balance = D(payload["saldo_inicial"])
        for week in scenario["semanas"]:
            balance += D(week["entradas"]) - D(week["salidas"])
            assert D(week["saldo"]) == balance


def test_api_lee_lo_guardado_y_recalcula_a_peticion(api: TestClient, ledger_db):
    engine, tenant = ledger_db
    with Session(engine) as db:
        db.execute(text("DELETE FROM forecasts WHERE tenant_id = :t"), {"t": tenant})
        db.commit()
    empty = api.get("/forecasts")
    assert empty.status_code == 200
    assert empty.json() == {
        "calculado": None,
        "series": [],
        "tesoreria": None,
        "tesoreria_empresa": None,
    }

    done = api.post("/forecasts/recompute")
    assert done.status_code == 200, done.text
    body = done.json()
    assert body["calculadas"] >= len(SERIES) + 1
    assert [s["id"] for s in body["series"]][: len(SERIES)] == [spec.id for spec in SERIES]
    assert body["tesoreria"]["escenarios"][1]["id"] == "esperado"
    assert body["calculado"] is not None

    again = api.get("/forecasts").json()
    assert [s["id"] for s in again["series"]] == [s["id"] for s in body["series"]]

    # AF2-01: cada previsión recalculada deja guardada su emisión, y repetir el recálculo el
    # mismo día no la duplica.
    def issued() -> list[tuple[str, str | None]]:
        with Session(engine) as db:
            rows = db.execute(
                text(
                    "SELECT kind, escenario FROM af2_forecast_issues WHERE tenant_id = :t"
                    " ORDER BY kind, escenario"
                ),
                {"t": tenant},
            ).all()
        return [(kind, scenario) for kind, scenario in rows]

    first = issued()
    assert [row for row in first if row[0] == "tesoreria"] == [
        ("tesoreria", "esperado"),
        ("tesoreria", "optimista"),
        ("tesoreria", "prudente"),
    ]
    assert api.post("/forecasts/recompute").status_code == 200
    assert issued() == first


def test_la_tesoreria_de_una_empresa_no_suma_las_demas(api: TestClient, ledger_db):
    """Decisión de producto: la tesorería es de la empresa seleccionada, no de todas juntas."""
    everything = api.get("/forecasts").json()
    one = api.get("/forecasts", params={"empresa": 1}).json()
    two = api.get("/forecasts", params={"empresa": 2}).json()
    assert everything["tesoreria_empresa"] is None
    assert (one["tesoreria_empresa"], two["tesoreria_empresa"]) == (1, 2)
    # Empresa 1: 12.875 en bancos. La suma de las dos es el saldo de todas.
    assert D(one["tesoreria"]["saldo_inicial"]) == D("12875.00")
    total = D(one["tesoreria"]["saldo_inicial"]) + D(two["tesoreria"]["saldo_inicial"])
    assert total == D(everything["tesoreria"]["saldo_inicial"])
    for scenario in range(3):
        parts = [D(item["tesoreria"]["escenarios"][scenario]["semanas"][0]["cobros"])
                 for item in (one, two)]  # fmt: skip
        whole = D(everything["tesoreria"]["escenarios"][scenario]["semanas"][0]["cobros"])
        assert sum(parts) == whole
    # Las series mensuales siguen siendo las guardadas, de todas las empresas.
    assert [s["id"] for s in one["series"]] == [s["id"] for s in everything["series"]]
    assert api.get("/forecasts", params={"empresa": 99}).status_code == 404
    assert api.get("/forecasts", params={"empresa": 0}).status_code == 422


def test_las_previsiones_que_ya_no_tocan_se_borran(ledger_db):
    engine, tenant = ledger_db
    with Session(engine) as db:
        db.execute(
            text(
                "INSERT INTO forecasts (tenant_id, kind, key, payload) "
                "VALUES (:t, 'serie', 'familia:999', '{}') ON CONFLICT DO NOTHING"
            ),
            {"t": tenant},
        )
        store.recompute_all(db, tenant)
        db.commit()
        keys = {row[0] for row in db.execute(text("SELECT key FROM forecasts"))}
    assert "familia:999" not in keys and "13_semanas" in keys


def test_previsiones_exigen_secreto(client: TestClient):
    assert client.get("/forecasts").status_code in (401, 403)


def test_el_retraso_real_sale_de_las_facturas_conciliadas(ledger_db):
    """Una factura cobrada 12 días después de vencer da 12 días de retraso a su cliente."""
    engine, tenant = ledger_db
    today = date.today()
    due, paid = today - timedelta(days=40), today - timedelta(days=28)
    with Session(engine) as db:
        db.execute(
            text(
                "INSERT INTO raw.account_move (tenant_id, odoo_id, name, move_type, state, date, "
                "invoice_date, invoice_date_due, company_id, partner_id, commercial_partner_id) "
                "VALUES (:t, 9001, 'F9001', 'out_invoice', 'posted', :d, :d, :due, 1, 10, 10)"
            ),
            {"t": tenant, "d": due - timedelta(days=30), "due": due},
        )
        for line_id, move, day, debit, credit in (
            (90011, 9001, due - timedelta(days=30), 500, 0),
            (90012, 9002, paid, 0, 500),
        ):
            db.execute(
                text(
                    "INSERT INTO raw.account_move_line (tenant_id, odoo_id, move_id, date, "
                    "company_id, parent_state, account_id, partner_id, debit, credit, balance, "
                    "date_maturity, full_reconcile_id) VALUES (:t, :id, :m, :d, 1, 'posted', "
                    "430000, 10, :db, :cr, :bal, :due, 77)"
                ),
                {"t": tenant, "id": line_id, "m": move, "d": day, "db": debit, "cr": credit,
                 "bal": debit - credit, "due": due},
            )  # fmt: skip
        try:
            rows = TreasuryForecast(db, tenant, get_catalog()).paid_invoices()
            assert rows["compra"] == []
            assert rows["venta"] == [(10, due, paid, D("500"))]
            assert average_delays(rows["venta"]).by_contact[10] == 12
        finally:
            db.rollback()
