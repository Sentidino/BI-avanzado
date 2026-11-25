"""Controles de balance, gasto anual y terceros de Sentidiño BI+ (fase 03d)."""

import uuid
from datetime import date
from decimal import Decimal

from fastapi.testclient import TestClient
from sqlalchemy import Engine, text
from sqlalchemy.orm import Session

from engine.bi_plus import audit
from tests.support.crm import insert
from tests.support.ledger import load_ledger
from tests.test_bi_plus_resultados import findings, post, prepare, run

TODAY = date(2026, 11, 25)


def line(
    engine: Engine, tenant: str, odoo_id: int, account: int, balance: str, **values: object
) -> None:
    amount = Decimal(balance)
    insert(
        engine,
        "raw.account_move_line",
        **{
            "tenant_id": tenant,
            "odoo_id": odoo_id,
            "move_id": odoo_id,
            "move_name": f"L/{odoo_id}",
            "date": date(2026, 6, 1),
            "company_id": 1,
            "parent_state": "posted",
            "account_id": account,
            "journal_id": 1,
            "debit": max(amount, Decimal(0)),
            "credit": max(-amount, Decimal(0)),
            "balance": amount,
            "display_type": "product",
            **values,
        },
    )


def test_g05_el_balance_cuadra_en_el_libro_de_prueba(db: tuple[Engine, str]) -> None:
    engine, tenant = db
    prepare(engine, tenant)
    assert run(engine, tenant)["G05"]["estado"] == "conforme"


def test_g05_una_cuenta_sin_linea_rompe_la_igualdad(db: tuple[Engine, str]) -> None:
    engine, tenant = db
    prepare(engine, tenant)
    with engine.begin() as conn:
        conn.execute(
            text(
                "UPDATE account_lines SET linea = NULL, origen = 'manual' "
                "WHERE tenant_id = :t AND cuenta_id = 100000"
            ),
            {"t": tenant},
        )
    assert run(engine, tenant)["G05"]["estado"] == "incidencia"
    found = {f["empresa"]: f for f in findings(engine, tenant, "G05")}
    demo = found["Empresa Demo"]
    assert demo["severidad"] == "critica" and demo["confianza"] == "media"
    assert "sin línea de informe asignada" in demo["hechos"][2]


def test_p09_un_gasto_anual_en_un_solo_mes(db: tuple[Engine, str]) -> None:
    engine, tenant = db
    prepare(engine, tenant, ledger=False)
    insert(
        engine, "raw.account_account", tenant_id=tenant, odoo_id=625000, code="625000",
        name="Primas de seguros", account_type="expense",
    )  # fmt: skip
    insert(
        engine, "raw.account_account", tenant_id=tenant, odoo_id=621000, code="621000",
        name="Arrendamientos", account_type="expense",
    )  # fmt: skip
    insert(engine, "raw.account_account", tenant_id=tenant, odoo_id=400000, code="400000",
           name="Proveedores", account_type="liability_payable")  # fmt: skip
    for odoo_id, account in ((625000, "otros_gastos_explotacion"), (621000, "otros_gastos_explotacion"),
                             (400000, "proveedores")):  # fmt: skip
        insert(
            engine,
            "account_lines",
            tenant_id=tenant,
            cuenta_id=odoo_id,
            linea=account,
            origen="manual",
        )
    # Alquiler cada mes (8 meses) y un seguro de 2.400 € de golpe en junio.
    for month in range(1, 9):
        post(
            engine, tenant, 9600 + month, date(2026, month, 5), [(621000, "500"), (400000, "-500")]
        )
    post(engine, tenant, 9700, date(2026, 6, 10), [(625000, "2400"), (400000, "-2400")])
    results = run(engine, tenant)
    assert results["P09"]["estado"] == "revision"
    assert results["P09"]["poblacion"] == 2
    [finding] = findings(engine, tenant, "P09")
    assert [e["referencia"] for e in finding["evidencia"]] == ["625000 Primas de seguros"]
    assert finding["severidad"] == "leve" and finding["confianza"] == "baja"


def test_p09_sin_seis_meses_de_gasto_no_concluye(db: tuple[Engine, str]) -> None:
    engine, tenant = db
    prepare(engine, tenant)  # el libro de prueba solo tiene gasto en tres meses
    assert run(engine, tenant)["P09"]["estado"] == "no_probado"


def test_r03_apuntes_de_clientes_sin_cliente(db: tuple[Engine, str]) -> None:
    engine, tenant = db
    prepare(engine, tenant)
    assert run(engine, tenant)["R03"]["estado"] in {"conforme", "revision"}
    line(engine, tenant, 970001, 430000, "-300.00", partner_id=None)
    results = run(engine, tenant, date(2026, 11, 26))
    assert results["R03"]["estado"] == "revision"
    [finding] = [f for f in findings(engine, tenant, "R03") if f["empresa"] == "Empresa Demo"]
    assert [e["registro_id"] for e in finding["evidencia"]] == [970001]


def test_r08_concentracion_de_la_cartera(db: tuple[Engine, str]) -> None:
    engine, tenant = db
    prepare(engine, tenant, ledger=False)
    load_ledger(engine, tenant)
    # Un cliente con una deuda enorme frente al resto.
    line(engine, tenant, 970101, 430000, "100000.00", partner_id=10)
    line(engine, tenant, 970102, 700000, "-100000.00", partner_id=10)
    assert run(engine, tenant)["R08"]["estado"] == "revision"
    found = {f["empresa"]: f for f in findings(engine, tenant, "R08")}
    [case] = found["Empresa Demo"]["evidencia"]
    assert case["registro_id"] == 10 and "%" in case["referencia"]


def test_resumen_de_pendientes_vencidos_y_sin_responsable(
    db: tuple[Engine, str], client: TestClient, auth_headers: dict[str, str]
) -> None:
    engine, tenant = db
    headers = {**auth_headers, "X-Tenant-Id": tenant}
    empty = client.get("/bi-plus/ejecuciones/ultima", headers=headers).json()
    assert empty["hallazgos"] == {"pendientes": 0, "vencidos": 0, "sin_responsable": 0}
    prepare(engine, tenant)
    line(engine, tenant, 970201, 430000, "-300.00", partner_id=None)
    run(engine, tenant)
    summary = client.get("/bi-plus/ejecuciones/ultima", headers=headers).json()["hallazgos"]
    assert summary["pendientes"] >= 1 and summary["sin_responsable"] == summary["pendientes"]
    assert summary["vencidos"] == 0
    with Session(engine) as db_session:
        fid = int(
            db_session.execute(
                text("SELECT id FROM audit_findings WHERE regla = 'R03' LIMIT 1")
            ).scalar_one()
        )
        user = db_session.execute(
            text(
                "INSERT INTO users (tenant_id, email, name, password_hash, role) "
                "VALUES (:t, 'b@x.es', 'Beatriz', 'x', 'cliente_admin') RETURNING id"
            ),
            {"t": tenant},
        ).scalar_one()
        revision = audit.get_finding(db_session, uuid.UUID(tenant), fid)["revision"]
        audit.assign(db_session, uuid.UUID(tenant), fid, user, date(2020, 1, 1), revision, None)
        db_session.commit()
    after = client.get("/bi-plus/ejecuciones/ultima", headers=headers).json()["hallazgos"]
    assert after["vencidos"] == 1 and after["sin_responsable"] == summary["sin_responsable"] - 1
    listing = client.get("/bi-plus/hallazgos", headers=headers, params={"regla": "R03"}).json()
    assert [h["vencido"] for h in listing["hallazgos"]].count(True) == 1
