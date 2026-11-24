"""Captación, conversión y contratación del módulo de CRM."""

import uuid
from datetime import UTC, date, datetime
from decimal import Decimal
from typing import Any

from sqlalchemy import Engine, text
from sqlalchemy.orm import Session

from engine.crm.activity import contracting, conversion, funnel
from engine.crm.forecast import people_names
from tests.support.crm import BEA, LUIS, insert, opportunity, order

NOV = (date(2026, 11, 1), date(2026, 11, 30))
TODAY = date(2026, 11, 24)


def at(day: date) -> datetime:
    return datetime(day.year, day.month, day.day, 10, tzinfo=UTC)


def refreshed(engine: Engine) -> Session:
    session = Session(engine)
    for view in ("fact_ventas", "fact_oportunidades", "fact_actividades"):
        session.execute(text(f"REFRESH MATERIALIZED VIEW mart.{view}"))
    session.commit()
    return session


def activity(engine: Engine, tenant: str, odoo_id: int, lead: int, **values: Any) -> None:
    insert(engine, "raw.mail_activity", tenant_id=tenant, odoo_id=odoo_id, res_model="crm.lead", res_id=lead,
           activity_type_id_name="Llamada", active=True, **values)  # fmt: skip


def test_embudo_del_periodo_y_conversion_por_origen(db: tuple[Engine, str]) -> None:
    engine, tenant = db
    # Leads de noviembre: dos de feria (uno pasó a oportunidad) y uno de la web.
    opportunity(
        engine, tenant, 1, type="lead", create_date=at(date(2026, 11, 3)), source_id_name="Feria"
    )
    opportunity(engine, tenant, 2, create_date=at(date(2026, 11, 4)), source_id_name="Feria",
                date_conversion=at(date(2026, 11, 10)))  # fmt: skip
    opportunity(engine, tenant, 3, type="lead", create_date=at(date(2026, 11, 5)))
    # Oportunidad de octubre ganada en noviembre, con tres revisiones de presupuesto.
    opportunity(engine, tenant, 4, create_date=at(date(2026, 10, 1)), won_status="won",
                date_closed=at(date(2026, 11, 20)))  # fmt: skip
    for n in range(3):
        order(engine, tenant, 10 + n, "100", date(2026, 11, 12), opportunity_id=4, state="draft",
              create_date=at(date(2026, 11, 12 + n)))  # fmt: skip
    # Un presupuesto cancelado no cuenta como propuesta.
    order(engine, tenant, 20, "100", date(2026, 11, 12), opportunity_id=2, state="cancel",
          create_date=at(date(2026, 11, 12)))  # fmt: skip

    with refreshed(engine) as session:
        result = funnel(session, uuid.UUID(tenant), *NOV)
    stages = {s["id"]: s["real"] for s in result["etapas"]}
    assert stages == {"leads": 3, "cualificadas": 1, "propuestas": 1, "ganadas": 1, "perdidas": 0}
    assert result["reuniones"] is None and "no registra" in result["reuniones_motivo"]
    origins = {o["origen"]: o for o in result["por_origen"]}
    assert origins["Feria"] == {
        "origen": "Feria",
        "leads": 2,
        "cualificadas": 1,
        "ganadas": 0,
        "conversion": "0.5000",
    }
    assert origins["Sin origen registrado"]["leads"] == 1


def test_exito_ciclo_y_motivos(db: tuple[Engine, str]) -> None:
    engine, tenant = db
    created = at(date(2026, 10, 1))
    opportunity(
        engine, tenant, 1, create_date=created, won_status="won", date_closed=at(date(2026, 11, 10))
    )
    opportunity(engine, tenant, 2, create_date=created, won_status="lost", active=False,
                date_closed=at(date(2026, 11, 5)), lost_reason_id_name="Precio")  # fmt: skip
    opportunity(engine, tenant, 3, create_date=created, won_status="lost", active=False,
                date_closed=at(date(2026, 11, 6)), lost_reason_id_name="Precio")  # fmt: skip
    opportunity(engine, tenant, 4, create_date=created, won_status="lost", active=False,
                date_closed=at(date(2026, 11, 7)))  # fmt: skip
    with refreshed(engine) as session:
        result = conversion(session, uuid.UUID(tenant), *NOV, TODAY)
    assert result["exito"] == {"ganadas": 1, "perdidas": 3, "tasa": "0.2500"}
    assert result["ciclo_dias"]["ganadas"] == {"n": 1, "media": 40.0, "mediana": 40}
    assert result["ciclo_dias"]["perdidas"]["mediana"] == 36
    assert result["motivos_perdida"] == [
        {"motivo": "Precio", "n": 2, "porcentaje": "0.6667", "caso_aislado": False},
        {"motivo": "Sin clasificar", "n": 1, "porcentaje": "0.3333", "caso_aislado": True},
    ]


def test_estancadas_con_sus_actividades(db: tuple[Engine, str]) -> None:
    engine, tenant = db
    insert(engine, "odoo_connections", tenant_id=tenant, url="https://empresa.odoo.example",
           database="d", login="l", api_key_last4="abcd")  # fmt: skip
    # Flagship sin avanzar desde octubre, con la tarea de planos vencida y sin teléfono.
    opportunity(engine, tenant, 1, name="Flagship 400 m²", expected_revenue=Decimal(520000),
                create_date=at(date(2026, 10, 19)), date_last_stage_update=at(date(2026, 10, 19)),
                email_from="compras@x.example")  # fmt: skip
    activity(engine, tenant, 1, 1, summary="Solicitar planos", date_deadline=date(2026, 11, 8))
    # Reciente: no está estancada.
    opportunity(engine, tenant, 2, create_date=at(date(2026, 11, 20)))
    with refreshed(engine) as session:
        stalled = conversion(session, uuid.UUID(tenant), *NOV, TODAY)["estancadas"]
    assert stalled["umbral_dias"] == 30
    [item] = stalled["operaciones"]
    assert item["dias_sin_avance"] == 36
    assert item["actividades_vencidas"] == 1 and item["proxima_actividad"] == "2026-11-08"
    assert item["ultima_actividad_realizada"] is None
    assert (item["tiene_correo"], item["tiene_telefono"]) == (True, False)
    assert item["url_odoo"] == "https://empresa.odoo.example/web#id=1&model=crm.lead&view_type=form"


def test_contratacion_por_comercial(db: tuple[Engine, str]) -> None:
    engine, tenant = db
    opportunity(engine, tenant, 1)
    order(engine, tenant, 1, "6000", date(2026, 11, 3), opportunity_id=1)
    order(engine, tenant, 2, "4000", date(2026, 11, 4))
    order(engine, tenant, 3, "9999", date(2026, 11, 4), state="draft")  # sin confirmar: no cuenta
    order(engine, tenant, 4, "1500", date(2026, 11, 9), user_id=LUIS, user_id_name="Luis")
    with refreshed(engine) as session:
        result = contracting(session, uuid.UUID(tenant), *NOV)
    beatriz = result["comerciales"][0]
    assert (beatriz["comercial"], beatriz["contratado"], beatriz["pedidos"]) == (
        "Beatriz",
        "10000.00",
        2,
    )
    assert beatriz["ticket_medio"] == "5000.00"
    assert (beatriz["sin_oportunidad"], beatriz["pedidos_sin_oportunidad"]) == ("4000.00", 1)
    # Las líneas de prueba no traen coste: el margen no es fiable y no se da.
    assert beatriz["margen"] is None and beatriz["lineas_sin_coste"] == 2
    assert result["total"] == {"contratado": "11500.00", "pedidos": 3, "ticket_medio": "3833.33",
                               "sin_oportunidad": "5500.00"}  # fmt: skip
    assert result["preventa"] is None
    with refreshed(engine) as session:
        only_luis = contracting(session, uuid.UUID(tenant), *NOV, comercial=LUIS)
    assert [p["comercial"] for p in only_luis["comerciales"]] == ["Luis"]
    assert BEA != LUIS


def test_nombre_del_comercial_es_el_mas_reciente(db: tuple[Engine, str]) -> None:
    engine, tenant = db
    order(engine, tenant, 1, "100", date(2026, 1, 5), user_id_name="Bea Antigua")
    order(engine, tenant, 2, "100", date(2026, 11, 5))
    with refreshed(engine) as session:
        names = people_names(session, uuid.UUID(tenant))
        sales = contracting(session, uuid.UUID(tenant), date(2026, 1, 1), date(2026, 11, 30))
    assert names[BEA] == "Beatriz"
    assert [p["comercial"] for p in sales["comerciales"]] == ["Beatriz"]
