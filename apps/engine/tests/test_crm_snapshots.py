"""Instantáneas semanales de la cartera de oportunidades."""

import uuid
from datetime import UTC, date, datetime
from decimal import Decimal
from typing import Any

import pytest
from sqlalchemy import Engine, text
from sqlalchemy.orm import Session

from engine.crm.snapshots import take_snapshot, week_of

# Jueves 19 de noviembre de 2026: la semana empieza el lunes 16.
THURSDAY = datetime(2026, 11, 19, 10, 0, tzinfo=UTC)


@pytest.fixture
def tenant(migrated_db: Engine) -> str:
    with migrated_db.begin() as conn:
        return str(
            conn.execute(
                text("INSERT INTO tenants (slug, name) VALUES ('crm', 'CRM') RETURNING id")
            ).scalar_one()
        )


def lead(engine: Engine, tenant: str, odoo_id: int, **values: Any) -> None:
    row = {
        "tenant_id": tenant,
        "odoo_id": odoo_id,
        "name": f"Oportunidad {odoo_id}",
        "type": "opportunity",
        "stage_id": 2,
        "stage_id_name": "Propuesta",
        "probability": Decimal("40"),
        "expected_revenue": Decimal("10000.00"),
        "user_id": 7,
        "user_id_name": "Beatriz",
        "team_id_name": "Retail",
        "active": True,
        "won_status": "pending",
        "date_closed": None,
        "date_deadline": date(2026, 12, 15),
        "company_id": 1,
        **values,
    }
    columns = ", ".join(row)
    params = ", ".join(f":{key}" for key in row)
    with engine.begin() as conn:
        conn.execute(text(f"INSERT INTO raw.crm_lead ({columns}) VALUES ({params})"), row)  # noqa: S608


def snapshot(engine: Engine, tenant: str, now: datetime) -> int:
    with Session(engine) as db:
        count = take_snapshot(db, uuid.UUID(tenant), now)
        db.commit()
    return count


def rows(engine: Engine, tenant: str) -> list[tuple[Any, ...]]:
    with engine.connect() as conn:
        return [
            tuple(row)
            for row in conn.execute(
                text(
                    "SELECT semana, oportunidad_id, estado, importe, probabilidad "
                    "FROM pipeline_snapshots WHERE tenant_id = :t ORDER BY semana, oportunidad_id"
                ),
                {"t": tenant},
            )
        ]


def test_la_semana_empieza_el_lunes_en_hora_de_madrid() -> None:
    assert week_of(THURSDAY) == date(2026, 11, 16)
    # Domingo a las 23:30 en Madrid sigue siendo la semana anterior.
    assert week_of(datetime(2026, 11, 22, 22, 30, tzinfo=UTC)) == date(2026, 11, 16)
    assert week_of(datetime(2026, 11, 22, 23, 30, tzinfo=UTC)) == date(2026, 11, 23)


def test_entran_las_abiertas_y_las_cerradas_recientes(migrated_db: Engine, tenant: str) -> None:
    lead(migrated_db, tenant, 1)
    lead(migrated_db, tenant, 2, won_status="won", probability=Decimal(100),
         date_closed=datetime(2026, 11, 12, tzinfo=UTC))  # fmt: skip
    lead(migrated_db, tenant, 3, won_status="lost", active=False,
         date_closed=datetime(2026, 11, 18, tzinfo=UTC))  # fmt: skip
    # Ganada hace un mes: ya no es noticia de esta semana.
    lead(migrated_db, tenant, 4, won_status="won", date_closed=datetime(2026, 10, 1, tzinfo=UTC))
    # Un lead (no oportunidad) no cuenta.
    lead(migrated_db, tenant, 5, type="lead")

    assert snapshot(migrated_db, tenant, THURSDAY) == 3
    assert rows(migrated_db, tenant) == [
        (date(2026, 11, 16), 1, "abierta", Decimal("10000.00"), Decimal("0.4000")),
        (date(2026, 11, 16), 2, "ganada", Decimal("10000.00"), Decimal("1.0000")),
        (date(2026, 11, 16), 3, "perdida", Decimal("10000.00"), Decimal("0.4000")),
    ]


def test_en_la_misma_semana_se_sustituye_y_en_otra_se_acumula(
    migrated_db: Engine, tenant: str
) -> None:
    lead(migrated_db, tenant, 1)
    snapshot(migrated_db, tenant, THURSDAY)
    with migrated_db.begin() as conn:
        conn.execute(text("UPDATE raw.crm_lead SET expected_revenue = 25000 WHERE odoo_id = 1"))
    # Viernes de la misma semana: la foto se rehace con el importe nuevo.
    snapshot(migrated_db, tenant, datetime(2026, 11, 20, 18, 0, tzinfo=UTC))
    assert [r[3] for r in rows(migrated_db, tenant)] == [Decimal("25000.00")]
    # Lunes siguiente: otra foto, la anterior se conserva.
    snapshot(migrated_db, tenant, datetime(2026, 11, 23, 9, 0, tzinfo=UTC))
    assert [r[0] for r in rows(migrated_db, tenant)] == [date(2026, 11, 16), date(2026, 11, 23)]


def test_sin_won_status_el_estado_se_deduce(migrated_db: Engine, tenant: str) -> None:
    """Odoo sin el campo won_status: archivada es perdida y al 100 % es ganada."""
    recent = datetime(2026, 11, 17, tzinfo=UTC)
    lead(migrated_db, tenant, 1, won_status=None)
    lead(migrated_db, tenant, 2, won_status=None, active=False, date_closed=recent)
    lead(migrated_db, tenant, 3, won_status=None, probability=Decimal(100), date_closed=recent)
    snapshot(migrated_db, tenant, THURSDAY)
    assert [(r[1], r[2]) for r in rows(migrated_db, tenant)] == [
        (1, "abierta"),
        (2, "perdida"),
        (3, "ganada"),
    ]


def test_cada_cliente_tiene_sus_fotos(migrated_db: Engine, tenant: str) -> None:
    with migrated_db.begin() as conn:
        other = str(
            conn.execute(
                text("INSERT INTO tenants (slug, name) VALUES ('otro', 'Otro') RETURNING id")
            ).scalar_one()
        )
    lead(migrated_db, tenant, 1)
    lead(migrated_db, other, 1)
    snapshot(migrated_db, tenant, THURSDAY)
    assert len(rows(migrated_db, tenant)) == 1
    assert rows(migrated_db, other) == []
