"""Controles de clientes, proveedores y caja de Sentidiño BI+ (fase 03c) y asignación."""

import uuid
from datetime import date, timedelta
from decimal import Decimal
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import Engine, text
from sqlalchemy.orm import Session

from engine.bi_plus import audit
from tests.support.crm import insert
from tests.support.ledger import load_ledger
from tests.test_bi_plus_resultados import findings, post, prepare, run

TODAY = date(2026, 11, 25)
NEXT = date(2026, 11, 26)


def invoice(engine: Engine, tenant: str, odoo_id: int, **values: Any) -> None:
    insert(
        engine,
        "raw.account_move",
        **{
            "tenant_id": tenant,
            "odoo_id": odoo_id,
            "name": f"INV/{odoo_id}",
            "move_type": "in_invoice",
            "state": "posted",
            "date": date(2026, 5, 4),
            "invoice_date": date(2026, 5, 4),
            "company_id": 1,
            "partner_id": 900,
            "commercial_partner_id": 900,
            "currency_id": 125,
            "amount_total": Decimal("121.00"),
            "amount_residual": Decimal(0),
            "ref": f"F-{odoo_id}",
            **values,
        },
    )


def partner(engine: Engine, tenant: str, odoo_id: int, name: str, **values: Any) -> None:
    insert(
        engine,
        "raw.res_partner",
        **{
            "tenant_id": tenant,
            "odoo_id": odoo_id,
            "name": name,
            "supplier_rank": 1,
            "active": True,
            **values,
        },
    )


def test_a01_factura_de_proveedor_duplicada(db: tuple[Engine, str]) -> None:
    engine, tenant = db
    prepare(engine, tenant, ledger=False)
    partner(engine, tenant, 900, "Proveedor Uno", vat="ESB123")
    # Mismo NIF aunque sea otro contacto del mismo proveedor, referencia con otro formato.
    partner(engine, tenant, 901, "Proveedor Uno (almacén)", vat="ESB123")
    invoice(engine, tenant, 1, ref="FA-2026/001")
    invoice(engine, tenant, 2, ref="fa 2026 001", partner_id=901, commercial_partner_id=901)
    invoice(engine, tenant, 3, ref="FA-2026/002")  # otra referencia: no es duplicada
    invoice(engine, tenant, 4, ref="FA-2026/001", currency_id=1)  # otra moneda: no es duplicada
    results = run(engine, tenant)
    assert results["A01"]["estado"] == "revision"
    [finding] = findings(engine, tenant, "A01")
    assert sorted(e["registro_id"] for e in finding["evidencia"]) == [1, 2]
    # La evidencia no lleva el NIF.
    assert "ESB123" not in str(finding)


def test_r06_factura_de_cliente_duplicada_exige_mismo_importe_y_fecha(
    db: tuple[Engine, str],
) -> None:
    engine, tenant = db
    prepare(engine, tenant, ledger=False)
    partner(engine, tenant, 900, "Cliente Uno", supplier_rank=0, customer_rank=1)
    values = {"move_type": "out_invoice", "invoice_origin": "S0042", "ref": None}
    invoice(engine, tenant, 1, **values)
    invoice(engine, tenant, 2, **values)
    invoice(engine, tenant, 3, **values, amount_total=Decimal("99.00"))  # otro importe
    assert run(engine, tenant)["R06"]["estado"] == "revision"
    [finding] = findings(engine, tenant, "R06")
    assert sorted(e["registro_id"] for e in finding["evidencia"]) == [1, 2]


def test_sin_facturas_no_hay_duplicados_que_probar(db: tuple[Engine, str]) -> None:
    engine, tenant = db
    prepare(engine, tenant, ledger=False)
    results = run(engine, tenant)
    for rule in ("A01", "R06", "R01", "A10", "R04", "A03", "C01"):
        assert results[rule]["estado"] == "no_aplica", rule


def test_r01_vencida_hace_mas_de_un_ano(db: tuple[Engine, str]) -> None:
    engine, tenant = db
    prepare(engine, tenant, ledger=False)
    partner(engine, tenant, 900, "Cliente Uno", supplier_rank=0, customer_rank=1)
    base = {"move_type": "out_invoice", "partner_id": 900, "commercial_partner_id": 900}
    invoice(
        engine,
        tenant,
        1,
        **base,
        amount_residual=Decimal("500"),
        invoice_date_due=TODAY - timedelta(days=400),
    )
    invoice(
        engine,
        tenant,
        2,
        **base,
        amount_residual=Decimal("500"),
        invoice_date_due=TODAY - timedelta(days=30),
    )
    invoice(
        engine,
        tenant,
        3,
        **base,
        amount_residual=Decimal("0"),
        invoice_date_due=TODAY - timedelta(days=900),
    )
    results = run(engine, tenant)
    assert results["R01"]["estado"] == "revision"
    assert results["R01"]["poblacion"] == 2  # solo las que tienen saldo abierto
    [finding] = findings(engine, tenant, "R01")
    assert [e["registro_id"] for e in finding["evidencia"]] == [1]
    assert finding["importe_observado"] == "500.00"


def test_a10_proveedores_duplicados_sin_nif_en_la_evidencia(db: tuple[Engine, str]) -> None:
    engine, tenant = db
    prepare(engine, tenant, ledger=False)
    partner(engine, tenant, 1, "Suministros Norte, S.L.", vat="ESA111")
    partner(engine, tenant, 2, "SUMINISTROS NORTE SL", vat="ESA999")
    partner(engine, tenant, 3, "Otro Proveedor", vat="ESA111")  # mismo NIF que el 1
    partner(engine, tenant, 4, "Proveedor Distinto", vat="ESA444")
    partner(engine, tenant, 5, "Suministros Norte, S.L. (archivado)", active=False, vat="ESA111")
    assert run(engine, tenant)["A10"]["estado"] == "revision"
    [finding] = findings(engine, tenant, "A10")
    assert sorted(e["registro_id"] for e in finding["evidencia"]) == [1, 2, 3]
    assert "ESA" not in str(finding)


def test_r04_y_a03_saldos_de_signo_contrario(db: tuple[Engine, str]) -> None:
    engine, tenant = db
    prepare(engine, tenant, ledger=False)
    load_ledger(engine, tenant)
    # Cliente 10: cobra de más; proveedor 12: pagado de más.
    for number, (account, partner_id, balance) in enumerate(
        [
            (430000, 10, "-9000.00"),
            (572000, None, "9000.00"),
            (400000, 12, "7000.00"),
            (572000, None, "-7000.00"),
        ]
    ):
        insert(
            engine,
            "raw.account_move_line",
            tenant_id=tenant,
            odoo_id=950000 + number,
            move_id=9400 + number // 2,
            move_name="X",
            date=date(2026, 6, 1),
            company_id=1,
            parent_state="posted",
            account_id=account,
            partner_id=partner_id,
            journal_id=1,
            debit=max(Decimal(balance), Decimal(0)),
            credit=max(-Decimal(balance), Decimal(0)),
            balance=Decimal(balance),
            display_type="product",
        )
    results = run(engine, tenant)
    assert results["R04"]["estado"] == "revision" and results["A03"]["estado"] == "revision"
    [r04] = [f for f in findings(engine, tenant, "R04") if f["empresa"] == "Empresa Demo"]
    assert [e["registro_id"] for e in r04["evidencia"]] == [10]
    [a03] = [f for f in findings(engine, tenant, "A03") if f["empresa"] == "Empresa Demo"]
    assert [e["registro_id"] for e in a03["evidencia"]] == [12]


def test_c01_caja_fisica_negativa_un_dia(db: tuple[Engine, str]) -> None:
    engine, tenant = db
    prepare(engine, tenant, ledger=False)
    load_ledger(engine, tenant)
    insert(
        engine, "raw.account_account", tenant_id=tenant, odoo_id=570000, code="570000",
        name="Caja", account_type="asset_cash",
    )  # fmt: skip
    # +100 el 1 de junio; -300 el 2 (negativo); +400 el 3 (ya positivo al final).
    post(engine, tenant, 9500, date(2026, 6, 1), [(570000, "100"), (430000, "-100")])
    post(engine, tenant, 9501, date(2026, 6, 2), [(570000, "-300"), (430000, "300")])
    post(engine, tenant, 9502, date(2026, 6, 3), [(570000, "400"), (430000, "-400")])
    assert run(engine, tenant)["C01"]["estado"] == "revision"
    [finding] = findings(engine, tenant, "C01")
    [case] = finding["evidencia"]
    assert case["referencia"] == "570000 Caja" and case["fecha"] == "2026-06-02"
    assert case["importe"] == "-200.00"


@pytest.fixture
def finding_and_user(db: tuple[Engine, str]) -> tuple[Engine, str, int, str]:
    engine, tenant = db
    prepare(engine, tenant, ledger=False)
    partner(engine, tenant, 900, "Proveedor Uno", vat="ESB1")
    invoice(engine, tenant, 1, ref="A-1")
    invoice(engine, tenant, 2, ref="a 1")
    run(engine, tenant)
    with engine.begin() as conn:
        user = str(
            conn.execute(
                text(
                    "INSERT INTO users (tenant_id, email, name, password_hash, role) "
                    "VALUES (:t, 'ana@x.es', 'Ana Auditora', 'x', 'cliente_admin') RETURNING id"
                ),
                {"t": tenant},
            ).scalar_one()
        )
        fid = int(
            conn.execute(text("SELECT id FROM audit_findings WHERE regla = 'A01'")).scalar_one()
        )
    return engine, tenant, fid, user


def test_asignar_responsable_y_vencimiento(finding_and_user: tuple[Engine, str, int, str]) -> None:
    engine, tenant, fid, user = finding_and_user
    with Session(engine) as db:
        before = audit.get_finding(db, uuid.UUID(tenant), fid)
        done = audit.assign(
            db,
            uuid.UUID(tenant),
            fid,
            uuid.UUID(user),
            date(2026, 12, 15),
            before["revision"],
            uuid.UUID(user),
        )
        db.commit()
    assert done["responsable"] == "Ana Auditora" and done["responsable_id"] == user
    assert done["vence"] == "2026-12-15" and done["revision"] == before["revision"] + 1
    last = done["cronologia"][-1]
    assert (
        last["tipo"] == "asignacion"
        and "Ana Auditora" in last["motivo"]
        and last["quien"] == "Ana Auditora"
    )
    # Revisión vieja: conflicto. Usuario ajeno al cliente: rechazado.
    with Session(engine) as db:
        with pytest.raises(audit.Conflict):
            audit.assign(db, uuid.UUID(tenant), fid, None, None, before["revision"], None)
        with pytest.raises(audit.AuditError, match="usuario activo"):
            audit.assign(db, uuid.UUID(tenant), fid, uuid.uuid4(), None, done["revision"], None)
    # Quitar la asignación también queda en la cronología.
    with Session(engine) as db:
        cleared = audit.assign(db, uuid.UUID(tenant), fid, None, None, done["revision"], None)
        db.commit()
    assert cleared["responsable"] is None and cleared["cronologia"][-1]["motivo"].startswith(
        "Responsable: sin asignar"
    )


def test_endpoint_de_asignacion(
    finding_and_user: tuple[Engine, str, int, str], client: TestClient, auth_headers: dict[str, str]
) -> None:
    _, tenant, fid, user = finding_and_user
    headers = {**auth_headers, "X-Tenant-Id": tenant}
    revision = client.get(f"/bi-plus/hallazgos/{fid}", headers=headers).json()["revision"]
    ok = client.post(
        f"/bi-plus/hallazgos/{fid}/asignacion",
        headers=headers,
        json={"revision": revision, "responsable_id": user, "vence": "2026-12-31"},
    )
    assert ok.status_code == 200, ok.text
    assert ok.json()["vence"] == "2026-12-31"
    stale = client.post(
        f"/bi-plus/hallazgos/{fid}/asignacion", headers=headers, json={"revision": revision}
    )
    assert stale.status_code == 409
    listing = client.get("/bi-plus/hallazgos", headers=headers).json()["hallazgos"][0]
    assert listing["responsable"] == "Ana Auditora" and listing["vence"] == "2026-12-31"
