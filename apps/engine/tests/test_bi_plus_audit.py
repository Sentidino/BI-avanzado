"""Auditoría contable de Sentidiño BI+ (fase 03a): ejecución, hallazgos y su ciclo de vida."""

import uuid
from datetime import date, timedelta
from decimal import Decimal
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import Engine, text
from sqlalchemy.exc import DBAPIError
from sqlalchemy.orm import Session

from engine.bi_plus import audit
from engine.bi_plus.rules import RULES
from tests.support.crm import insert
from tests.support.ledger import load_ledger

TODAY = date(2026, 11, 25)


def sync(engine: Engine, tenant: str) -> None:
    with engine.begin() as conn:
        conn.execute(
            text(
                "INSERT INTO sync_runs (tenant_id, trigger, status, stage, finished_at) "
                "VALUES (:t, 'manual', 'correcta', 'fin', now())"
            ),
            {"t": tenant},
        )


def unbalanced(engine: Engine, tenant: str, move: int = 9000) -> None:
    """Un asiento publicado con 100,01 al debe y 100,00 al haber."""
    for line, (debit, credit) in enumerate((("100.01", "0"), ("0", "100.00")), start=1):
        insert(
            engine,
            "raw.account_move_line",
            tenant_id=tenant,
            odoo_id=move * 10 + line,
            move_id=move,
            move_name=f"MISC/{move}",
            date=date(2026, 3, 1),
            company_id=1,
            parent_state="posted",
            account_id=430000,
            journal_id=1,
            debit=Decimal(debit),
            credit=Decimal(credit),
            balance=Decimal(debit) - Decimal(credit),
            display_type="product",
        )


def run(engine: Engine, tenant: str, today: date = TODAY) -> dict[str, Any]:
    with Session(engine) as db:
        result = audit.run_audit(db, uuid.UUID(tenant), today)
        db.commit()
        return result


def rule(result: dict[str, Any], rule_id: str) -> dict[str, Any]:
    return next(r for r in result["resultados"] if r["regla"] == rule_id)


def finding_id(engine: Engine, tenant: str, rule_id: str = "G01") -> int:
    with engine.begin() as conn:
        return int(
            conn.execute(
                text("SELECT id FROM audit_findings WHERE tenant_id = :t AND regla = :r"),
                {"t": tenant, "r": rule_id},
            ).scalar_one()
        )


def move_to(engine: Engine, tenant: str, fid: int, state: str, reason: str | None = None) -> None:
    with Session(engine) as db:
        current = audit.get_finding(db, uuid.UUID(tenant), fid)
        audit.change_state(db, uuid.UUID(tenant), fid, state, reason, current["revision"], None)
        db.commit()


def test_sin_sincronizacion_no_hay_nada_que_revisar(db: tuple[Engine, str]) -> None:
    engine, tenant = db
    with Session(engine) as session, pytest.raises(audit.NoSnapshot):
        audit.run_audit(session, uuid.UUID(tenant), TODAY)


def test_un_libro_cuadrado_da_g01_conforme(db: tuple[Engine, str]) -> None:
    engine, tenant = db
    load_ledger(engine, tenant)
    sync(engine, tenant)
    result = run(engine, tenant)
    g01 = rule(result, "G01")
    assert g01["estado"] == "conforme"
    assert g01["poblacion"] == g01["evaluados"] > 0
    assert g01["excepciones"] == 0
    # El resto del catálogo no se ha ejecutado: nunca cuenta como conforme.
    assert result["cobertura"]["total"] == 116
    states = {r["regla"]: r["estado"] for r in result["resultados"]}
    # Todas las reglas del registro se ejecutan y dejan resultado.
    assert set(states) == set(RULES)
    executed = [s for s in states.values() if s in {"conforme", "incidencia", "revision"}]
    assert result["cobertura"]["ejecutados"] == len(executed)
    assert result["cobertura"]["sin_resultado"] == 116 - len(executed)
    # Una regla sin población o sin cuadre previo explica por qué no concluye.
    assert all(
        r["motivo"] for r in result["resultados"] if r["estado"] in {"no_probado", "no_aplica"}
    )


def test_un_descuadre_de_un_centimo_es_un_hallazgo_con_evidencia(db: tuple[Engine, str]) -> None:
    engine, tenant = db
    load_ledger(engine, tenant)
    unbalanced(engine, tenant)
    sync(engine, tenant)
    result = run(engine, tenant)
    assert rule(result, "G01")["estado"] == "incidencia"
    with Session(engine) as session:
        fid = finding_id(engine, tenant)
        detail = audit.get_finding(session, uuid.UUID(tenant), fid)
    assert detail["estado"] == "abierto"
    assert detail["severidad"] == "critica"
    assert detail["importe_observado"] == "0.01"
    assert [(e["modelo"], e["registro_id"], e["importe"]) for e in detail["evidencia"]] == [
        ("account.move", 9000, "0.01")
    ]
    assert [c["tipo"] for c in detail["cronologia"]] == ["detectado"]


def test_repetir_la_ejecucion_no_duplica_nada(db: tuple[Engine, str]) -> None:
    engine, tenant = db
    load_ledger(engine, tenant)
    unbalanced(engine, tenant)
    sync(engine, tenant)
    first = run(engine, tenant)
    second = run(engine, tenant)
    assert second["id"] == first["id"]
    assert second["reutilizada"] is True and first["reutilizada"] is False
    with engine.begin() as conn:
        assert conn.execute(text("SELECT count(*) FROM audit_findings")).scalar_one() >= 1
        assert conn.execute(text("SELECT count(*) FROM audit_runs")).scalar_one() == 1
        events = conn.execute(
            text("SELECT count(*) FROM audit_finding_events WHERE tipo = 'detectado'")
        ).scalar_one()
        assert events == conn.execute(text("SELECT count(*) FROM audit_findings")).scalar_one()


def test_una_ejecucion_nueva_actualiza_el_mismo_hallazgo(db: tuple[Engine, str]) -> None:
    engine, tenant = db
    load_ledger(engine, tenant)
    unbalanced(engine, tenant)
    sync(engine, tenant)
    run(engine, tenant)
    before = finding_id(engine, tenant)
    unbalanced(engine, tenant, move=9001)
    run(engine, tenant, TODAY + timedelta(days=1))
    assert finding_id(engine, tenant) == before  # misma huella: mismo hallazgo
    with Session(engine) as session:
        detail = audit.get_finding(session, uuid.UUID(tenant), before)
    assert len(detail["evidencia"]) == 2
    assert detail["importe_observado"] == "0.02"


def test_la_cronologia_no_se_puede_modificar(db: tuple[Engine, str]) -> None:
    engine, tenant = db
    load_ledger(engine, tenant)
    unbalanced(engine, tenant)
    sync(engine, tenant)
    run(engine, tenant)
    # Solo se añaden eventos; el borrado queda para la eliminación de los datos del cliente.
    with pytest.raises(DBAPIError), engine.begin() as conn:
        conn.execute(text("UPDATE audit_finding_events SET motivo = 'x'"))


def test_ciclo_de_vida_y_reapertura(db: tuple[Engine, str]) -> None:
    engine, tenant = db
    load_ledger(engine, tenant)
    unbalanced(engine, tenant)
    sync(engine, tenant)
    run(engine, tenant)
    fid = finding_id(engine, tenant)
    for state in ("en_revision", "confirmado", "accion_pendiente", "pendiente_verificacion"):
        move_to(engine, tenant, fid, state)
    # Sigue apareciendo: cerrarlo exige una decisión documentada.
    with pytest.raises(audit.AuditError, match="al menos 10"):
        move_to(engine, tenant, fid, "cerrado", "corto")
    move_to(engine, tenant, fid, "cerrado", "Corregido en Odoo por soporte contable.")
    # Vuelve a aparecer en una ejecución posterior: se reabre y queda constancia.
    run(engine, tenant, TODAY + timedelta(days=1))
    with Session(engine) as session:
        detail = audit.get_finding(session, uuid.UUID(tenant), fid)
    assert detail["estado"] == "abierto"
    assert [c["tipo"] for c in detail["cronologia"]][-1] == "reaparece"


def test_cerrar_sin_motivo_si_la_ultima_ejecucion_ya_no_lo_encuentra(
    db: tuple[Engine, str],
) -> None:
    engine, tenant = db
    load_ledger(engine, tenant)
    unbalanced(engine, tenant)
    sync(engine, tenant)
    run(engine, tenant)
    fid = finding_id(engine, tenant)
    for state in ("en_revision", "confirmado", "accion_pendiente", "pendiente_verificacion"):
        move_to(engine, tenant, fid, state)
    with engine.begin() as conn:  # se corrige en Odoo: el asiento queda cuadrado
        conn.execute(
            text(
                "UPDATE raw.account_move_line SET debit = 100, balance = 100 "
                "WHERE tenant_id = :t AND move_id = 9000 AND debit > 0"
            ),
            {"t": tenant},
        )
    run(engine, tenant, TODAY + timedelta(days=1))
    with Session(engine) as session:
        assert audit.get_finding(session, uuid.UUID(tenant), fid)["no_reaparece"] is True
    move_to(engine, tenant, fid, "cerrado")
    with Session(engine) as session:
        assert audit.get_finding(session, uuid.UUID(tenant), fid)["estado"] == "cerrado"


def test_transiciones_motivos_y_conflictos(db: tuple[Engine, str]) -> None:
    engine, tenant = db
    load_ledger(engine, tenant)
    unbalanced(engine, tenant)
    sync(engine, tenant)
    run(engine, tenant)
    fid = finding_id(engine, tenant)
    with pytest.raises(audit.AuditError, match="no se puede pasar"):
        move_to(engine, tenant, fid, "cerrado", "Motivo suficiente de sobra")
    move_to(engine, tenant, fid, "en_revision")
    with pytest.raises(audit.AuditError, match="motivo"):
        move_to(engine, tenant, fid, "descartado", "no")
    # Bloqueo optimista: una revisión vieja no pisa un cambio posterior.
    with Session(engine) as session, pytest.raises(audit.Conflict):
        audit.change_state(session, uuid.UUID(tenant), fid, "confirmado", None, 0, None)
    move_to(engine, tenant, fid, "descartado", "Es un redondeo conocido de la moneda.")
    with Session(engine) as session:
        assert audit.get_finding(session, uuid.UUID(tenant), fid)["transiciones"] == ["abierto"]


def test_un_descartado_se_reabre_solo_si_cambian_los_casos(db: tuple[Engine, str]) -> None:
    engine, tenant = db
    load_ledger(engine, tenant)
    unbalanced(engine, tenant)
    sync(engine, tenant)
    run(engine, tenant)
    fid = finding_id(engine, tenant)
    move_to(engine, tenant, fid, "en_revision")
    move_to(engine, tenant, fid, "descartado", "Es un redondeo conocido de la moneda.")
    run(engine, tenant, TODAY + timedelta(days=1))  # mismos casos
    with Session(engine) as session:
        assert audit.get_finding(session, uuid.UUID(tenant), fid)["estado"] == "descartado"
    unbalanced(engine, tenant, move=9002)  # aparece un caso nuevo
    run(engine, tenant, TODAY + timedelta(days=2))
    with Session(engine) as session:
        assert audit.get_finding(session, uuid.UUID(tenant), fid)["estado"] == "abierto"


def test_endpoints(
    db: tuple[Engine, str], client: TestClient, auth_headers: dict[str, str]
) -> None:
    engine, tenant = db
    headers = {**auth_headers, "X-Tenant-Id": tenant}
    assert client.post("/bi-plus/ejecuciones", headers=headers, json={}).status_code == 409
    load_ledger(engine, tenant)
    unbalanced(engine, tenant)
    sync(engine, tenant)
    created = client.post("/bi-plus/ejecuciones", headers=headers, json={})
    assert created.status_code == 200, created.text
    assert created.json()["cobertura"]["incidencias"] >= 1
    last = client.get("/bi-plus/ejecuciones/ultima", headers=headers).json()
    assert last["ejecucion"]["id"] == created.json()["id"]
    listing = client.get(
        "/bi-plus/hallazgos", headers=headers, params={"severidad": "critica", "regla": "G01"}
    ).json()
    assert listing["total"] == 1
    item = listing["hallazgos"][0]
    assert item["importe_observado"] == "0.01" and item["no_reaparece"] is False
    detail = client.get(f"/bi-plus/hallazgos/{item['id']}", headers=headers).json()
    changed = client.post(
        f"/bi-plus/hallazgos/{item['id']}/estado",
        headers=headers,
        json={"estado": "en_revision", "revision": detail["revision"]},
    )
    assert changed.status_code == 200 and changed.json()["estado"] == "en_revision"
    stale = client.post(
        f"/bi-plus/hallazgos/{item['id']}/estado",
        headers=headers,
        json={"estado": "confirmado", "revision": detail["revision"]},
    )
    assert stale.status_code == 409
    assert client.get("/bi-plus/hallazgos/999999", headers=headers).status_code == 404
    other = client.get(
        "/bi-plus/hallazgos", headers={**auth_headers, "X-Tenant-Id": str(uuid.uuid4())}
    )
    assert other.status_code == 200 and other.json()["total"] == 0


def test_un_cambio_de_configuracion_el_mismo_dia_da_una_ejecucion_nueva(
    db: tuple[Engine, str], client: TestClient, auth_headers: dict[str, str]
) -> None:
    engine, tenant = db
    headers = {**auth_headers, "X-Tenant-Id": tenant}
    load_ledger(engine, tenant)
    unbalanced(engine, tenant)
    sync(engine, tenant)
    first = run(engine, tenant)
    assert run(engine, tenant)["reutilizada"] is True  # nada ha cambiado: la misma
    # Cambia la materialidad: la revisión de hoy ya no vale.
    saved = client.put(
        "/bi-plus/ajustes", headers=headers, json={"materialidad": "500", "marco": "pgc"}
    )
    assert saved.status_code == 200
    second = run(engine, tenant)
    assert second["reutilizada"] is False and second["id"] != first["id"]
    # Cambia el territorio fiscal: otra ejecución, y F01 pasa de «no probado» a evaluarse.
    assert rule(second, "F01")["estado"] == "no_probado"
    saved = client.put(
        "/bi-plus/fiscal/perfiles",
        headers=headers,
        json={"empresa": 1, "vigente_desde": "2000-01-01", "territorio": "navarra"},
    )
    assert saved.status_code == 200
    third = run(engine, tenant)
    assert third["id"] != second["id"] and rule(third, "F01")["estado"] == "no_aplica"
    # Cambia el plan de cuentas: otra ejecución.
    with engine.begin() as conn:
        conn.execute(
            text(
                "UPDATE account_lines SET linea = NULL, origen = 'manual' "
                "WHERE tenant_id = :t AND cuenta_id = 100000"
            ),
            {"t": tenant},
        )
    fourth = run(engine, tenant)
    assert fourth["id"] != third["id"] and rule(fourth, "G05")["estado"] == "incidencia"
    # Sin más cambios vuelve a ser idempotente, y la última ejecución es la que se enseña.
    assert run(engine, tenant)["id"] == fourth["id"]
    latest = client.get("/bi-plus/ejecuciones/ultima", headers=headers).json()
    assert latest["ejecucion"]["id"] == fourth["id"]
    # El hallazgo es el mismo en todas: no se duplica por repetir la revisión.
    with engine.begin() as conn:
        count = conn.execute(
            text("SELECT count(*) FROM audit_findings WHERE regla = 'G01'")
        ).scalar_one()
    assert count == 1


def test_la_huella_de_configuracion_no_depende_de_otro_cliente(db: tuple[Engine, str]) -> None:
    engine, tenant = db
    with Session(engine) as session:
        before = audit.config_fingerprint(session, uuid.UUID(tenant))
        other = session.execute(
            text("INSERT INTO tenants (slug, name) VALUES ('otro', 'Otro') RETURNING id")
        ).scalar_one()
        session.execute(
            text("INSERT INTO audit_settings (tenant_id, materialidad) VALUES (:t, 900)"),
            {"t": other},
        )
        session.commit()
        assert audit.config_fingerprint(session, uuid.UUID(tenant)) == before
        assert audit.config_fingerprint(session, other) != before


def test_un_control_por_periodos_abre_un_hallazgo_por_periodo(db: tuple[Engine, str]) -> None:
    """La huella de un hallazgo es regla, empresa y clave: con el periodo en la clave, un
    trimestre no pisa a otro. Es la convención de los controles fiscales por periodo."""
    from decimal import Decimal

    from engine.bi_plus.rules import Case, Group, Outcome, Rule

    engine, tenant = db
    load_ledger(engine, tenant)
    sync(engine, tenant)

    def periodic(_db: Session, _tenant: object, _today: date) -> Outcome:
        groups = [
            Group(
                clave=f"303|2026-T{quarter}",
                empresa_id=1,
                titulo=f"Diferencia en el trimestre {quarter}",
                naturaleza="anomalia",
                severidad="media",
                confianza="media",
                estado_regla="REVIEW",
                importe_observado=Decimal("210.00"),
                hechos=[],
                hipotesis=[],
                falta_evidencia=[],
                impacto=[],
                propuesta="Revisar.",
                prueba_cierre="Sin diferencia.",
                casos=[Case("account.move", quarter, f"V-{quarter}", None, Decimal("210.00"))],
                total_casos=1,
            )
            for quarter in (2, 3)
        ]
        return Outcome(2, 2, groups)

    with Session(engine) as session:
        audit.run_audit(
            session, uuid.UUID(tenant), TODAY, rules={"F04": Rule("F04", 1, "Prueba", periodic)}
        )
        session.commit()
    with engine.begin() as conn:
        rows = conn.execute(
            text("SELECT huella FROM audit_findings WHERE regla = 'F04' ORDER BY huella")
        ).all()
    assert [r[0] for r in rows] == ["F04|1|303|2026-T2", "F04|1|303|2026-T3"]


def test_borrar_la_copia_de_odoo_deja_bi_plus_sin_revision_vieja(
    db: tuple[Engine, str], client: TestClient, auth_headers: dict[str, str]
) -> None:
    """Tras empezar de cero, la revisión y los hallazgos del Odoo anterior no deben quedar."""
    from engine.tenant_data import reset_odoo_copy

    engine, tenant = db
    load_ledger(engine, tenant)
    unbalanced(engine, tenant)
    sync(engine, tenant)
    run(engine, tenant)
    with Session(engine) as session:
        reset_odoo_copy(session, uuid.UUID(tenant))
        session.commit()
    with engine.begin() as conn:
        assert conn.execute(text("SELECT count(*) FROM audit_runs")).scalar_one() == 0
        assert conn.execute(text("SELECT count(*) FROM audit_findings")).scalar_one() == 0
        assert conn.execute(text("SELECT count(*) FROM audit_finding_events")).scalar_one() == 0
    body = client.get(
        "/bi-plus/ejecuciones/ultima", headers={**auth_headers, "X-Tenant-Id": tenant}
    ).json()
    assert body["ejecucion"] is None
    assert body["corte"]["sincronizacion_id"] is None
    assert body["hallazgos"]["pendientes"] == 0
