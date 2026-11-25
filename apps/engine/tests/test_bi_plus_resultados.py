"""Controles de resultados (P) y bancos (B) de Sentidiño BI+ (fase 03b) y sus ajustes."""

import uuid
from datetime import date
from decimal import Decimal
from typing import Any

from fastapi.testclient import TestClient
from sqlalchemy import Engine, text
from sqlalchemy.orm import Session

from engine.bi_plus import audit
from tests.support.crm import insert
from tests.support.ledger import load_ledger

TODAY = date(2026, 11, 25)
NEXT = date(2026, 11, 26)


def prepare(engine: Engine, tenant: str, ledger: bool = True) -> None:
    if ledger:
        load_ledger(engine, tenant)
    with engine.begin() as conn:
        conn.execute(
            text(
                "INSERT INTO sync_runs (tenant_id, trigger, status, stage, finished_at) "
                "VALUES (:t, 'manual', 'correcta', 'fin', now())"
            ),
            {"t": tenant},
        )


def run(engine: Engine, tenant: str, day: date = TODAY) -> dict[str, dict[str, Any]]:
    with Session(engine) as db:
        result = audit.run_audit(db, uuid.UUID(tenant), day)
        db.commit()
    return {r["regla"]: r for r in result["resultados"]}


def post(engine: Engine, tenant: str, move: int, day: date, entries: list[tuple[int, str]]) -> None:
    """Un asiento publicado de la empresa 1: (cuenta, saldo) por línea."""
    for number, (account, balance) in enumerate(entries, start=1):
        amount = Decimal(balance)
        insert(
            engine,
            "raw.account_move_line",
            tenant_id=tenant,
            odoo_id=move * 10 + number,
            move_id=move,
            move_name=f"X/{move}",
            date=day,
            company_id=1,
            parent_state="posted",
            account_id=account,
            journal_id=1,
            debit=max(amount, Decimal(0)),
            credit=max(-amount, Decimal(0)),
            balance=amount,
            display_type="product",
        )


def findings(engine: Engine, tenant: str, rule: str) -> list[dict[str, Any]]:
    with Session(engine) as db:
        listing = audit.list_findings(
            db, uuid.UUID(tenant), states=[], severities=[], rules=[rule],
            order="severidad", page=1, per_page=50,
        )  # fmt: skip
        return [audit.get_finding(db, uuid.UUID(tenant), h["id"]) for h in listing["hallazgos"]]


def statement(engine: Engine, tenant: str, odoo_id: int, **values: Any) -> None:
    insert(
        engine,
        "raw.account_bank_statement_line",
        **{
            "tenant_id": tenant,
            "odoo_id": odoo_id,
            "company_id": 1,
            "journal_id": 5,
            "date": date(2026, 5, 4),
            "amount": Decimal("100.00"),
            "payment_ref": f"Movimiento {odoo_id}",
            **values,
        },
    )


def test_sin_extractos_los_controles_de_duplicados_no_concluyen(db: tuple[Engine, str]) -> None:
    engine, tenant = db
    prepare(engine, tenant)
    results = run(engine, tenant)
    for rule in ("B04", "B05"):
        assert results[rule]["estado"] == "no_probado"
        assert "extracto" in results[rule]["motivo"]


def test_b04_encuentra_la_importacion_repetida(db: tuple[Engine, str]) -> None:
    engine, tenant = db
    prepare(engine, tenant)
    statement(engine, tenant, 1, unique_import_id="BANK-1")
    statement(engine, tenant, 2, unique_import_id="BANK-1")
    statement(engine, tenant, 3, unique_import_id="BANK-2", amount=Decimal("55.00"))
    results = run(engine, tenant)
    assert results["B04"]["estado"] == "incidencia"
    assert results["B04"]["poblacion"] == results["B04"]["evaluados"] == 3
    [finding] = findings(engine, tenant, "B04")
    assert finding["naturaleza"] == "error_confirmado"
    assert sorted(e["registro_id"] for e in finding["evidencia"]) == [1, 2]
    assert finding["importe_observado"] == "200.00"


def test_b05_posible_duplicado_y_materialidad(
    db: tuple[Engine, str], client: TestClient, auth_headers: dict[str, str]
) -> None:
    engine, tenant = db
    prepare(engine, tenant)
    statement(engine, tenant, 1, unique_import_id="A", payment_ref="Transf. ACME-001")
    statement(engine, tenant, 2, unique_import_id="B", payment_ref="transf acme 001",
              date=date(2026, 5, 6))  # fmt: skip
    # Mismo importe y referencia pero a 10 días: no es candidato.
    statement(engine, tenant, 3, unique_import_id="C", payment_ref="Transf ACME 001",
              date=date(2026, 5, 20))  # fmt: skip
    assert run(engine, tenant)["B05"]["estado"] == "revision"
    [finding] = findings(engine, tenant, "B05")
    assert sorted(e["registro_id"] for e in finding["evidencia"]) == [1, 2]
    # Con una materialidad mayor que el importe, ya no se abre hallazgo.
    headers = {**auth_headers, "X-Tenant-Id": tenant}
    saved = client.put(
        "/bi-plus/ajustes", headers=headers, json={"materialidad": "500", "marco": "pgc_pymes"}
    )
    assert saved.status_code == 200 and saved.json()["materialidad"] == "500.00"
    assert run(engine, tenant, NEXT)["B05"]["estado"] == "conforme"


def test_b18_saldo_bancario_negativo(db: tuple[Engine, str]) -> None:
    engine, tenant = db
    prepare(engine, tenant)
    assert run(engine, tenant)["B18"]["estado"] == "conforme"
    post(engine, tenant, 9100, date(2026, 5, 5), [(572000, "-50000.00"), (430000, "50000.00")])
    results = run(engine, tenant, NEXT)
    assert results["B18"]["estado"] == "revision"
    [finding] = findings(engine, tenant, "B18")
    assert finding["importe_observado"] is not None
    assert [e["referencia"] for e in finding["evidencia"]] == ["572000 Bancos"]


def test_p01_ventas_fuera_de_ingresos(db: tuple[Engine, str]) -> None:
    engine, tenant = db
    prepare(engine, tenant)
    assert run(engine, tenant)["P01"]["estado"] == "conforme"
    with engine.begin() as conn:
        conn.execute(
            text(
                "UPDATE account_lines SET linea = 'otros_resultados', origen = 'manual' "
                "WHERE tenant_id = :t AND cuenta_id = 700000"
            ),
            {"t": tenant},
        )
    assert run(engine, tenant, NEXT)["P01"]["estado"] == "revision"
    # La cuenta es la misma en las dos empresas del libro: un hallazgo por empresa.
    found = {f["empresa"]: f for f in findings(engine, tenant, "P01")}
    assert set(found) == {"Empresa Demo", "Filial Lisboa"}
    demo = found["Empresa Demo"]
    assert [e["referencia"] for e in demo["evidencia"]] == ["700000 Ventas de mercaderías"]
    assert "otros_resultados" in demo["hechos"][2]


def test_p02_ingresos_con_saldo_deudor(db: tuple[Engine, str]) -> None:
    engine, tenant = db
    prepare(engine, tenant)
    base = run(engine, tenant)["P02"]
    # La variación de existencias (610000) cambia de signo con normalidad: no es excepción.
    assert base["estado"] == "conforme"
    post(engine, tenant, 9200, date(2026, 6, 1), [(705000, "30000.00"), (430000, "-30000.00")])
    assert run(engine, tenant, NEXT)["P02"]["estado"] == "revision"
    [finding] = findings(engine, tenant, "P02")
    assert [e["referencia"] for e in finding["evidencia"]] == ["705000 Prestaciones de servicios"]


def test_p20_pide_24_meses_y_detecta_ventas_que_suben_con_resultado_que_baja(
    db: tuple[Engine, str],
) -> None:
    engine, tenant = db
    prepare(engine, tenant)
    # El libro de prueba no tiene 24 meses de historia: no se concluye nada.
    assert run(engine, tenant)["P20"]["estado"] == "no_probado"
    # Un apunte antiguo da la historia; después, un gasto grande hunde el resultado.
    post(engine, tenant, 9300, date(2024, 6, 1), [(700000, "-10.00"), (430000, "10.00")])
    post(engine, tenant, 9301, date(2026, 6, 1), [(621000, "40000.00"), (400000, "-40000.00")])
    assert run(engine, tenant, NEXT)["P20"]["estado"] == "revision"
    [finding] = findings(engine, tenant, "P20")
    assert finding["titulo"].startswith("Las ventas suben")


def test_ajustes_por_cliente(
    db: tuple[Engine, str], client: TestClient, auth_headers: dict[str, str]
) -> None:
    _, tenant = db
    headers = {**auth_headers, "X-Tenant-Id": tenant}
    assert client.get("/bi-plus/ajustes", headers=headers).json() == {
        "materialidad": "0.00",
        "marco": "pgc",
        "actualizado": None,
    }
    for bad in ({"materialidad": "-1", "marco": "pgc"}, {"materialidad": "1e3", "marco": "pgc"},
                {"materialidad": "10.123", "marco": "pgc"}, {"materialidad": "10", "marco": "otro"}):  # fmt: skip
        assert client.put("/bi-plus/ajustes", headers=headers, json=bad).status_code == 422
    ok = client.put(
        "/bi-plus/ajustes", headers=headers, json={"materialidad": "1250.5", "marco": "niif"}
    )
    assert ok.json()["materialidad"] == "1250.50" and ok.json()["marco"] == "niif"
    other = client.get(
        "/bi-plus/ajustes", headers={**auth_headers, "X-Tenant-Id": str(uuid.uuid4())}
    )
    assert other.json()["materialidad"] == "0.00"
