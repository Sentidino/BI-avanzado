"""Informe 10: encaje e interés por separado, y la cola de la semana."""

import json
import uuid
from datetime import UTC, date, datetime
from typing import Any

from sqlalchemy import Engine, text
from sqlalchemy.orm import Session

from engine.crm.priority import HIGH, LOW, UNKNOWN, fit, priority
from tests.support.crm import LUIS, insert, opportunity

TODAY = date(2026, 11, 24)
SELLER, BUYER = 70, 900
CONFIG = {"sectores": ["Distribución"], "zonas": [], "min": 20, "max": 100, "dias": 30}
n = iter(range(1, 1000))


def message(engine: Engine, tenant: str, lead: int, day: date, kind: str, author: int) -> None:
    insert(engine, "raw.mail_message", tenant_id=tenant, odoo_id=next(n), model="crm.lead",
           res_id=lead, date=datetime(day.year, day.month, day.day, 9, tzinfo=UTC),
           message_type=kind, author_id=author, is_internal=False)  # fmt: skip


def configure(engine: Engine, tenant: str) -> None:
    insert(engine, "raw.res_users", tenant_id=tenant, odoo_id=7, partner_id=SELLER, share=False)
    with engine.begin() as conn:
        conn.execute(
            text(
                "INSERT INTO crm_fit_config (tenant_id, sectores, plantilla_min, plantilla_max) "
                "VALUES (:t, CAST(:s AS jsonb), 20, 100)"
            ),
            {"t": tenant, "s": json.dumps(["Distribución"])},
        )


def facts(engine: Engine, tenant: str, lead: int, **values: Any) -> None:
    insert(engine, "crm_account_facts", tenant_id=tenant, oportunidad_id=lead, **values)


def run(engine: Engine, tenant: str, comercial: int | None = None) -> dict[str, Any]:
    with Session(engine) as session:
        for view in ("dim_cliente", "fact_mensajes"):
            session.execute(text(f"REFRESH MATERIALIZED VIEW mart.{view}"))
        session.commit()
        return priority(session, uuid.UUID(tenant), TODAY, comercial)


def queue(report: dict[str, Any]) -> list[dict[str, Any]]:
    return list(next(t["filas"] for t in report["tablas"] if t["id"] == "cola"))


def test_encaje_alto_bajo_y_desconocido() -> None:
    assert fit(CONFIG, "distribucion", None, 50)[0] == HIGH  # sin tildes ni mayúsculas
    assert fit(CONFIG, "Hostelería", None, 50)[0] == LOW
    assert fit(CONFIG, "Distribución", None, 500)[0] == LOW
    level, evidence, missing = fit(CONFIG, "Distribución", None, None)
    assert (level, missing) == (UNKNOWN, "plantilla") and "plantilla sin dato" in evidence
    assert fit({**CONFIG, "sectores": [], "min": None, "max": None}, "x", "y", 5)[0] == UNKNOWN


def test_matriz_de_la_semana(db: tuple[Engine, str]) -> None:
    engine, tenant = db
    configure(engine, tenant)
    # 1: distribuidora de 50 empleados que aún no ha contestado (ejemplo del documento).
    opportunity(engine, tenant, 1, type="lead", partner_name="Distribuciones Lema")
    facts(engine, tenant, 1, sector="Distribución", plantilla=50)
    message(engine, tenant, 1, date(2026, 11, 20), "email_outgoing", SELLER)  # esfuerzo nuestro
    # 2: pidió reunión hace poco y falta conocer el tamaño; ya le contestamos.
    opportunity(engine, tenant, 2, type="lead", partner_name="Hotel Mar")
    message(engine, tenant, 2, date(2026, 11, 18), "email", BUYER)
    message(engine, tenant, 2, date(2026, 11, 19), "email_outgoing", SELLER)
    # 3: escribió ayer y nadie ha contestado.
    opportunity(engine, tenant, 3, type="lead", partner_name="Talleres Sur")
    message(engine, tenant, 3, date(2026, 11, 23), "email", BUYER)
    # 4: encaje alto y respuesta reciente ya atendida.
    opportunity(engine, tenant, 4, partner_name="Distribuciones Norte")
    facts(engine, tenant, 4, sector="Distribución", plantilla=80)
    message(engine, tenant, 4, date(2026, 11, 10), "email", BUYER)
    message(engine, tenant, 4, date(2026, 11, 11), "email_outgoing", SELLER)
    # 5: sin nada; 6: sector fuera del criterio; 7: su respuesta ya no está vigente.
    opportunity(engine, tenant, 5, type="lead", partner_name="Sin Datos SA")
    opportunity(engine, tenant, 6, type="lead", partner_name="Bar Central")
    facts(engine, tenant, 6, sector="Hostelería", plantilla=30)
    opportunity(engine, tenant, 7, type="lead", partner_name="Antigua SL")
    message(engine, tenant, 7, date(2026, 9, 1), "email", BUYER)
    message(engine, tenant, 7, date(2026, 9, 2), "email_outgoing", SELLER)
    opportunity(engine, tenant, 8, won_status="lost", active=False)  # cerrada: no entra
    report = run(engine, tenant)
    rows = queue(report)
    assert [r["oportunidad_id"] for r in rows[:4]] == [3, 4, 2, 1]
    by = {r["oportunidad_id"]: r for r in rows}
    assert by[3]["motivo"] == "Solicitud sin respuesta"
    assert (by[4]["encaje"], by[4]["interes"]) == (HIGH, HIGH)
    assert by[4]["proxima_accion"] == "Preparar la conversación de cualificación"
    assert (by[2]["encaje"], by[2]["interes"]) == (UNKNOWN, HIGH)
    assert (by[1]["encaje"], by[1]["interes"]) == (HIGH, UNKNOWN)
    assert by[1]["proxima_accion"] == "Identificar interlocutor y vía de entrada"
    assert by[5]["proxima_accion"] == "Enriquecer un dato: sector"
    assert by[6]["encaje"] == LOW and rows[-1]["oportunidad_id"] == 6
    assert by[7]["interes"] == UNKNOWN and "ya no vigente" in by[7]["evidencia"]
    assert 8 not in by
    cohorts = {
        r["grupo"]: r for r in next(t["filas"] for t in report["tablas"] if t["id"] == "cohortes")
    }
    assert cohorts["Solicitud sin respuesta"] == {"grupo": "Solicitud sin respuesta", "cuentas": 1,
                                                  "con_respuesta": 1, "con_reunion": 0}  # fmt: skip


def test_sin_criterios_y_ambito(db: tuple[Engine, str]) -> None:
    engine, tenant = db
    opportunity(engine, tenant, 1, type="lead")
    opportunity(engine, tenant, 2, type="lead", user_id=LUIS, user_id_name="Luis")
    report = run(engine, tenant)
    assert {r["encaje"] for r in queue(report)} == {UNKNOWN}
    assert "No hay criterios de encaje configurados" in report["limitaciones"][0]
    assert [r["oportunidad_id"] for r in queue(run(engine, tenant, LUIS))] == [2]
