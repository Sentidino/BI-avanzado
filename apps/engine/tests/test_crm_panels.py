"""Previsión de cierre, ganadas y perdidas, origen y velocidad (paneles de la primera versión)."""

import json
import uuid
from datetime import UTC, date, datetime
from decimal import Decimal
from typing import Any

from fastapi.testclient import TestClient
from sqlalchemy import Engine, text
from sqlalchemy.orm import Session

from engine.crm.cierre import cierre, optimism
from engine.crm.ganadas import ganadas
from engine.crm.leads import box_stats, es_number, quantile
from engine.crm.origen import duplicate_groups, origen, slot_of
from engine.crm.velocidad import velocidad, velocity
from tests.support.crm import BEA, insert, opportunity, order, target

TODAY = date(2026, 11, 24)
VIEWS = ("fact_ventas", "fact_oportunidades", "fact_actividades", "fact_mensajes")
SELLER = 70


def at(day: date, hour: int = 10) -> datetime:
    return datetime(day.year, day.month, day.day, hour, tzinfo=UTC)


def refresh(engine: Engine) -> None:
    with Session(engine) as session:
        for view in VIEWS:
            session.execute(text(f"REFRESH MATERIALIZED VIEW mart.{view}"))
        session.commit()


def rows(report: dict[str, Any], table_id: str) -> list[dict[str, Any]]:
    return next(t["filas"] for t in report["tablas"] if t["id"] == table_id)


def stages(engine: Engine, tenant: str) -> None:
    for odoo_id, name, sequence, won in (
        (1, "Nuevo", 10, False),
        (2, "Propuesta", 20, False),
        (3, "Ganada", 70, True),
    ):
        insert(engine, "raw.crm_stage", tenant_id=tenant, odoo_id=odoo_id, name=name,
               sequence=sequence, is_won=won)  # fmt: skip


def run(engine: Engine, tenant: str, report: Any, *args: Any) -> dict[str, Any]:
    refresh(engine)
    with Session(engine) as session:
        return dict(report(session, uuid.UUID(tenant), TODAY, *args))


# ---------------------------------------------------------------------------------------------
# Ganadas y perdidas


def closed_scenario(engine: Engine, tenant: str) -> None:
    insert(engine, "raw.res_users", tenant_id=tenant, odoo_id=7, partner_id=SELLER, share=False)
    # Ganada del periodo, con pedido, dos actividades y una respuesta a las 5 horas.
    opportunity(engine, tenant, 1, won_status="won", probability=Decimal(100), stage_id=3,
                expected_revenue=Decimal(10000), source_id_name="Feria",
                create_date=at(date(2026, 9, 20)), date_closed=at(date(2026, 10, 20)))  # fmt: skip
    order(engine, tenant, 100, "10000", date(2026, 10, 20), opportunity_id=1)
    for n in (1, 2):
        insert(engine, "raw.mail_activity", tenant_id=tenant, odoo_id=n, res_model="crm.lead",
               res_id=1, activity_type_id_name="Llamada", date_deadline=date(2026, 10, 1),
               date_done=date(2026, 10, 1), active=False, user_id=7)  # fmt: skip
    insert(engine, "raw.mail_message", tenant_id=tenant, odoo_id=1, model="crm.lead", res_id=1,
           date=at(date(2026, 9, 20), 15), message_type="email", author_id=SELLER,
           is_internal=False)  # fmt: skip
    # Perdidas del periodo: una con motivo y otra sin él.
    opportunity(engine, tenant, 2, won_status="lost", active=False, stage_id=2, stage_id_name="Propuesta",
                expected_revenue=Decimal(4000), lost_reason_id_name="Precio", source_id_name="Feria",
                create_date=at(date(2026, 10, 1)), date_closed=at(date(2026, 11, 2)))  # fmt: skip
    opportunity(engine, tenant, 3, won_status="lost", active=False, stage_id=1, stage_id_name="Nuevo",
                expected_revenue=Decimal(1000), create_date=at(date(2026, 10, 5)),
                date_closed=at(date(2026, 11, 10)))  # fmt: skip
    # Ganada del periodo anterior y una abierta sin fecha de cierre.
    opportunity(engine, tenant, 4, won_status="won", probability=Decimal(100), stage_id=3,
                expected_revenue=Decimal(3000), create_date=at(date(2026, 7, 1)),
                date_closed=at(date(2026, 8, 20)))  # fmt: skip
    opportunity(engine, tenant, 5, expected_revenue=Decimal(500), create_date=at(date(2026, 10, 9)))


def test_ganadas_tasa_de_cierre_y_comparacion(db: tuple[Engine, str]) -> None:
    engine, tenant = db
    stages(engine, tenant)
    closed_scenario(engine, tenant)
    report = run(engine, tenant, ganadas, date(2026, 10, 1), date(2026, 11, 24), None)
    assert report["evaluable"] is True
    now, before = rows(report, "resumen")
    assert (now["cerradas"], now["ganadas"], now["perdidas"], now["tasa"]) == (3, 1, 2, "0.3333")
    assert (now["tasa_valor"], now["importe_ganado"], now["importe_perdido"]) == (
        "0.6667",
        "10000.00",
        "5000.00",
    )
    assert (before["cerradas"], before["tasa"], before["importe_ganado"]) == (
        1,
        "1.0000",
        "3000.00",
    )
    reasons = {r["motivo"]: (r["oportunidades"], r["peso"]) for r in rows(report, "motivos")}
    assert reasons == {"Precio": (1, "0.5000"), "Sin motivo": (1, "0.5000")}
    assert {r["etapa"]: r["oportunidades"] for r in rows(report, "perdidas_etapa")} == {
        "Propuesta": 1,
        "Nuevo": 1,
    }
    assert next(r["tramo"] for r in rows(report, "por_tramo")) == "Menos de 2.000 €"


def test_ganadas_perfil_y_calidad_del_dato(db: tuple[Engine, str]) -> None:
    engine, tenant = db
    stages(engine, tenant)
    closed_scenario(engine, tenant)
    report = run(engine, tenant, ganadas, date(2026, 10, 1), date(2026, 11, 24), None)
    won, lost = rows(report, "perfil")
    assert (won["ciclo_mediano_dias"], won["actividades_medianas"]) == (30.0, "2")
    assert won["primera_respuesta_horas"] == "5 h"
    assert lost["primera_respuesta_horas"] is None  # sin mensajes: «Sin señal», no un cero
    quality = {r["control"]: (r["casos"], r["sobre"]) for r in rows(report, "calidad")}
    assert quality["Perdidas sin motivo"] == (1, 2)
    assert quality["Ganadas sin pedido de venta confirmado"] == (0, 1)
    assert quality["Abiertas sin fecha de cierre prevista"] == (1, 1)
    lost_rows = rows(report, "perdidas")
    assert [r["oportunidad_id"] for r in lost_rows] == [2, 3]  # por importe


def test_ganadas_de_un_comercial_solo_ve_las_suyas(db: tuple[Engine, str]) -> None:
    engine, tenant = db
    stages(engine, tenant)
    closed_scenario(engine, tenant)
    opportunity(engine, tenant, 9, user_id=8, user_id_name="Luis", won_status="lost", active=False,
                expected_revenue=Decimal(900), date_closed=at(date(2026, 11, 3)),
                create_date=at(date(2026, 10, 3)))  # fmt: skip
    report = run(engine, tenant, ganadas, date(2026, 10, 1), date(2026, 11, 24), 8)
    assert [r["cerradas"] for r in rows(report, "resumen")] == [1, 0]
    assert [r["comercial"] for r in rows(report, "por_comercial")] == ["Luis"]


def test_ganadas_sin_cerradas_no_es_evaluable(db: tuple[Engine, str]) -> None:
    engine, tenant = db
    report = run(engine, tenant, ganadas, date(2026, 10, 1), date(2026, 11, 24), None)
    assert report["evaluable"] is False
    assert rows(report, "resumen")[0]["tasa"] is None


# ---------------------------------------------------------------------------------------------
# Origen


def origin_scenario(engine: Engine, tenant: str) -> None:
    lead = {"type": "lead", "expected_revenue": Decimal(0)}
    opportunity(engine, tenant, 1, source_id=1, source_id_name="Feria", medium_id_name="Evento",
                email_from="ana@cliente.es", phone="600 111 222", partner_id=50, **lead,
                create_date=at(date(2026, 11, 2), 8))  # fmt: skip
    opportunity(engine, tenant, 2, source_id=1, source_id_name="Feria", medium_id_name="Evento",
                email_from="ANA@cliente.es", partner_id=50, **lead,
                create_date=at(date(2026, 11, 3), 14))  # fmt: skip
    opportunity(engine, tenant, 3, source_id=2, source_id_name="Web", medium_id_name="Correo",
                won_status="won", probability=Decimal(100), expected_revenue=Decimal(8000),
                email_from="otra@cliente.es", partner_id=51, create_date=at(date(2026, 6, 1)),
                date_closed=at(date(2026, 7, 1)))  # fmt: skip
    opportunity(engine, tenant, 4, source_id=2, source_id_name="Web", medium_id_name="Correo",
                won_status="lost", active=False, expected_revenue=Decimal(2000),
                phone="911222333", partner_id=52, create_date=at(date(2026, 6, 10)),
                date_closed=at(date(2026, 8, 1)))  # fmt: skip
    opportunity(
        engine,
        tenant,
        5,
        user_id=None,
        user_id_name=None,
        **lead,
        create_date=at(date(2026, 11, 4)),
    )  # sin origen, contacto, cliente ni comercial


def test_origen_rendimiento_y_datos_incompletos(db: tuple[Engine, str]) -> None:
    engine, tenant = db
    origin_scenario(engine, tenant)
    report = run(engine, tenant, origen, date(2026, 11, 1), date(2026, 11, 24), None)
    by = {r["origen"]: r for r in rows(report, "por_origen")}
    assert (by["Feria"]["creadas"], by["Feria"]["cohorte"], by["Feria"]["a_oportunidad"]) == (
        2,
        2,
        "0.0000",
    )
    assert by["Feria"]["tasa"] is None  # nada cerrado: no evaluable, no un 0 %
    web = by["Web"]
    assert (web["cohorte"], web["tasa"], web["ganadas"], web["importe_ganado"]) == (
        2,
        "0.5000",
        1,
        "8000.00",
    )
    assert (web["importe_por_consulta"], web["ciclo_dias"]) == ("4000.00", 30.0)
    assert by["Sin origen registrado"]["creadas"] == 1
    incomplete = {r["control"]: r["casos"] for r in rows(report, "incompletos")}
    assert incomplete["Sin origen registrado"] == 1
    assert incomplete["Sin correo ni teléfono"] == 1
    assert incomplete["Sin comercial asignado"] == 1


def test_origen_duplicados_sin_enseñar_correo_ni_telefono(db: tuple[Engine, str]) -> None:
    engine, tenant = db
    origin_scenario(engine, tenant)
    report = run(engine, tenant, origen, date(2026, 11, 1), date(2026, 11, 24), None)
    (group,) = rows(report, "duplicados")
    assert (group["consultas"], group["motivo"]) == (2, "Mismo correo")
    dump = json.dumps(report, ensure_ascii=False).lower()
    for private in ("ana@cliente.es", "otra@cliente.es", "600 111 222", "911222333"):
        assert private not in dump


def test_origen_cuando_entran_en_hora_de_madrid(db: tuple[Engine, str]) -> None:
    engine, tenant = db
    origin_scenario(engine, tenant)
    report = run(engine, tenant, origen, date(2026, 11, 1), date(2026, 11, 24), None)
    days = {r["dia"]: r for r in rows(report, "cuando_entran")}
    # Es la cohorte de 12 meses. Lunes 2 de noviembre, 08:00 UTC = 09:00 en Madrid, y lunes 1 de
    # junio, 10:00 UTC = 12:00 en Madrid (horario de verano): las dos en la franja de 8 a 13 h.
    assert (days["Lunes"]["manana"], days["Lunes"]["madrugada"]) == (2, 0)
    # Martes 3 de noviembre, 14:00 UTC = 15:00 en Madrid: franja de 13 a 16 h.
    assert (days["Martes"]["mediodia"], days["Martes"]["tarde"]) == (1, 0)
    assert slot_of(at(date(2026, 11, 2), 8)) == (0, 9)


def test_duplicados_por_telefono_con_prefijo_distinto() -> None:
    base = {"nombre": "x", "estado": "abierta", "creada": date(2026, 1, 1), "comercial": None}
    leads = [
        {**base, "id": 1, "email": None, "phone": "+34 600 111 222"},
        {**base, "id": 2, "email": None, "phone": "600111222"},
        {**base, "id": 3, "email": None, "phone": "12345"},  # demasiado corto: no cuenta
        {**base, "id": 4, "email": None, "phone": "12345"},
    ]
    (group,) = duplicate_groups(leads)
    assert [m["id"] for m in group["leads"]] == [1, 2]
    assert group["motivo"] == "Mismo teléfono"


# ---------------------------------------------------------------------------------------------
# Velocidad


def speed_scenario(engine: Engine, tenant: str) -> None:
    for odoo_id, expected, created, closed in (
        (1, 10000, date(2026, 1, 1), date(2026, 1, 31)),
        (2, 20000, date(2026, 2, 1), date(2026, 3, 3)),
    ):
        opportunity(engine, tenant, odoo_id, won_status="won", probability=Decimal(100),
                    expected_revenue=Decimal(expected), create_date=at(created),
                    date_closed=at(closed))  # fmt: skip
    opportunity(engine, tenant, 3, won_status="lost", active=False, expected_revenue=Decimal(5000),
                create_date=at(date(2026, 2, 1)), date_closed=at(date(2026, 4, 1)))  # fmt: skip
    for odoo_id in (4, 5):
        opportunity(engine, tenant, odoo_id, expected_revenue=Decimal(1000),
                    create_date=at(date(2026, 5, 1)), date_last_stage_update=at(date(2026, 11, 14)))  # fmt: skip


def test_velocidad_de_ventas_con_sus_palancas(db: tuple[Engine, str]) -> None:
    engine, tenant = db
    speed_scenario(engine, tenant)
    report = run(engine, tenant, velocidad, None)
    now, before = rows(report, "ritmo")
    # 2 abiertas por 2/3 de cierre por 15.000 € de ticket, entre 30 días de ciclo.
    assert now["importe_velocidad_dia"] == "666.67"
    assert (now["abiertas"], now["cerradas"], now["tasa"], now["importe_ticket_medio"]) == (
        2,
        3,
        "0.6667",
        "15000.00",
    )
    assert now["ciclo_dias"] == 30.0
    # Sin nada cerrado en los 12 meses anteriores: no evaluable, no un cero.
    assert before["importe_velocidad_dia"] is None and before["tasa"] is None
    (person,) = rows(report, "por_comercial")
    assert person["importe_velocidad_dia"] == "666.67"
    (stage,) = rows(report, "etapas")
    assert (stage["abiertas"], stage["mediana_dias"]) == (2, 10.0)
    assert report["evaluable"] is True


def test_velocidad_sin_cerradas_no_es_evaluable(db: tuple[Engine, str]) -> None:
    engine, tenant = db
    report = run(engine, tenant, velocidad, None)
    assert report["evaluable"] is False
    assert rows(report, "ritmo")[0]["importe_velocidad_dia"] is None


def test_velocity_pide_los_cuatro_terminos() -> None:
    assert velocity(2, Decimal("0.5"), Decimal(1000), Decimal(10)) == Decimal("100.00")
    assert velocity(0, Decimal("0.5"), Decimal(1000), Decimal(10)) is None
    assert velocity(2, None, Decimal(1000), Decimal(10)) is None
    assert velocity(2, Decimal("0.5"), Decimal(1000), Decimal(0)) is None


# ---------------------------------------------------------------------------------------------
# Previsión de cierre


def forecast_scenario(engine: Engine, tenant: str) -> None:
    stages(engine, tenant)
    # Histórico de 24 meses: 3 ganadas, una perdida en Propuesta y otra en Nuevo.
    for odoo_id in (1, 2, 3):
        opportunity(engine, tenant, odoo_id, won_status="won", probability=Decimal(100), stage_id=3,
                    expected_revenue=Decimal(5000), create_date=at(date(2026, 3, 1)),
                    date_closed=at(date(2026, 5, 1)))  # fmt: skip
    opportunity(engine, tenant, 4, won_status="lost", active=False, stage_id=2,
                expected_revenue=Decimal(5000), create_date=at(date(2026, 3, 1)),
                date_closed=at(date(2026, 5, 2)))  # fmt: skip
    opportunity(engine, tenant, 5, won_status="lost", active=False, stage_id=1,
                expected_revenue=Decimal(5000), create_date=at(date(2026, 3, 1)),
                date_closed=at(date(2026, 5, 3)))  # fmt: skip
    # La abierta: 10.000 € en Propuesta, 50 % del comercial y 40 % de Odoo, cierre en el periodo.
    opportunity(engine, tenant, 10, stage_id=2, stage_id_name="Propuesta", probability=Decimal(50),
                automated_probability=Decimal(40), expected_revenue=Decimal(10000),
                date_deadline=date(2026, 11, 30), create_date=at(date(2026, 10, 1)))  # fmt: skip
    # Una abierta con cierre fuera del periodo no cuenta en él.
    opportunity(engine, tenant, 11, stage_id=2, expected_revenue=Decimal(7000),
                date_deadline=date(2027, 3, 1), create_date=at(date(2026, 10, 1)))  # fmt: skip
    order(engine, tenant, 200, "2000", date(2026, 11, 10))  # contratado sin oportunidad
    target(engine, tenant, BEA, date(2026, 11, 1), "20000")


def test_prevision_de_cierre_cuatro_miradas(db: tuple[Engine, str]) -> None:
    engine, tenant = db
    forecast_scenario(engine, tenant)
    report = run(engine, tenant, cierre, date(2026, 11, 1), date(2026, 11, 30), None)
    by = {r["metodo"]: r for r in rows(report, "previsiones")}
    # Contratado 2.000 € + pendiente 10.000 € por cada probabilidad. La histórica de Propuesta
    # es 3 de 4 cerradas que llegaron a esa etapa.
    assert by["Histórica"]["prevision"] == "9500.00"
    assert by["Odoo"]["prevision"] == "6000.00"
    assert by["Comerciales"]["prevision"] == "7000.00"
    assert by["Declarada (techo)"]["prevision"] == "12000.00"
    # Pendiente ponderado = previsión menos contratado (2.000 €), para apilar sin restar en pantalla.
    assert [by[m]["pendiente"] for m in ("Histórica", "Odoo", "Comerciales", "Declarada (techo)")] == [
        "7500.00", "4000.00", "5000.00", "10000.00",
    ]  # fmt: skip
    assert (by["Histórica"]["objetivo"], by["Histórica"]["cobertura"]) == ("20000.00", "0.4750")
    (listed,) = rows(report, "oportunidades")
    assert (listed["oportunidad_id"], listed["probabilidad_historica"]) == (10, "0.7500")
    assert listed["probabilidad_odoo"] == "0.4000"
    stage_rates = {r["etapa"]: (r["tasa"], r["cerradas"]) for r in rows(report, "tasas_etapa")}
    assert stage_rates["Nuevo"] == ("0.6000", 5)
    assert stage_rates["Propuesta"] == ("0.7500", 4)


def test_prevision_de_cierre_sin_etapas_sincronizadas_usa_las_de_las_oportunidades(
    db: tuple[Engine, str],
) -> None:
    engine, tenant = db
    for odoo_id, stage_id, name, state in (
        (1, 1, "Nuevo", "lost"),
        (2, 2, "Propuesta", "won"),
        (3, 2, "Propuesta", "lost"),
    ):
        opportunity(engine, tenant, odoo_id, won_status=state, active=state == "won",
                    stage_id=stage_id, stage_id_name=name, expected_revenue=Decimal(1000),
                    create_date=at(date(2026, 3, 1)), date_closed=at(date(2026, 5, 1)))  # fmt: skip
    report = run(engine, tenant, cierre, date(2026, 11, 1), date(2026, 11, 30), None)
    assert [r["etapa"] for r in rows(report, "tasas_etapa")] == ["Nuevo", "Propuesta"]
    assert any("No hay etapas sincronizadas" in item for item in report["limitaciones"])


def test_prevision_de_cierre_optimismo_y_sin_objetivo(db: tuple[Engine, str]) -> None:
    engine, tenant = db
    forecast_scenario(engine, tenant)
    report = run(engine, tenant, cierre, date(2026, 11, 1), date(2026, 11, 30), None)
    (person,) = rows(report, "por_comercial")
    # Probabilidad propia frente a la histórica sobre toda su cartera abierta; sin 5 ganadas no
    # se corrige por importes.
    assert person["optimismo"].startswith("Prudente")
    # Un periodo que no son meses enteros no se compara con el objetivo.
    partial = run(engine, tenant, cierre, date(2026, 11, 1), date(2026, 11, 20), None)
    assert all(
        r["objetivo"] is None and r["cobertura"] is None for r in rows(partial, "previsiones")
    )


def test_prevision_de_cierre_descuenta_lo_ya_contratado_de_la_oportunidad(
    db: tuple[Engine, str],
) -> None:
    engine, tenant = db
    forecast_scenario(engine, tenant)
    order(engine, tenant, 201, "4000", date(2026, 11, 12), opportunity_id=10)
    report = run(engine, tenant, cierre, date(2026, 11, 1), date(2026, 11, 30), None)
    by = {r["metodo"]: r for r in rows(report, "previsiones")}
    # Contratado 6.000 € y pendiente de la oportunidad 6.000 €: el techo no cuenta dos veces.
    assert by["Declarada (techo)"]["prevision"] == "12000.00"
    assert by["Declarada (techo)"]["contratado"] == "6000.00"


# ---------------------------------------------------------------------------------------------
# Piezas


def test_cuantiles_y_formato() -> None:
    assert quantile([], 0.5) is None
    assert quantile([1, 2, 3, 4], 0.5) == 2.5
    assert quantile([10], 0.75) == 10
    assert es_number(12.0, " h") == "12 h"
    assert es_number(12.5, " h") == "12,5 h"
    assert es_number(None) is None


def test_optimismo_por_umbrales() -> None:
    assert optimism(Decimal(100), Decimal(0), None) == (None, "Sin base")
    assert optimism(Decimal(130), Decimal(100), None)[1] == "Optimista"
    assert optimism(Decimal(100), Decimal(100), None)[1] == "Ajustado"
    assert optimism(Decimal(70), Decimal(100), None)[1] == "Prudente"
    # Con importes abiertos el doble de grandes que los ganados, un comercial ajustado es optimista.
    assert optimism(Decimal(100), Decimal(100), Decimal(2))[1] == "Optimista"


def test_las_rutas_del_motor_sirven_los_cuatro_informes(
    db: tuple[Engine, str], client: TestClient, auth_headers: dict[str, str]
) -> None:
    engine, tenant = db
    headers = {**auth_headers, "X-Tenant-Id": tenant}
    refresh(engine)
    period = {"desde": "2026-10-01", "hasta": "2026-11-24"}
    for name in ("cierre", "ganadas", "origen"):
        response = client.post(f"/crm/reports/periodo/{name}", json=period, headers=headers)
        assert response.status_code == 200, (name, response.text)
        assert response.json()["informe"] == name
    response = client.post("/crm/reports/velocidad", json={}, headers=headers)
    assert response.status_code == 200, response.text
    assert response.json()["informe"] == "velocidad"
    assert (
        client.post("/crm/reports/periodo/inventado", json=period, headers=headers).status_code
        == 404
    )
    assert client.post("/crm/reports/velocidad", json={}).status_code == 401


# ---------------------------------------------------------------------------------------------
# Distribuciones para los diagramas de caja


def test_box_stats_cuartiles_y_sin_datos() -> None:
    assert box_stats([5, 1, 3, 2, 4]) == {
        "n": 5, "minimo": 1.0, "q1": 2.0, "mediana": 3.0, "q3": 4.0, "maximo": 5.0,
    }  # fmt: skip
    # Sin valores solo se sabe que n es 0: nada de ceros inventados.
    assert box_stats([]) == {
        "n": 0, "minimo": None, "q1": None, "mediana": None, "q3": None, "maximo": None,
    }  # fmt: skip
    assert box_stats([30, 30]) == {
        "n": 2, "minimo": 30.0, "q1": 30.0, "mediana": 30.0, "q3": 30.0, "maximo": 30.0,
    }  # fmt: skip
    assert box_stats([0.25, 0.75], digits=4)["q1"] == 0.375


def test_ganadas_ciclo_en_cuartiles(db: tuple[Engine, str]) -> None:
    engine, tenant = db
    stages(engine, tenant)
    closed_scenario(engine, tenant)
    report = run(engine, tenant, ganadas, date(2026, 10, 1), date(2026, 11, 24), None)
    won, lost = rows(report, "ciclo")
    # Ganada: del 20/9 al 20/10, 30 días. Perdidas: 1/10 a 2/11 (32) y 5/10 a 10/11 (36).
    assert (won["grupo"], won["oportunidades"]) == ("Ganadas", 1)
    assert (won["minimo"], won["mediana"], won["maximo"]) == (30.0, 30.0, 30.0)
    assert (lost["grupo"], lost["oportunidades"]) == ("Perdidas", 2)
    assert (lost["minimo"], lost["q1"], lost["mediana"], lost["q3"], lost["maximo"]) == (
        32.0, 33.0, 34.0, 35.0, 36.0,
    )  # fmt: skip


def test_ganadas_sin_perdidas_el_ciclo_no_es_cero(db: tuple[Engine, str]) -> None:
    engine, tenant = db
    stages(engine, tenant)
    opportunity(engine, tenant, 1, won_status="won", probability=Decimal(100), stage_id=3,
                expected_revenue=Decimal(10000), create_date=at(date(2026, 9, 20)),
                date_closed=at(date(2026, 10, 20)))  # fmt: skip
    report = run(engine, tenant, ganadas, date(2026, 10, 1), date(2026, 11, 24), None)
    _won, lost = rows(report, "ciclo")
    assert lost["oportunidades"] == 0
    assert (lost["minimo"], lost["mediana"], lost["maximo"]) == (None, None, None)


def test_velocidad_ciclo_de_las_ganadas_por_ventana(db: tuple[Engine, str]) -> None:
    engine, tenant = db
    speed_scenario(engine, tenant)
    report = run(engine, tenant, velocidad, None)
    now, before = rows(report, "ciclo")
    # Dos ganadas de 30 días cada una (1/1 a 31/1 y 1/2 a 3/3).
    assert (now["ventana"], now["ganadas"]) == ("Últimos 12 meses", 2)
    assert (now["minimo"], now["q1"], now["mediana"], now["q3"], now["maximo"]) == (
        30.0, 30.0, 30.0, 30.0, 30.0,
    )  # fmt: skip
    # Nada cerrado en los 12 meses anteriores: sin ciclo, no un cero.
    assert (before["ventana"], before["ganadas"]) == ("12 meses anteriores", 0)
    assert (before["minimo"], before["mediana"], before["maximo"]) == (None, None, None)


def test_prevision_de_cierre_probabilidad_por_metodo(db: tuple[Engine, str]) -> None:
    engine, tenant = db
    forecast_scenario(engine, tenant)
    report = run(engine, tenant, cierre, date(2026, 11, 1), date(2026, 11, 30), None)
    by = {r["metodo"]: r for r in rows(report, "probabilidades")}
    # Una sola oportunidad con cierre en el periodo: 50 % del comercial, 40 % de Odoo y 75 %
    # histórico (3 de 4 cerradas que llegaron a Propuesta). La de 2027 no cuenta.
    for method, expected in (
        ("Comerciales", "0.5000"),
        ("Odoo", "0.4000"),
        ("Histórica", "0.7500"),
    ):
        row = by[method]
        assert row["oportunidades"] == 1
        assert (row["minimo"], row["q1"], row["mediana"], row["q3"], row["maximo"]) == (
            expected,
        ) * 5


def test_prevision_de_cierre_sin_oportunidades_no_inventa_probabilidades(
    db: tuple[Engine, str],
) -> None:
    engine, tenant = db
    forecast_scenario(engine, tenant)
    report = run(engine, tenant, cierre, date(2026, 2, 1), date(2026, 2, 28), None)
    for row in rows(report, "probabilidades"):
        assert row["oportunidades"] == 0
        assert (row["minimo"], row["mediana"], row["maximo"]) == (None, None, None)
