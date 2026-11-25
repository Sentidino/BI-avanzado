"""Informes comerciales de un periodo: captación (3), conversión (4), contratación (5) y
referidos (6)."""

import uuid
from datetime import UTC, date, datetime
from decimal import Decimal
from typing import Any

from sqlalchemy import Engine, text
from sqlalchemy.orm import Session

from engine.crm.period_reports import (
    acquisition,
    contracting_report,
    conversion_report,
    referrals_report,
)
from tests.support.crm import LUIS, insert, opportunity, order

TODAY = date(2026, 11, 24)
START, END = date(2026, 1, 1), date(2026, 11, 24)
VIEWS = ("fact_ventas", "fact_oportunidades", "fact_actividades", "dim_cliente", "dim_producto")


def at(day: date) -> datetime:
    return datetime(day.year, day.month, day.day, 10, tzinfo=UTC)


def build(engine: Engine, tenant: str, report: Any, comercial: int | None = None) -> dict[str, Any]:
    with Session(engine) as session:
        for view in VIEWS:
            session.execute(text(f"REFRESH MATERIALIZED VIEW mart.{view}"))
        session.commit()
        return dict(report(session, uuid.UUID(tenant), TODAY, START, END, comercial))


def rows(report: dict[str, Any], table_id: str) -> list[dict[str, Any]]:
    return next(t["filas"] for t in report["tablas"] if t["id"] == table_id)


def test_captacion_sin_plan_no_inventa_objetivo(db: tuple[Engine, str]) -> None:
    engine, tenant = db
    day = at(date(2026, 3, 2))
    opportunity(
        engine, tenant, 1, partner_name="Obrador Sur", source_id_name="Feria", create_date=day
    )
    opportunity(
        engine,
        tenant,
        2,
        type="lead",
        partner_name="Hotel Mar",
        source_id_name="Feria",
        create_date=day,
    )
    opportunity(engine, tenant, 3, type="lead", create_date=day)  # sin empresa
    insert(
        engine,
        "raw.mail_activity",
        tenant_id=tenant,
        odoo_id=70,
        res_model="crm.lead",
        res_id=1,
        activity_type_id_name="Reunión",
        date_deadline=date(2026, 3, 5),
        date_done=date(2026, 3, 5),
        active=False,
        user_id=7,
    )
    report = build(engine, tenant, acquisition)
    embudo = {r["etapa"]: r for r in rows(report, "embudo")}
    assert embudo["Leads nuevos"]["real"] == 3
    assert embudo["Reuniones o demos"]["real"] == 1
    assert (
        embudo["Leads nuevos"]["objetivo"] is None
        and embudo["Leads nuevos"]["cumplimiento"] is None
    )
    empresas = {r["concepto"]: r["n"] for r in rows(report, "empresas")}
    assert empresas == {"Empresas contactadas": 2, "Leads sin empresa identificable": 1}
    [feria] = [r for r in rows(report, "segmentos") if r["dimension"] == "canal"]
    assert (feria["segmento"], feria["empresas"], feria["cualificadas"], feria["conversion"]) == (
        "Feria",
        2,
        1,
        "0.5000",
    )


def test_conversion_presupuestos_una_vez_por_oportunidad(db: tuple[Engine, str]) -> None:
    engine, tenant = db
    opportunity(
        engine,
        tenant,
        1,
        won_status="won",
        date_closed=at(date(2026, 5, 1)),
        create_date=at(date(2026, 4, 1)),
        probability=Decimal(100),
    )
    opportunity(
        engine,
        tenant,
        2,
        won_status="lost",
        active=False,
        lost_reason_id_name="Precio",
        date_closed=at(date(2026, 6, 1)),
        create_date=at(date(2026, 4, 1)),
    )
    opportunity(engine, tenant, 3, expected_revenue=Decimal(9000), create_date=at(date(2026, 4, 1)))
    # La 1 tiene una revisión enviada y otra aceptada: cuenta una vez, como aceptada.
    order(
        engine,
        tenant,
        10,
        "1000",
        date(2026, 4, 10),
        state="sent",
        opportunity_id=1,
        create_date=at(date(2026, 4, 10)),
        amount_untaxed=Decimal(1000),
    )
    order(
        engine,
        tenant,
        11,
        "1200",
        date(2026, 4, 20),
        state="sale",
        opportunity_id=1,
        create_date=at(date(2026, 4, 20)),
        amount_untaxed=Decimal(1200),
    )
    order(
        engine,
        tenant,
        12,
        "800",
        date(2026, 5, 2),
        state="sent",
        opportunity_id=2,
        create_date=at(date(2026, 5, 2)),
        amount_untaxed=Decimal(800),
    )
    order(
        engine,
        tenant,
        13,
        "500",
        date(2026, 5, 3),
        state="draft",
        opportunity_id=3,
        create_date=at(date(2026, 5, 3)),
        amount_untaxed=Decimal(500),
    )
    report = build(engine, tenant, conversion_report)
    fases = {r["fase"]: r["oportunidades"] for r in rows(report, "presupuestos")}
    assert fases == {
        "Preparado, sin enviar": 1,
        "Enviado, pendiente de decisión": 0,
        "Aceptado": 1,
        "Enviado y perdido": 1,
    }
    exito = {r["concepto"]: r for r in rows(report, "exito")}
    assert exito["Tasa de éxito (ganadas / decididas)"]["tasa"] == "0.5000"
    assert exito["Aceptación de presupuestos (aceptados / con decisión)"]["tasa"] == "0.5000"
    [precio] = rows(report, "motivos")
    assert (precio["motivo"], precio["caso"]) == ("Precio", "Caso aislado")


def test_contratacion_conciliaciones_y_sin_preventa(db: tuple[Engine, str]) -> None:
    engine, tenant = db
    opportunity(
        engine,
        tenant,
        1,
        won_status="won",
        probability=Decimal(100),
        expected_revenue=Decimal(5000),
        date_closed=at(date(2026, 6, 1)),
    )
    order(engine, tenant, 20, "3000", date(2026, 6, 3))
    report = build(engine, tenant, contracting_report)
    conc = {r["concepto"]: r for r in rows(report, "conciliacion")}
    assert (
        conc["Ganadas sin pedido confirmado"]["n"],
        conc["Ganadas sin pedido confirmado"]["importe"],
    ) == (1, "5000.00")
    assert conc["Pedidos sin oportunidad"]["importe"] == "3000.00"
    assert any("preventa" in item for item in report["limitaciones"])


def test_referidos_y_cartera_con_nueva_oportunidad(db: tuple[Engine, str]) -> None:
    engine, tenant = db
    # Cliente 501: primer pedido en el periodo, llegó referido.
    opportunity(
        engine,
        tenant,
        1,
        partner_id=501,
        referred="Asesoría Lema",
        won_status="won",
        probability=Decimal(100),
        date_closed=at(date(2026, 3, 1)),
    )
    order(engine, tenant, 30, "4000", date(2026, 3, 5), partner_id=501)
    # Cliente 502: compraba antes y tiene una oportunidad nueva en el periodo.
    order(engine, tenant, 31, "7000", date(2025, 6, 1), partner_id=502)
    opportunity(
        engine,
        tenant,
        2,
        partner_id=502,
        name="Ampliación almacén",
        create_date=at(date(2026, 9, 1)),
    )
    report = build(engine, tenant, referrals_report)
    ind = {r["indicador"]: r for r in rows(report, "indicadores")}
    assert (ind["Nuevos clientes referidos"]["n"], ind["Nuevos clientes referidos"]["de"]) == (1, 1)
    assert ind["Cartera con nueva oportunidad"]["porcentaje"] == "1.0000"
    [cuenta] = rows(report, "cuentas")
    assert cuenta["oportunidad_id"] == 2 and "Ampliación almacén" in cuenta["senal"]
    # Con el ámbito de Luis no aparece nada de Beatriz.
    assert rows(build(engine, tenant, referrals_report, LUIS), "cuentas") == []
