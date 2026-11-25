"""Informes comerciales: dirección (1) y cambios en la previsión (9)."""

import uuid
from datetime import UTC, date, datetime
from decimal import Decimal
from typing import Any

from sqlalchemy import Engine, text
from sqlalchemy.orm import Session

from engine.crm.reports import changes, direction
from tests.support.crm import BEA, LUIS, insert, opportunity, order, target

TODAY = date(2026, 11, 24)


def refreshed(engine: Engine) -> Session:
    session = Session(engine)
    for view in ("fact_ventas", "fact_oportunidades"):
        session.execute(text(f"REFRESH MATERIALIZED VIEW mart.{view}"))
    session.commit()
    return session


def table(report: dict[str, Any], table_id: str) -> dict[str, Any]:
    return next(t for t in report["tablas"] if t["id"] == table_id)


def test_direccion_por_comercial_equipo_y_total(db: tuple[Engine, str]) -> None:
    engine, tenant = db
    opportunity(engine, tenant, 1, team_id_name="Retail", expected_revenue=Decimal(20000),
                probability=Decimal(50), date_deadline=date(2026, 11, 28))  # fmt: skip
    opportunity(engine, tenant, 2, team_id_name="Retail", user_id=LUIS, user_id_name="Luis",
                expected_revenue=Decimal(8000), probability=Decimal(25),
                date_deadline=date(2026, 11, 30))  # fmt: skip
    opportunity(engine, tenant, 3, expected_revenue=Decimal(50000))  # sin fecha
    order(engine, tenant, 10, "5000", date(2026, 11, 10))
    order(engine, tenant, 11, "3000", date(2026, 10, 12))  # mes anterior, antes del día 24
    target(engine, tenant, BEA, date(2026, 11, 1), "30000")
    target(engine, tenant, LUIS, date(2026, 11, 1), "10000")
    with refreshed(engine) as session:
        report = direction(session, uuid.UUID(tenant), TODAY)
    month = table(report, "prevision-mes")
    rows = {(r["nivel"], r["nombre"]): r for r in month["filas"]}
    bea, luis = rows[("Comercial", "Beatriz")], rows[("Comercial", "Luis")]
    assert (bea["contratado"], bea["ponderado"], bea["prevision"]) == (
        "5000.00",
        "10000.00",
        "15000.00",
    )
    assert (bea["cobertura"], bea["deficit"]) == ("0.5000", "15000.00")
    assert luis["ponderado"] == "2000.00"
    # El equipo agrega importes y después calcula el porcentaje: 17.000 / 40.000.
    team = rows[("Equipo", "Retail")]
    assert (team["objetivo"], team["prevision"], team["cobertura"]) == (
        "40000.00",
        "17000.00",
        "0.4250",
    )
    # Sin objetivo de empresa, el total no tiene cobertura: no se inventa.
    assert month["pie"]["prevision"] == "17000.00"
    assert month["pie"]["cobertura"] is None
    previous = table(report, "periodo-anterior")["filas"][0]
    assert (previous["contratado_anterior"], previous["contratado"], previous["variacion"]) == (
        "3000.00",
        "5000.00",
        "2000.00",
    )
    out = {r["motivo"]: r for r in table(report, "fuera-de-prevision")["filas"]}
    assert out["Sin fecha de cierre"] == {
        "motivo": "Sin fecha de cierre",
        "oportunidades": 1,
        "importe": "50000.00",
    }
    assert {c["nombre"] for c in report["comerciales"]} == {"Beatriz", "Luis"}


def snap(engine: Engine, tenant: str, week: date, op: int, amount: int, prob: str, close: date | None,
         estado: str = "abierta", **values: Any) -> None:  # fmt: skip
    insert(engine, "pipeline_snapshots", tenant_id=tenant, semana=week, oportunidad_id=op,
           captured_at=datetime(week.year, week.month, week.day, 9, tzinfo=UTC),
           nombre=values.pop("nombre", f"Oportunidad {op}"), comercial_id=BEA, comercial="Beatriz",
           etapa=values.pop("etapa", "Propuesta"), importe=Decimal(amount),
           probabilidad=Decimal(prob), fecha_prevista=close, estado=estado)  # fmt: skip


A, B = date(2027, 2, 8), date(2027, 2, 15)  # dos lunes de febrero


def test_aplazamiento_de_febrero_a_marzo(db: tuple[Engine, str]) -> None:
    """Prueba de dirección del documento: 80.000 € al 50 % pasan del 25 de febrero al 15 de
    marzo. Febrero pierde 80.000 de cartera y 40.000 de ponderado; en el trimestre, cero."""
    engine, tenant = db
    snap(engine, tenant, A, 1, 80000, "0.5", date(2027, 2, 25))
    snap(engine, tenant, B, 1, 80000, "0.5", date(2027, 3, 15))
    with refreshed(engine) as session:
        month = changes(session, uuid.UUID(tenant), TODAY, "mes", A, B)
        quarter = changes(session, uuid.UUID(tenant), TODAY, "trimestre", A, B)
    bridge = {r["concepto"]: r for r in table(month, "puente")["filas"]}
    assert bridge["Salidas por cambio de fecha"]["importe"] == "-80000.00"
    assert bridge["Salidas por cambio de fecha"]["ponderado"] == "-40000.00"
    assert bridge["Cartera abierta al segundo corte"]["importe"] == "0.00"
    bridge_q = {r["concepto"]: r for r in table(quarter, "puente")["filas"]}
    assert bridge_q["Cartera abierta al primer corte"]["importe"] == "80000.00"
    assert bridge_q["Cartera abierta al segundo corte"]["importe"] == "80000.00"
    [move] = table(quarter, "movimientos")["filas"]
    assert (move["categoria"], move["variacion"], move["impacto_ponderado"]) == (
        "Cambio de etapa o de fecha",
        "0.00",
        "0.00",
    )


def test_puente_cuadra_con_todas_las_categorias(db: tuple[Engine, str]) -> None:
    engine, tenant = db
    feb = date(2027, 2, 20)
    snap(engine, tenant, A, 1, 10000, "0.5", feb)  # ganada
    snap(engine, tenant, B, 1, 10000, "1", feb, estado="ganada")
    snap(engine, tenant, A, 2, 6000, "0.3", feb)  # perdida
    snap(engine, tenant, B, 2, 6000, "0", feb, estado="perdida")
    snap(engine, tenant, A, 3, 20000, "0.4", feb)  # cambia importe y probabilidad
    snap(engine, tenant, B, 3, 25000, "0.6", feb)
    snap(engine, tenant, B, 4, 7000, "0.1", feb)  # alta
    snap(engine, tenant, A, 5, 9000, "0.2", date(2027, 4, 1))  # entra por fecha
    snap(engine, tenant, B, 5, 9000, "0.2", feb)
    snap(engine, tenant, A, 6, 4000, "0.5", feb)  # ya no consta
    with refreshed(engine) as session:
        report = changes(session, uuid.UUID(tenant), TODAY, "mes", A, B)
    bridge = {r["concepto"]: r for r in table(report, "puente")["filas"]}
    assert bridge["Cartera abierta al primer corte"]["importe"] == "40000.00"
    assert bridge["Ganadas"]["importe"] == "-10000.00"
    assert bridge["Perdidas"]["importe"] == "-6000.00"
    assert bridge["Cambios de importe"]["importe"] == "5000.00"
    assert bridge["Altas"]["importe"] == "7000.00"
    assert bridge["Entradas por fecha"]["importe"] == "9000.00"
    assert bridge["Fuera del perímetro (ya no consta)"]["importe"] == "-4000.00"
    assert bridge["Cartera abierta al segundo corte"]["importe"] == "41000.00"
    # Ponderado: 25.000 por 0,6 + 7.000 por 0,1 + 9.000 por 0,2 = 17.500. Cambio de probabilidad
    # de la 3: 25.000 por (0,6 - 0,4) = 5.000.
    assert bridge["Cartera abierta al segundo corte"]["ponderado"] == "17500.00"
    assert bridge["Cambios de probabilidad"]["ponderado"] == "5000.00"
    moves = table(report, "movimientos")["filas"]
    assert moves[0]["oportunidad_id"] == 1  # la mayor variación primero


def test_sin_primera_instantanea_no_evaluable(db: tuple[Engine, str]) -> None:
    engine, tenant = db
    snap(engine, tenant, B, 1, 1000, "0.5", date(2027, 2, 20))
    with refreshed(engine) as session:
        report = changes(session, uuid.UUID(tenant), TODAY)
    assert report["evaluable"] is False
    assert report["tablas"] == []
    assert "No evaluable" in report["limitaciones"][0]
