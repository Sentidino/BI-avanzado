"""Informe 15: lo previsto en cada instantánea frente a lo contratado después."""

import uuid
from datetime import UTC, date, datetime
from decimal import Decimal
from typing import Any

from sqlalchemy import Engine, text
from sqlalchemy.orm import Session

from engine.crm.reliability import CAUSES, _verdict, reliability
from tests.support.crm import BEA, LUIS, insert, opportunity, order

TODAY = date(2026, 11, 24)
CUT = date(2026, 8, 3)  # lunes; a 90 días vence el 1 de noviembre


def snap(engine: Engine, tenant: str, lead: int, amount: str, probability: str,
         deadline: date | None, week: date = CUT, person: int = BEA) -> None:  # fmt: skip
    insert(engine, "pipeline_snapshots", tenant_id=tenant, semana=week, oportunidad_id=lead,
           captured_at=datetime(week.year, week.month, week.day, 10, tzinfo=UTC),
           importe=Decimal(amount), probabilidad=Decimal(probability), fecha_prevista=deadline,
           estado="abierta", comercial_id=person)  # fmt: skip


def run(engine: Engine, tenant: str, comercial: int | None = None) -> dict[str, Any]:
    with Session(engine) as session:
        for view in ("fact_ventas", "fact_oportunidades"):
            session.execute(text(f"REFRESH MATERIALIZED VIEW mart.{view}"))
        session.commit()
        return reliability(session, uuid.UUID(tenant), TODAY, comercial)


def rows(report: dict[str, Any], table_id: str) -> list[dict[str, Any]]:
    return next(t["filas"] for t in report["tablas"] if t["id"] == table_id)


def scenario(engine: Engine, tenant: str) -> None:
    # 1: contratada a tiempo; ya tenía 2.000 € contratados antes del corte.
    opportunity(engine, tenant, 1, won_status="won", probability=Decimal(100))
    snap(engine, tenant, 1, "10000", "0.5", date(2026, 9, 15))
    order(engine, tenant, 10, "2000", date(2026, 7, 1), opportunity_id=1)
    order(engine, tenant, 11, "9000", date(2026, 9, 20), opportunity_id=1)
    # 2: perdida dentro de la ventana.
    opportunity(engine, tenant, 2, won_status="lost", active=False,
                date_closed=datetime(2026, 9, 1, tzinfo=UTC))  # fmt: skip
    snap(engine, tenant, 2, "20000", "0.25", date(2026, 10, 1))
    # 3: sigue abierta al vencer.
    opportunity(engine, tenant, 3)
    snap(engine, tenant, 3, "8000", "0.75", date(2026, 10, 15))
    # 4: con cierre previsto fuera de la ventana, pero contratada dentro.
    opportunity(engine, tenant, 4)
    snap(engine, tenant, 4, "4000", "0.5", date(2027, 3, 1))
    order(engine, tenant, 12, "4000", date(2026, 10, 10), opportunity_id=4)
    # Pedido sin oportunidad: no era visible en el corte.
    order(engine, tenant, 13, "3000", date(2026, 10, 20))
    # Un borrador y un pedido fuera de la ventana no cuentan.
    order(engine, tenant, 14, "7000", date(2026, 10, 5), state="draft")
    order(engine, tenant, 15, "7000", date(2026, 11, 10))


def test_previsto_real_y_reparto_del_error_sin_resto(db: tuple[Engine, str]) -> None:
    engine, tenant = db
    scenario(engine, tenant)
    report = run(engine, tenant)
    assert report["evaluable"] is True
    (summary,) = rows(report, "resumen")
    assert summary["horizonte"] == "90 días"
    assert (summary["previsto"], summary["real"], summary["error"]) == (
        "15000.00",
        "16000.00",
        "-1000.00",
    )
    assert summary["error_absoluto_medio"] == "1000.00"
    assert rows(report, "recomendacion")[0]["recomendacion"] == "Seguir observando"
    (window,) = rows(report, "ventanas")
    assert (window["real_conocidas"], window["real_no_visible"]) == ("13000.00", "3000.00")
    causes = {r["causa"]: r["efecto"] for r in rows(report, "causas")}
    assert causes == {
        CAUSES["desplazada"]: "6000.00",
        CAUSES["perdida"]: "5000.00",
        CAUSES["importe"]: "-5000.00",
        CAUSES["fuera_fecha"]: "-4000.00",
        CAUSES["no_visible"]: "-3000.00",
    }
    assert sum(Decimal(v) for v in causes.values()) == Decimal(summary["error"])
    main = [r["causa"] for r in rows(report, "causas") if r["principal"]]
    assert main == [CAUSES["desplazada"]]


def test_calibracion_por_banda_y_maduracion(db: tuple[Engine, str]) -> None:
    engine, tenant = db
    scenario(engine, tenant)
    report = run(engine, tenant)
    bands = {r["banda"]: (r["n"], r["contratada_a_tiempo"]) for r in rows(report, "bandas")}
    assert bands == {
        "25 a 50 %": (1, "0.0000"),
        "50 a 75 %": (1, "1.0000"),
        "75 a 100 %": (1, "0.0000"),
    }
    maturity = {r["horizonte"]: r for r in rows(report, "maduracion")}
    assert maturity["90 días"]["estado"] == "Evaluable"
    assert maturity["180 días"]["estado"] == "Pendiente de maduración"
    assert maturity["180 días"]["evaluable_desde"] == "2027-01-31"


def test_sin_instantaneas_maduras_no_inventa_nada(db: tuple[Engine, str]) -> None:
    engine, tenant = db
    empty = run(engine, tenant)
    assert empty["evaluable"] is False
    assert {r["estado"] for r in rows(empty, "maduracion")} == {"Sin instantáneas"}
    opportunity(engine, tenant, 1)
    snap(engine, tenant, 1, "10000", "0.5", date(2026, 12, 15), week=date(2026, 11, 16))
    order(engine, tenant, 10, "5000", date(2026, 11, 20), opportunity_id=1)
    recent = run(engine, tenant)
    assert recent["evaluable"] is False
    assert rows(recent, "resumen") == [] and rows(recent, "ventanas") == []
    assert {r["estado"] for r in rows(recent, "maduracion")} == {"Pendiente de maduración"}
    assert recent["limitaciones"][0].startswith("Pendiente de maduración")


def test_la_cartera_de_un_comercial_solo_ve_lo_suyo(db: tuple[Engine, str]) -> None:
    engine, tenant = db
    scenario(engine, tenant)
    opportunity(engine, tenant, 5, user_id=LUIS, user_id_name="Luis")
    snap(engine, tenant, 5, "1000", "0.5", date(2026, 9, 1), person=LUIS)
    (summary,) = rows(run(engine, tenant, LUIS), "resumen")
    assert (summary["previsto"], summary["real"]) == ("500.00", "0.00")
    assert summary["desviacion"] is None


def test_la_recomendacion_sigue_un_criterio_fijo() -> None:
    zero = {cause: Decimal(0) for cause in CAUSES}

    def window(error: str) -> dict[str, Any]:
        return {"real": Decimal(1000), "error": Decimal(error)}

    assert _verdict([window("900")] * 3, zero)[0] == "Seguir observando"
    assert _verdict([window("100")] * 4, zero)[0] == "Conservar"
    verdict, reason = _verdict([window("400")] * 4, {**zero, "perdida": Decimal(1600)})
    assert verdict == "Revisar" and "previó de más" in reason and "pérdidas" in reason
