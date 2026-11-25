"""Preparar la llamada: ficha de la oportunidad, selector y ámbito del comercial."""

import uuid
from datetime import date
from decimal import Decimal
from typing import Any

from sqlalchemy import Engine

from engine.crm.call import call_context, call_options
from tests.support.crm import BEA, LUIS, opportunity, order
from tests.test_crm_alerts import TODAY, activity, at, monteverde, refreshed


def context(
    engine: Engine, tenant: str, lead: int, comercial: int | None = None
) -> dict[str, Any] | None:
    with refreshed(engine) as session:
        return call_context(session, uuid.UUID(tenant), lead, TODAY, comercial)


def test_monteverde_ficha_actividad_y_cliente(db: tuple[Engine, str]) -> None:
    engine, tenant = db
    monteverde(engine, tenant)
    result = context(engine, tenant, 1)
    assert result is not None
    ficha = result["ficha"]
    assert ficha["importe"] == "520000.00"
    assert ficha["probabilidades"]["oportunidad"] == "99"
    assert ficha["dias_abierta"] == 36
    assert ficha["dias_en_etapa"] == 36
    assert ficha["cierre_previsto"] is None
    assert ficha["canales"] == {"correo": True, "telefono": False}
    # Sin decisiones en 12 meses no hay referencia histórica: no se inventa.
    assert ficha["probabilidades"]["historica"]["tasa"] is None
    [vencida] = result["actividad"]["vencidas"]
    assert vencida["resumen"] == "Solicitar planos al cliente"
    assert vencida["dias_vencida"] == 16
    assert result["actividad"]["realizadas"] == []
    assert result["cliente"]["cliente_asociado"] is False
    assert (
        "Sin actividad realizada registrada en el historial disponible." in result["limitaciones"]
    )
    # Las señales de «Acción de hoy» llegan como candidatos.
    assert {c["regla"] for c in result["candidatos"]} >= {"vencida", "sin_fecha"}


def test_historico_presupuestos_y_perdidas(db: tuple[Engine, str]) -> None:
    engine, tenant = db
    monteverde(engine, tenant)
    # Tres decididas del equipo en el último año: dos ganadas y una perdida por precio.
    for odoo_id, status, reason in ((2, "won", None), (3, "won", None), (4, "lost", "Precio")):
        opportunity(engine, tenant, odoo_id, team_id_name="Retail", won_status=status,
                    active=status == "won", lost_reason_id_name=reason,
                    probability=Decimal(100 if status == "won" else 0),
                    date_closed=at(date(2026, 9, 1)))  # fmt: skip
    opportunity(engine, tenant, 5, team_id_name="Retail", name="Reforma",
                expected_revenue=Decimal(30000), date_deadline=date(2026, 12, 15))  # fmt: skip
    order(engine, tenant, 50, "12000.00", date(2026, 11, 2), state="sent", opportunity_id=5,
          amount_untaxed=Decimal(12000))  # fmt: skip
    activity(engine, tenant, 51, 5, date(2026, 11, 10), active=False, date_done=date(2026, 11, 10),
             summary="Reunión de alcance")  # fmt: skip
    result = context(engine, tenant, 5)
    assert result is not None
    historica = result["ficha"]["probabilidades"]["historica"]
    assert (historica["nivel"], historica["tasa"], historica["n"]) == ("equipo", "0.6667", 3)
    [quote] = result["ficha"]["presupuestos"]
    assert (quote["estado"], quote["importe_sin_iva"]) == ("enviado", "12000.00")
    assert result["actividad"]["realizadas"][0]["resumen"] == "Reunión de alcance"
    perdidas = result["historico"]["perdidas_del_comercial"]
    assert perdidas == {"n": 1, "motivos": [{"motivo": "Precio", "n": 1}]}


def test_ambito_del_comercial_y_cerradas(db: tuple[Engine, str]) -> None:
    engine, tenant = db
    monteverde(engine, tenant)
    opportunity(engine, tenant, 2, user_id=LUIS, user_id_name="Luis")
    opportunity(engine, tenant, 3, won_status="lost", active=False)
    assert context(engine, tenant, 1, comercial=BEA) is not None
    assert context(engine, tenant, 2, comercial=BEA) is None
    assert context(engine, tenant, 3) is None
    assert context(engine, tenant, 999) is None


def test_selector_marca_accion_de_hoy_primero(db: tuple[Engine, str]) -> None:
    engine, tenant = db
    monteverde(engine, tenant)
    opportunity(engine, tenant, 2, name="Sin avisos", expected_revenue=Decimal(900000),
                date_deadline=date(2027, 3, 1))  # fmt: skip
    activity(engine, tenant, 21, 2, date(2026, 12, 1))
    opportunity(engine, tenant, 3, user_id=LUIS, user_id_name="Luis")
    with refreshed(engine) as session:
        everyone = call_options(session, uuid.UUID(tenant), TODAY)
        mine = call_options(session, uuid.UUID(tenant), TODAY, comercial=LUIS)
    first = everyone["oportunidades"][0]
    assert (first["id"], first["accion_hoy"]) == (1, True)
    assert {o["id"] for o in everyone["oportunidades"]} == {1, 2, 3}
    assert [o["id"] for o in mine["oportunidades"]] == [3]
