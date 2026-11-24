"""Previsión de contratación. Casos de las pruebas de aceptación del documento de CRM."""

import uuid
from datetime import date
from decimal import Decimal
from typing import Any

from fastapi.testclient import TestClient
from sqlalchemy import Engine, text
from sqlalchemy.orm import Session

from engine.crm.forecast import forecast, windows
from tests.support.crm import BEA, LUIS, opportunity, order, target

TODAY = date(2026, 11, 24)  # martes; noviembre está en el cuarto trimestre


def run(engine: Engine, tenant: str, comercial: int | None = None) -> dict[str, Any]:
    with Session(engine) as session:
        for view in ("fact_ventas", "fact_oportunidades"):
            session.execute(text(f"REFRESH MATERIALIZED VIEW mart.{view}"))
        session.commit()
        return forecast(session, uuid.UUID(tenant), TODAY, comercial)


def window(result: dict[str, Any], window_id: str) -> dict[str, Any]:
    return next(w for w in result["ventanas"] if w["id"] == window_id)


def test_ventanas_con_fechas_exactas() -> None:
    spans = {w.id: (w.start, w.end, w.whole_months) for w in windows(TODAY)}
    assert spans["mes"] == (date(2026, 11, 1), date(2026, 11, 30), True)
    assert spans["trimestre"] == (date(2026, 10, 1), date(2026, 12, 31), True)
    # Desde mañana; la de 180 días incluye la de 90.
    assert spans["90d"] == (date(2026, 11, 25), date(2027, 2, 22), False)
    assert spans["180d"] == (date(2026, 11, 25), date(2027, 5, 23), False)


def test_sin_objetivo_hay_contratado_pero_no_cumplimiento(db: tuple[Engine, str]) -> None:
    engine, tenant = db
    for n, amount in enumerate(("1000", "2000", "3000.50"), start=1):
        order(engine, tenant, n, amount, date(2026, 11, n + 1))
    month = window(run(engine, tenant), "mes")
    beatriz = month["comerciales"][0]
    assert beatriz["contratado"] == "6000.50"
    assert beatriz["objetivo"] is None
    assert beatriz["cumplimiento"] is None
    assert beatriz["cobertura"] is None
    assert beatriz["deficit"] is None


def test_pedido_parcial_de_una_oportunidad_no_se_cuenta_dos_veces(db: tuple[Engine, str]) -> None:
    """Pedido de 10.000 de una oportunidad de 30.000 al 50 %: contratado 10.000, ponderado
    10.000 (la mitad de los 20.000 pendientes), previsión 20.000."""
    engine, tenant = db
    opportunity(
        engine, tenant, 1, expected_revenue=Decimal(30000), date_deadline=date(2026, 11, 28)
    )
    order(engine, tenant, 1, "10000", date(2026, 11, 10), opportunity_id=1)
    total = window(run(engine, tenant), "mes")["total"]
    assert (total["contratado"], total["ponderado"], total["prevision"]) == (
        "10000.00",
        "10000.00",
        "20000.00",
    )
    assert window(run(engine, tenant), "mes")["contratado_sin_oportunidad"] == "0.00"


def test_lectura_del_tablero_mensual(db: tuple[Engine, str]) -> None:
    """Objetivo 30.000, contratado 5.000 y ponderado 22.500: previsión 27.500, cobertura
    91,67 % y déficit 2.500."""
    engine, tenant = db
    target(engine, tenant, 0, date(2026, 11, 1), "30000")
    order(engine, tenant, 1, "5000", date(2026, 11, 5))
    opportunity(
        engine, tenant, 1, expected_revenue=Decimal(45000), date_deadline=date(2026, 11, 30)
    )
    total = window(run(engine, tenant), "mes")["total"]
    assert total["prevision"] == "27500.00"
    assert total["cobertura"] == "0.9167"
    assert total["cumplimiento"] == "0.1667"
    assert (total["deficit"], total["excedente"]) == ("2500.00", "0.00")


def test_excedente_cuando_se_supera_el_objetivo(db: tuple[Engine, str]) -> None:
    engine, tenant = db
    target(engine, tenant, 0, date(2026, 11, 1), "1000")
    order(engine, tenant, 1, "1500", date(2026, 11, 5))
    total = window(run(engine, tenant), "mes")["total"]
    assert (total["deficit"], total["excedente"]) == ("0.00", "500.00")


def test_sin_fecha_vencidas_y_sin_importe_quedan_fuera(db: tuple[Engine, str]) -> None:
    engine, tenant = db
    opportunity(engine, tenant, 1, expected_revenue=Decimal(520000), probability=Decimal(99))
    opportunity(engine, tenant, 2, expected_revenue=Decimal(8000), date_deadline=date(2026, 11, 8))
    opportunity(engine, tenant, 3, expected_revenue=Decimal(0), date_deadline=date(2026, 12, 1))
    result = run(engine, tenant)
    outside = result["fuera_de_prevision"]
    assert outside["sin_fecha"] == {"oportunidades": 1, "importe": "520000.00"}
    assert outside["fecha_vencida"] == {"oportunidades": 1, "importe": "8000.00"}
    assert outside["sin_importe"]["oportunidades"] == 1
    # Ninguna entra en las ventanas: no se trasladan al mes actual.
    assert all(w["total"]["ponderado"] == "0.00" for w in result["ventanas"])


def test_ventanas_futuras_sin_contratado_ni_objetivo_comparable(db: tuple[Engine, str]) -> None:
    engine, tenant = db
    target(engine, tenant, 0, date(2026, 12, 1), "50000")
    order(engine, tenant, 1, "5000", date(2026, 11, 5))
    opportunity(engine, tenant, 1, expected_revenue=Decimal(10000), date_deadline=date(2027, 1, 15))
    result = run(engine, tenant)
    ninety = window(result, "90d")
    assert ninety["total"]["contratado"] == "0.00"
    assert ninety["total"]["ponderado"] == "5000.00"
    # Parte meses y no hay reparto aprobado del objetivo: cobertura no evaluable.
    assert ninety["total"]["objetivo"] is None and ninety["total"]["cobertura"] is None
    # El trimestre tiene objetivo de diciembre pero no de octubre ni noviembre: no evaluable.
    assert window(result, "trimestre")["total"]["objetivo"] is None


def test_por_comercial_y_concentracion(db: tuple[Engine, str]) -> None:
    engine, tenant = db
    target(engine, tenant, BEA, date(2026, 11, 1), "20000")
    for n, (amount, person) in enumerate(
        [(40000, BEA), (10000, LUIS), (6000, BEA), (2000, LUIS)], start=1
    ):
        name = "Beatriz" if person == BEA else "Luis"
        opportunity(engine, tenant, n, expected_revenue=Decimal(amount), date_deadline=date(2026, 11, 27),
                    user_id=person, user_id_name=name)  # fmt: skip
    month = window(run(engine, tenant), "mes")
    people = {row["comercial"]: row for row in month["comerciales"]}
    assert people["Beatriz"]["ponderado"] == "23000.00"
    assert people["Beatriz"]["cobertura"] == "1.1500"
    assert people["Luis"]["objetivo"] is None
    top = month["concentracion"]
    assert [o["id"] for o in top["operaciones"]] == [1, 2, 3]
    assert top["peso"] == "0.9655"  # 28.000 de 29.000


def test_un_comercial_solo_ve_lo_suyo(db: tuple[Engine, str]) -> None:
    engine, tenant = db
    opportunity(
        engine, tenant, 1, expected_revenue=Decimal(40000), date_deadline=date(2026, 11, 27)
    )
    opportunity(engine, tenant, 2, expected_revenue=Decimal(10000), date_deadline=date(2026, 11, 27),
                user_id=LUIS, user_id_name="Luis")  # fmt: skip
    month = window(run(engine, tenant, comercial=LUIS), "mes")
    assert month["total"]["ponderado"] == "5000.00"
    assert month["comerciales"] == []
    assert [o["id"] for o in month["concentracion"]["operaciones"]] == [2]


def test_ruta_del_motor(
    db: tuple[Engine, str], client: TestClient, auth_headers: dict[str, str]
) -> None:
    engine, tenant = db
    opportunity(engine, tenant, 1, expected_revenue=Decimal(1000), date_deadline=date(2099, 1, 1))
    run(engine, tenant)
    headers = {**auth_headers, "X-Tenant-Id": tenant}
    body = client.post("/crm/forecast", json={}, headers=headers).json()
    assert [w["id"] for w in body["ventanas"]] == ["mes", "trimestre", "90d", "180d"]
    assert client.post("/crm/forecast", json={"comercial": "x"}, headers=headers).status_code == 422
