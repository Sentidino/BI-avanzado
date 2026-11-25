"""Informe 13: reparto de consultas y tiempo de primera atención en minutos laborables."""

import json
import uuid
from datetime import date, datetime
from typing import Any

from sqlalchemy import Engine, text
from sqlalchemy.orm import Session

from engine.crm.response import MADRID, human, percentile, response, work_minutes
from tests.support.crm import LUIS, insert, opportunity

TODAY = date(2026, 11, 24)
SELLER, BUYER = 70, 900
n = iter(range(1, 1000))


def at(day: int, hour: int, minute: int = 0) -> datetime:
    return datetime(2026, 11, day, hour, minute, tzinfo=MADRID)


NOW = at(24, 12)  # martes a mediodía


def message(engine: Engine, tenant: str, lead: int, when: datetime, kind: str, author: int,
            internal: bool = False) -> None:  # fmt: skip
    insert(engine, "raw.mail_message", tenant_id=tenant, odoo_id=next(n), model="crm.lead",
           res_id=lead, date=when, message_type=kind, author_id=author,
           is_internal=internal)  # fmt: skip


def run(engine: Engine, tenant: str, comercial: int | None = None) -> dict[str, Any]:
    with Session(engine) as session:
        for view in ("dim_cliente", "fact_mensajes"):
            session.execute(text(f"REFRESH MATERIALIZED VIEW mart.{view}"))
        session.commit()
        return response(
            session, uuid.UUID(tenant), TODAY, date(2026, 11, 1), date(2026, 11, 30), comercial, NOW
        )


def rows(report: dict[str, Any], table_id: str) -> dict[Any, dict[str, Any]]:
    table = next(t for t in report["tablas"] if t["id"] == table_id)
    key = "canal" if table_id == "origen" else "oportunidad_id"
    return {r[key]: r for r in table["filas"]}


def test_minutos_laborables() -> None:
    assert work_minutes(at(20, 17), at(23, 10), 9, 18) == 120  # viernes tarde -> lunes mañana
    assert work_minutes(at(23, 8), at(23, 9, 30), 9, 18) == 30  # antes de abrir no cuenta
    assert work_minutes(at(21, 10), at(22, 20), 9, 18) == 0  # fin de semana
    assert work_minutes(at(23, 12), at(23, 11), 9, 18) == 0
    assert human(660, 540) == "1 jornada 2 h"
    assert human(0, 540) == "0 min"
    assert percentile([10, 20, 30, 40, 50, 60, 70, 80, 90, 100], 0.9) == 90
    assert percentile([], 0.9) is None


def test_consultas_pendientes_atendidas_y_fuera_de_plazo(db: tuple[Engine, str]) -> None:
    engine, tenant = db
    insert(engine, "raw.res_users", tenant_id=tenant, odoo_id=7, partner_id=SELLER, share=False)
    with engine.begin() as conn:
        conn.execute(
            text(
                "INSERT INTO crm_response_config (tenant_id, objetivos) "
                "VALUES (:t, CAST(:o AS jsonb))"
            ),
            {"t": tenant, "o": json.dumps({"Web": 60})},
        )
    # 1: entró el lunes a las 10 y nadie la tiene (la autorrespuesta de Odoo no se copia).
    opportunity(engine, tenant, 1, type="lead", user_id=None, user_id_name=None,
                partner_name="Obrador Sur", source_id_name="Web", create_date=at(23, 10))  # fmt: skip
    # 2: asignada en una hora y atendida hora y media después: dentro del objetivo general.
    opportunity(engine, tenant, 2, type="lead", source_id_name="Feria", create_date=at(23, 10),
                date_open=at(23, 11))  # fmt: skip
    message(engine, tenant, 2, at(23, 12, 30), "email_outgoing", SELLER)
    # 3: entró el jueves a las 16 y se atendió el lunes a las 10: fuera de objetivo.
    opportunity(engine, tenant, 3, type="lead", source_id_name="Feria", create_date=at(19, 16))
    message(engine, tenant, 3, at(23, 10), "comment", SELLER)
    # 4: asignada hoy a las 9; solo hay una nota interna: sigue sin gestión humana.
    opportunity(engine, tenant, 4, type="lead", source_id_name="Feria", create_date=at(24, 9))
    message(engine, tenant, 4, at(24, 9, 30), "comment", SELLER, internal=True)
    # 5: otra oportunidad abierta de Obrador Sur, de Luis: da continuidad de cuenta a la 1.
    opportunity(engine, tenant, 5, user_id=LUIS, user_id_name="Luis", partner_name="Obrador Sur",
                create_date=datetime(2026, 9, 1, 10, tzinfo=MADRID))  # fmt: skip
    # 6: sin mensajes, pero se le hizo un presupuesto el lunes a las 12: consta gestión.
    opportunity(engine, tenant, 6, source_id_name="Recomendación", create_date=at(23, 10))
    insert(engine, "raw.sale_order", tenant_id=tenant, odoo_id=60, opportunity_id=6, state="draft",
           create_date=at(23, 12))  # fmt: skip
    report = run(engine, tenant)
    pending = rows(report, "pendientes")
    assert list(pending) == [1, 4]  # primero la que no tiene dueño
    recomendacion = rows(report, "origen")["Recomendación"]
    assert (recomendacion["atendidas"], recomendacion["mediana_min"]) == (1, 120)
    assert (pending[1]["estado"], pending[1]["espera_min"]) == ("Sin dueño", 660)
    assert (pending[1]["fuera_de_objetivo"], pending[1]["objetivo_min"]) == ("Sí", 60)
    assert pending[1]["sugerido"] == "Luis" and "Continuidad de cuenta" in pending[1]["evidencia"]
    assert (pending[4]["estado"], pending[4]["espera_min"]) == ("Asignada sin atender", 180)
    assert pending[4]["fuera_de_objetivo"] == "Aún en plazo"
    late = rows(report, "tarde")
    assert list(late) == [3] and late[3]["atencion_min"] == 720
    by_source = rows(report, "origen")
    feria = by_source["Feria"]
    assert (feria["solicitudes"], feria["atendidas"], feria["pendientes"]) == (3, 2, 1)
    # Atendidas en 150 y 720 minutos; la pendiente aún está en plazo y no es evaluable.
    assert (feria["evaluables"], feria["dentro_pct"], feria["p90_min"]) == (2, "0.5000", 720)
    # De asignar a atender: 90 minutos (la 2) y 720 (la 3); mediana, 405.
    assert (feria["mediana_asignacion_min"], feria["mediana_gestion_min"]) == (0, 405)
    web = by_source["Web"]
    assert (web["evaluables"], web["dentro_pct"], web["mediana_min"]) == (1, "0.0000", None)


def test_sin_configurar_y_ambito(db: tuple[Engine, str]) -> None:
    engine, tenant = db
    opportunity(engine, tenant, 1, type="lead", user_id=None, user_id_name=None,
                create_date=at(23, 10))  # fmt: skip
    opportunity(engine, tenant, 2, type="lead", user_id=LUIS, user_id_name="Luis",
                create_date=at(23, 10))  # fmt: skip
    report = run(engine, tenant)
    assert "Horario y objetivo por defecto" in report["limitaciones"][0]
    assert rows(report, "pendientes")[1]["sugerido"] == "Revisión de equipo"
    # Un comercial solo ve lo que tiene asignado.
    assert list(rows(run(engine, tenant, LUIS), "pendientes")) == [2]
