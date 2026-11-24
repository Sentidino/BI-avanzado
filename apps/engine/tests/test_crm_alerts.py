"""Motor de avisos del CRM: reglas, episodios y estados («Acción de hoy»)."""

import uuid
from datetime import UTC, date, datetime, timedelta
from decimal import Decimal
from typing import Any

import pytest
from sqlalchemy import Engine, text
from sqlalchemy.orm import Session

from engine.crm.alerts import change_state, evaluate_signals, list_cards
from tests.support.crm import BEA, LUIS, insert, opportunity, order, target

TODAY = date(2026, 11, 24)  # martes


def at(day: date) -> datetime:
    return datetime(day.year, day.month, day.day, 10, tzinfo=UTC)


def refreshed(engine: Engine) -> Session:
    session = Session(engine)
    for view in ("fact_ventas", "fact_oportunidades", "fact_actividades"):
        session.execute(text(f"REFRESH MATERIALIZED VIEW mart.{view}"))
    session.commit()
    return session


def stages(engine: Engine, tenant: str) -> None:
    for odoo_id, name, sequence in ((1, "New", 1), (2, "Qualified", 2), (3, "Proposition", 3)):
        insert(engine, "raw.crm_stage", tenant_id=tenant, odoo_id=odoo_id, name=name,
               sequence=sequence, is_won=False)  # fmt: skip
    insert(engine, "raw.crm_stage", tenant_id=tenant, odoo_id=4, name="Won", sequence=70,
           is_won=True)  # fmt: skip


def activity(
    engine: Engine, tenant: str, odoo_id: int, lead: int, deadline: date, **values: Any
) -> None:
    insert(engine, "raw.mail_activity", tenant_id=tenant, odoo_id=odoo_id, res_model="crm.lead",
           res_id=lead, activity_type_id_name="Tarea", date_deadline=deadline,
           active=values.pop("active", True), **values)  # fmt: skip


def user(engine: Engine, tenant: str) -> uuid.UUID:
    with engine.begin() as conn:
        return uuid.UUID(
            str(
                conn.execute(
                    text(
                        "INSERT INTO users (tenant_id, email, name, password_hash, role) "
                        "VALUES (:t, 'bea@x.example', 'Bea', 'x', 'lector') RETURNING id"
                    ),
                    {"t": tenant},
                ).scalar_one()
            )
        )


def cards(engine: Engine, tenant: str, today: date = TODAY, **kwargs: Any) -> dict[str, Any]:
    with refreshed(engine) as session:
        return list_cards(session, uuid.UUID(tenant), today, **kwargs)


def monteverde(engine: Engine, tenant: str) -> None:
    """El ejemplo del documento: flagship de 520.000 € sin fecha, con la tarea de planos vencida."""
    stages(engine, tenant)
    opportunity(engine, tenant, 1, name="Flagship 400 m²", expected_revenue=Decimal(520000),
                probability=Decimal(99), stage_id=1, stage_id_name="New",
                create_date=at(date(2026, 10, 19)), date_last_stage_update=at(date(2026, 10, 19)),
                email_from="compras@monteverde.example")  # fmt: skip
    activity(engine, tenant, 11, 1, date(2026, 11, 8), summary="Solicitar planos al cliente")


def test_monteverde_una_tarjeta_con_todos_sus_motivos(db: tuple[Engine, str]) -> None:
    engine, tenant = db
    monteverde(engine, tenant)
    result = cards(engine, tenant)
    [card] = result["tarjetas"]
    assert card["prioridad"] == "alta"
    rules = [s["regla"] for s in card["senales"]]
    # Primero lo urgente: el compromiso vencido con el cliente.
    assert rules[0] == "vencida"
    assert set(rules) == {"vencida", "parada", "probabilidad_alta", "sin_fecha"}
    overdue = card["senales"][0]["evidencia"]
    assert overdue["resumen"] == "Solicitar planos al cliente"
    assert (overdue["fecha_limite"], overdue["dias_vencida"]) == ("2026-11-08", 16)
    assert card["oportunidad"]["importe"] == "520000.00"
    assert (card["oportunidad"]["tiene_correo"], card["oportunidad"]["tiene_telefono"]) == (
        True,
        False,
    )
    # Sin contacto vinculado en Odoo: la ficha lo dice y no se toma el título por un cliente.
    assert card["oportunidad"]["cliente_asociado"] is False
    assert result["resumen"] == {"alta": 1, "media": 0, "baja": 0}
    # Tiene una tarea pendiente (la vencida): no es «sin próximo paso».
    assert "sin_paso" not in rules


def test_evaluar_dos_veces_no_duplica_y_lo_hecho_no_vuelve(db: tuple[Engine, str]) -> None:
    engine, tenant = db
    monteverde(engine, tenant)
    who = user(engine, tenant)
    first = cards(engine, tenant)["tarjetas"][0]
    assert cards(engine, tenant)["tarjetas"][0]["senales"] == first["senales"]
    with refreshed(engine) as session:
        count = session.execute(text("SELECT count(*) FROM crm_alerts")).scalar_one()
        ids = [s["id"] for s in first["senales"]]
        assert change_state(session, uuid.UUID(tenant), ids, "realizado", who, TODAY) == len(ids)
    assert cards(engine, tenant)["tarjetas"] == []
    with refreshed(engine) as session:
        assert session.execute(text("SELECT count(*) FROM crm_alerts")).scalar_one() == count

    # Un episodio nuevo (otra tarea que vence) sí vuelve a avisar, y solo por eso.
    activity(engine, tenant, 12, 1, date(2026, 11, 20), summary="Enviar valoración")
    [card] = cards(engine, tenant)["tarjetas"]
    assert [(s["regla"], s["evidencia"]["resumen"]) for s in card["senales"]] == [
        ("vencida", "Enviar valoración")
    ]


def test_se_resuelve_solo_cuando_cambian_los_datos(db: tuple[Engine, str]) -> None:
    engine, tenant = db
    stages(engine, tenant)
    opportunity(engine, tenant, 1, stage_id=2, create_date=at(date(2026, 11, 20)),
                date_last_stage_update=at(date(2026, 11, 20)), date_deadline=date(2026, 12, 20))  # fmt: skip
    activity(engine, tenant, 11, 1, date(2026, 11, 22))
    assert [s["regla"] for s in cards(engine, tenant)["tarjetas"][0]["senales"]] == ["vencida"]
    # El comercial la marca como hecha en Odoo: la tarea se archiva con fecha de realización.
    with engine.begin() as conn:
        conn.execute(text("UPDATE raw.mail_activity SET active = false, date_done = '2026-11-24'"))
    activity(engine, tenant, 12, 1, date(2026, 12, 1))
    assert cards(engine, tenant)["tarjetas"] == []
    with refreshed(engine) as session:
        assert session.execute(text("SELECT estado FROM crm_alerts")).scalar_one() == "resuelto"


def test_posponer_hasta_una_fecha(db: tuple[Engine, str]) -> None:
    engine, tenant = db
    monteverde(engine, tenant)
    who = user(engine, tenant)
    ids = [s["id"] for s in cards(engine, tenant)["tarjetas"][0]["senales"]]
    tomorrow = TODAY + timedelta(days=1)
    with refreshed(engine) as session:
        with pytest.raises(ValueError, match="fecha posterior"):
            change_state(session, uuid.UUID(tenant), ids, "pospuesto", who, TODAY, hasta=TODAY)
        with pytest.raises(ValueError, match="motivo"):
            change_state(session, uuid.UUID(tenant), ids, "descartado", who, TODAY, motivo=" ")
        change_state(session, uuid.UUID(tenant), ids, "pospuesto", who, TODAY, hasta=tomorrow)
    today = cards(engine, tenant)
    assert today["tarjetas"] == []
    assert today["pospuestas"][0]["pospuesto_hasta"] == tomorrow.isoformat()
    assert cards(engine, tenant, tomorrow)["tarjetas"][0]["prioridad"] == "alta"


def test_propuesta_enviada_sin_respuesta(db: tuple[Engine, str]) -> None:
    engine, tenant = db
    stages(engine, tenant)
    for odoo_id in (1, 2):
        opportunity(engine, tenant, odoo_id, stage_id=3, create_date=at(date(2026, 11, 1)),
                    date_last_stage_update=at(date(2026, 11, 1)), date_deadline=date(2027, 1, 31))  # fmt: skip
        order(engine, tenant, odoo_id, "5000", date(2026, 11, 5), opportunity_id=odoo_id,
              state="sent")  # fmt: skip
    # La segunda tiene una cita acordada: no hace falta avisar.
    activity(engine, tenant, 21, 2, date(2026, 11, 30))
    with refreshed(engine) as session:
        signals = evaluate_signals(session, uuid.UUID(tenant), TODAY)
    quotes = [s for s in signals if s.regla == "propuesta"]
    assert [(s.oportunidad_id, s.evidencia["dias"]) for s in quotes] == [(1, 19)]


def test_cierre_proximo_sin_paso_es_urgente(db: tuple[Engine, str]) -> None:
    engine, tenant = db
    stages(engine, tenant)
    opportunity(engine, tenant, 1, stage_id=3, expected_revenue=Decimal(30000),
                create_date=at(date(2026, 11, 10)), date_last_stage_update=at(date(2026, 11, 10)),
                date_deadline=date(2026, 12, 2))  # fmt: skip
    [card] = cards(engine, tenant)["tarjetas"]
    assert [s["regla"] for s in card["senales"]] == ["cierre_proximo", "sin_paso"]
    assert card["senales"][0]["evidencia"]["dias_para_cierre"] == 8


def test_cobertura_del_mes_por_comercial(db: tuple[Engine, str]) -> None:
    engine, tenant = db
    target(engine, tenant, BEA, date(2026, 11, 1), "30000")
    order(engine, tenant, 1, "5000", date(2026, 11, 3))
    opportunity(engine, tenant, 1, expected_revenue=Decimal(45000), probability=Decimal(50),
                date_deadline=date(2026, 11, 28))  # fmt: skip
    with refreshed(engine) as session:
        signals = evaluate_signals(session, uuid.UUID(tenant), TODAY)
    [coverage] = [s for s in signals if s.regla == "cobertura"]
    assert coverage.comercial_id == BEA
    e = coverage.evidencia
    assert (e["prevision"], e["cobertura"], e["deficit"]) == ("27500.00", "0.9167", "2500.00")
    # Sin objetivo de empresa, la empresa no es evaluable: no hay aviso para ella.
    assert all(s.comercial_id is not None for s in signals if s.regla == "cobertura")


def test_un_comercial_solo_ve_y_toca_lo_suyo(db: tuple[Engine, str]) -> None:
    engine, tenant = db
    monteverde(engine, tenant)
    opportunity(engine, tenant, 2, user_id=LUIS, user_id_name="Luis",
                create_date=at(date(2026, 11, 20)), date_deadline=date(2027, 3, 1))  # fmt: skip
    who = user(engine, tenant)
    luis = cards(engine, tenant, comercial=LUIS)["tarjetas"]
    assert [c["oportunidad_id"] for c in luis] == [2]
    bea_ids = [s["id"] for s in cards(engine, tenant, comercial=BEA)["tarjetas"][0]["senales"]]
    with refreshed(engine) as session:
        changed = change_state(
            session, uuid.UUID(tenant), bea_ids, "realizado", who, TODAY, comercial=LUIS
        )
    assert changed == 0
    # Sin filtro (administración) se ven las dos.
    assert {c["oportunidad_id"] for c in cards(engine, tenant)["tarjetas"]} == {1, 2}
