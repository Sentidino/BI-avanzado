"""Informe 14: salud de las propuestas con metadatos de mensajes (nunca su contenido)."""

import uuid
from datetime import UTC, date, datetime
from decimal import Decimal
from typing import Any

from sqlalchemy import Engine, text
from sqlalchemy.orm import Session

from engine.crm.health import health
from tests.support.crm import insert, opportunity, order
from tests.test_crm_alerts import activity

TODAY = date(2026, 11, 24)
SELLER, BUYER, OTHER_BUYER = 70, 900, 901
n = iter(range(1, 1000))


def message(engine: Engine, tenant: str, lead: int, day: date, kind: str, author: int,
            internal: bool = False) -> None:  # fmt: skip
    insert(engine, "raw.mail_message", tenant_id=tenant, odoo_id=next(n), model="crm.lead",
           res_id=lead, date=datetime(day.year, day.month, day.day, 9, tzinfo=UTC),
           message_type=kind, author_id=author, is_internal=internal)  # fmt: skip


def run(engine: Engine, tenant: str) -> dict[str, Any]:
    with Session(engine) as session:
        for view in ("fact_oportunidades", "fact_actividades", "fact_mensajes"):
            session.execute(text(f"REFRESH MATERIALIZED VIEW mart.{view}"))
        session.commit()
        return health(session, uuid.UUID(tenant), TODAY)


def rows(report: dict[str, Any], table_id: str) -> list[dict[str, Any]]:
    return next(t["filas"] for t in report["tablas"] if t["id"] == table_id)


def test_clasifica_comprador_comercial_y_automatica(db: tuple[Engine, str]) -> None:
    engine, tenant = db
    insert(engine, "raw.res_users", tenant_id=tenant, odoo_id=7, partner_id=SELLER, share=False)
    opportunity(engine, tenant, 1)
    message(engine, tenant, 1, date(2026, 11, 2), "email", BUYER)  # correo entrante
    message(engine, tenant, 1, date(2026, 11, 3), "email", SELLER)  # el comercial, desde su correo
    message(engine, tenant, 1, date(2026, 11, 4), "email_outgoing", SELLER)
    message(engine, tenant, 1, date(2026, 11, 5), "out_of_office", BUYER)
    message(engine, tenant, 1, date(2026, 11, 6), "comment", SELLER, internal=True)
    run(engine, tenant)
    with engine.connect() as conn:
        parts = conn.execute(
            text("SELECT parte, interna FROM mart.fact_mensajes ORDER BY fecha")
        ).all()
    assert [tuple(p) for p in parts] == [
        ("comprador", False),
        ("comercial", False),
        ("comercial", False),
        ("automatica", False),
        ("comercial", True),
    ]


def test_seguimientos_sin_respuesta_e_interlocutor_unico(db: tuple[Engine, str]) -> None:
    engine, tenant = db
    insert(engine, "raw.res_users", tenant_id=tenant, odoo_id=7, partner_id=SELLER, share=False)
    opportunity(engine, tenant, 1, expected_revenue=Decimal(40000))
    order(engine, tenant, 10, "40000", date(2026, 10, 20), state="sent", opportunity_id=1)
    message(engine, tenant, 1, date(2026, 10, 25), "email", BUYER)
    for day in (28, 30, 31):
        message(engine, tenant, 1, date(2026, 10, day), "comment", SELLER)
    [op] = rows(run(engine, tenant), "operaciones")
    assert op["ultima_senal_comprador"] == "2026-10-25"
    assert op["seguimientos_sin_respuesta"] == 3
    assert op["interlocutores"] == 1
    causes = op["causa"]
    assert "3 seguimientos sin respuesta registrada" in causes
    assert "Comprador sin señal desde hace 30 días" in causes
    assert "Un solo interlocutor" in causes
    assert "Sin compromiso vigente" in causes


def test_espera_acordada_y_nota_interna(db: tuple[Engine, str]) -> None:
    engine, tenant = db
    insert(engine, "raw.res_users", tenant_id=tenant, odoo_id=7, partner_id=SELLER, share=False)
    opportunity(engine, tenant, 1)
    message(engine, tenant, 1, date(2026, 10, 1), "email", BUYER)
    message(engine, tenant, 1, date(2026, 10, 2), "email", OTHER_BUYER)
    message(engine, tenant, 1, date(2026, 11, 20), "comment", SELLER, internal=True)
    # El comprador pidió hablar el 10 de diciembre: hay una actividad con esa fecha.
    activity(engine, tenant, 50, 1, date(2026, 12, 10), summary="Llamar tras su comité")
    [op] = rows(run(engine, tenant), "operaciones")
    assert op["causa"] is None
    assert op["compromiso"] == "Llamar tras su comité"
    assert op["dias_hasta_hito"] == 16
    assert "Espera acordada hasta el 2026-12-10" in op["evidencia"]
    assert "Nota interna posterior" in op["evidencia"]


def test_sin_mensajes_sin_senal_registrada(db: tuple[Engine, str]) -> None:
    engine, tenant = db
    opportunity(engine, tenant, 1)
    report = run(engine, tenant)
    [op] = rows(report, "operaciones")
    assert op["ultima_senal_comprador"] is None
    assert "Sin señal registrada del comprador" in op["causa"]
    cobertura = {r["canal"]: r for r in rows(report, "cobertura")}
    assert cobertura["Mensajes de Odoo (metadatos)"]["n"] == 0
