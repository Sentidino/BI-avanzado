"""Informe 11: qué seguimiento corresponde hoy, regla a regla."""

import uuid
from datetime import UTC, date, datetime
from decimal import Decimal
from typing import Any

from sqlalchemy import Engine, text
from sqlalchemy.orm import Session

from engine.crm.followup import add_workdays, followups
from tests.support.crm import LUIS, insert, opportunity, order
from tests.test_crm_alerts import activity

TODAY = date(2026, 11, 24)  # martes
SELLER, BUYER = 70, 900
n = iter(range(1, 1000))


def message(engine: Engine, tenant: str, lead: int, day: date, kind: str, author: int) -> None:
    insert(engine, "raw.mail_message", tenant_id=tenant, odoo_id=next(n), model="crm.lead",
           res_id=lead, date=datetime(day.year, day.month, day.day, 9, tzinfo=UTC),
           message_type=kind, author_id=author, is_internal=False)  # fmt: skip


def setup(engine: Engine, tenant: str) -> None:
    insert(engine, "raw.res_users", tenant_id=tenant, odoo_id=7, partner_id=SELLER, share=False)


def run(engine: Engine, tenant: str, comercial: int | None = None) -> dict[str, Any]:
    with Session(engine) as session:
        for view in ("fact_oportunidades", "fact_actividades", "fact_mensajes"):
            session.execute(text(f"REFRESH MATERIALIZED VIEW mart.{view}"))
        session.commit()
        return followups(session, uuid.UUID(tenant), TODAY, comercial)


def rows(report: dict[str, Any], table_id: str) -> dict[int, dict[str, Any]]:
    table = next(t for t in report["tablas"] if t["id"] == table_id)
    return {r["oportunidad_id"]: r for r in table["filas"]}


def test_dias_laborables_saltan_el_fin_de_semana() -> None:
    assert add_workdays(date(2026, 11, 19), 3) == date(2026, 11, 24)  # jueves -> martes
    assert add_workdays(date(2026, 11, 20), 3) == date(2026, 11, 25)  # viernes -> miércoles


def test_cadencia_respuesta_humana_y_automatica(db: tuple[Engine, str]) -> None:
    engine, tenant = db
    setup(engine, tenant)
    # 1: un intento el jueves 19, sin respuesta -> toca hoy.
    opportunity(engine, tenant, 1, partner_name="Obrador Sur", email_from="a@x.example")
    message(engine, tenant, 1, date(2026, 11, 19), "email_outgoing", SELLER)
    # 2: el comprador respondió después del intento -> atender, cadencia en pausa.
    opportunity(engine, tenant, 2, partner_name="Hotel Mar", phone="600000000")
    message(engine, tenant, 2, date(2026, 11, 19), "email_outgoing", SELLER)
    message(engine, tenant, 2, date(2026, 11, 20), "email", BUYER)
    # 3: solo una respuesta automática -> no pausa nada.
    opportunity(engine, tenant, 3, partner_name="Talleres Lema")
    message(engine, tenant, 3, date(2026, 11, 19), "email_outgoing", SELLER)
    message(engine, tenant, 3, date(2026, 11, 20), "out_of_office", BUYER)
    today = rows(run(engine, tenant), "hoy")
    assert (today[1]["que_toca"], today[1]["fecha_recomendada"]) == (
        "Seguimiento estándar",
        "2026-11-24",
    )
    assert (today[1]["canal"], today[1]["respuesta"]) == ("Correo", None)
    assert today[2]["que_toca"] == "Atender la respuesta: cadencia en pausa"
    assert today[2]["respuesta"] == "Respuesta humana el 20 nov 2026"
    assert today[2]["canal"] == "Teléfono"
    assert today[3]["que_toca"] == "Seguimiento estándar"
    assert "automática" in today[3]["respuesta"]
    assert today[3]["canal"] is None


def test_fecha_acordada_cita_e_intentos(db: tuple[Engine, str]) -> None:
    engine, tenant = db
    setup(engine, tenant)
    # 1: fecha acordada el viernes 27: manda sobre la cadencia (el intento fue el día 10).
    opportunity(engine, tenant, 1)
    message(engine, tenant, 1, date(2026, 11, 10), "email_outgoing", SELLER)
    activity(engine, tenant, 50, 1, date(2026, 11, 27), summary="Llamar tras su comité")
    # 2: cita confirmada el jueves 26.
    opportunity(engine, tenant, 2)
    insert(engine, "raw.mail_activity", tenant_id=tenant, odoo_id=51, res_model="crm.lead", res_id=2,
           activity_type_id_name="Reunión", date_deadline=date(2026, 11, 26), active=True)  # fmt: skip
    # 3: tres intentos sin respuesta.
    opportunity(engine, tenant, 3)
    for day in (10, 13, 18):
        message(engine, tenant, 3, date(2026, 11, day), "email_outgoing", SELLER)
    report = run(engine, tenant)
    soon, today = rows(report, "proximos"), rows(report, "hoy")
    assert soon[1]["que_toca"] == "Fecha acordada: Llamar tras su comité"
    assert soon[1]["fecha_recomendada"] == "2026-11-27"
    assert soon[2]["que_toca"] == "Preparar la reunión"
    assert today[3]["que_toca"] == "Revisar canal o interlocutor (3 intentos sin respuesta)"
    assert 1 not in today and 2 not in today


def test_no_contactar_referido_y_una_cuenta_un_seguimiento(db: tuple[Engine, str]) -> None:
    engine, tenant = db
    setup(engine, tenant)
    opportunity(engine, tenant, 1, partner_name="Hotel Mar")
    insert(engine, "crm_followup_prefs", tenant_id=tenant, oportunidad_id=1, no_contactar=True)
    opportunity(engine, tenant, 2, referred="Asesoría Lema")
    # Dos oportunidades de la misma cuenta con propuesta enviada: un solo seguimiento.
    for lead, amount in ((3, 9000), (4, 4000)):
        opportunity(engine, tenant, lead, partner_name="Obrador Sur, S.L.",
                    expected_revenue=Decimal(amount))  # fmt: skip
        order(engine, tenant, lead * 10, str(amount), date(2026, 11, 2), state="sent",
              opportunity_id=lead)  # fmt: skip
    opportunity(engine, tenant, 5, user_id=LUIS, user_id_name="Luis")
    report = run(engine, tenant)
    today = rows(report, "hoy")
    assert 1 not in today and 1 in rows(report, "suprimidos")
    assert today[2]["motivo"] == "Referido: pedir presentación al prescriptor"
    assert today[3]["otras_de_la_cuenta"] == 1 and 4 not in today
    assert today[3]["motivo"] == "Propuesta enviada"
    assert "Sin mensajes sincronizados" in today[3]["nota"]
    medicion = {
        r["motivo"]: r for r in next(t for t in report["tablas"] if t["id"] == "medicion")["filas"]
    }
    assert medicion["Propuesta enviada"]["oportunidades"] == 2
    # Con el ámbito de Luis solo sale lo suyo.
    assert set(rows(run(engine, tenant, LUIS), "hoy")) == {5}
