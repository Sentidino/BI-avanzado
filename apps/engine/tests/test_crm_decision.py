"""Informe 12: mapa de decisión de una oportunidad y bloqueo prioritario."""

import uuid
from datetime import date
from typing import Any

from sqlalchemy import Engine, text
from sqlalchemy.orm import Session

from engine.crm.decision import APPROVER_QUESTION, decision
from tests.support.crm import BEA, LUIS, insert, opportunity, order

TODAY = date(2026, 11, 24)


def run(engine: Engine, tenant: str, lead: int = 1, comercial: int | None = None) -> dict[str, Any]:
    with Session(engine) as session:
        session.execute(text("REFRESH MATERIALIZED VIEW mart.fact_oportunidades"))
        session.commit()
        return decision(session, uuid.UUID(tenant), TODAY, lead, comercial)


def rows(report: dict[str, Any], table_id: str) -> list[dict[str, Any]]:
    return next(t["filas"] for t in report["tablas"] if t["id"] == table_id)


def role(engine: Engine, tenant: str, papel: str, estado: str, persona: str | None = None) -> None:
    insert(engine, "crm_participants", tenant_id=tenant, oportunidad_id=1, papel=papel,
           persona=persona, estado=estado)  # fmt: skip


def test_propuesta_enviada_sin_aprobador(db: tuple[Engine, str]) -> None:
    """Caso del documento: propuesta enviada y falta aprobador -> pregunta natural."""
    engine, tenant = db
    opportunity(engine, tenant, 1, name="Reforma")
    order(engine, tenant, 10, "9000", date(2026, 11, 2), state="sent", opportunity_id=1)
    role(engine, tenant, "evalua", "confirmado", "Marta, operaciones")
    role(engine, tenant, "aprueba", "hipotesis", "Gerencia")
    report = run(engine, tenant)
    [blocker] = rows(report, "bloqueo")
    assert blocker["bloqueo"] == "Falta confirmar quién autoriza el gasto"
    assert blocker["pregunta"] == APPROVER_QUESTION
    papeles = {r["papel"]: r for r in rows(report, "papeles")}
    assert papeles["Quién autoriza el gasto"]["estado"] == "Hipótesis"
    assert papeles["Quién evalúa la solución"]["estado"] == "Confirmado"
    assert papeles["Quién va a usarlo"]["estado"] == "Sin registrar"
    assert rows(report, "propuestas")[0]["estado"] == "Enviado"


def test_orden_de_los_bloqueos_hasta_no_tener_ninguno(db: tuple[Engine, str]) -> None:
    engine, tenant = db
    opportunity(engine, tenant, 1)
    assert rows(run(engine, tenant), "bloqueo")[0]["bloqueo"].startswith("Falta confirmar quién ev")
    role(engine, tenant, "evalua", "confirmado")
    assert rows(run(engine, tenant), "bloqueo")[0]["bloqueo"] == "Falta el criterio de adjudicación"
    insert(engine, "crm_deal_maps", tenant_id=tenant, oportunidad_id=1,
           criterio="Plazo y soporte", criterio_estado="confirmado",
           necesidad="Unificar pedidos", necesidad_estado="confirmado",
           compromiso_cliente="Enviar planos", compromiso_cliente_fecha=date(2026, 11, 20))  # fmt: skip
    # El compromiso del cliente venció el día 20: ya no es vigente.
    assert rows(run(engine, tenant), "bloqueo")[0]["bloqueo"].startswith("Falta el próximo")
    with engine.begin() as conn:
        conn.execute(text("UPDATE crm_deal_maps SET compromiso_cliente_fecha = '2026-12-01'"))
    assert rows(run(engine, tenant), "bloqueo")[0]["bloqueo"] == "Sin bloqueo registrado"


def test_ambito_del_comercial(db: tuple[Engine, str]) -> None:
    engine, tenant = db
    opportunity(engine, tenant, 1, user_id=LUIS, user_id_name="Luis")
    assert run(engine, tenant, comercial=LUIS)["evaluable"] is True
    other = run(engine, tenant, comercial=BEA)
    assert other["evaluable"] is False and other["tablas"] == []
    assert run(engine, tenant, lead=999)["evaluable"] is False
