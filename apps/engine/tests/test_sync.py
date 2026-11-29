"""Sincronización de principio a fin contra un Odoo simulado y un PostgreSQL real."""

import dataclasses
import uuid
from collections.abc import Iterator
from datetime import date
from decimal import Decimal
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import Engine, text
from sqlalchemy.orm import Session

from engine.models import SyncState
from engine.routers.odoo import get_client_factory
from engine.sync.loader import ModelLoader, convert
from engine.sync.reconcile import month_range
from engine.sync.spec import MODELS, MODELS_BY_NAME, Field
from tests.support.dataset import accounting_models
from tests.support.fake_odoo import API_KEY, DATABASE, LOGIN, FakeOdoo

FORM = {
    "url": "https://empresa.odoo.example",
    "database": DATABASE,
    "login": LOGIN,
    "api_key": API_KEY,
}


@pytest.fixture
def tenant(migrated_db: Engine) -> str:
    with migrated_db.begin() as conn:
        return str(
            conn.execute(
                text("INSERT INTO tenants (slug, name) VALUES ('demo', 'Demo') RETURNING id")
            ).scalar_one()
        )


@pytest.fixture(params=["json2", "jsonrpc"])
def fake(request: pytest.FixtureRequest) -> FakeOdoo:
    """Toda la batería se ejecuta contra las dos API de Odoo."""
    factory = FakeOdoo if request.param == "json2" else FakeOdoo.v17
    return factory(models=accounting_models())


@pytest.fixture
def api(
    client: TestClient, fake: FakeOdoo, tenant: str, auth_headers: dict[str, str]
) -> Iterator[TestClient]:
    client.app.dependency_overrides[get_client_factory] = lambda: fake.factory  # type: ignore[attr-defined]
    client.headers.update({**auth_headers, "X-Tenant-Id": tenant})
    assert client.put("/odoo/connection", json=FORM).json()["ok"] is True
    yield client
    client.app.dependency_overrides.clear()  # type: ignore[attr-defined]


def sync(api: TestClient, **payload: Any) -> dict[str, Any]:
    """Llama a /sync/run hasta que termina, como hace la interfaz."""
    for _ in range(500):
        result = api.post("/sync/run", json=payload).json()
        if result["done"]:
            return result
    raise AssertionError("la sincronización no termina")


def scalar(db: Engine, sql: str, **params: Any) -> Any:
    with db.connect() as conn:
        return conn.execute(text(sql), params).scalar_one()


def models(result: dict[str, Any]) -> dict[str, dict[str, Any]]:
    return {m["model"]: m for m in result["status"]["models"]}


# --- Carga completa ----------------------------------------------------------------------


def test_carga_completa(api: TestClient, migrated_db: Engine) -> None:
    result = sync(api)
    assert result["ok"] is True
    run = result["status"]["runs"][0]
    assert run["status"] == "correcta" and run["stage"] == "fin"
    assert run["warnings"] == []

    state = models(result)
    assert state["account.move.line"]["status"] == "al_dia"
    assert state["account.move.line"]["rows"] == 19
    assert state["res.partner"]["rows"] == 3, "incluye el contacto archivado"
    # Los módulos que no están instalados se saltan sin error.
    assert state["purchase.order"]["status"] == "no_instalado"
    assert state["stock.quant"]["status"] == "no_instalado"

    assert scalar(migrated_db, "SELECT count(*) FROM raw.account_move") == 6
    assert state["account.bank.statement.line"]["rows"] == 2
    assert scalar(
        migrated_db, "SELECT amount FROM raw.account_bank_statement_line WHERE odoo_id = 900"
    ) == Decimal("125.5")
    assert scalar(migrated_db, "SELECT count(*) FROM mart.dim_cuenta") == 4
    assert scalar(migrated_db, "SELECT count(*) FROM mart.dim_cliente") == 2
    assert scalar(migrated_db, "SELECT count(*) FROM mart.fact_ventas") == 1, "sin la sección"
    assert scalar(migrated_db, "SELECT count(*) FROM mart.fact_oportunidades") == 1


def test_impuestos_y_etiquetas_fiscales(api: TestClient, migrated_db: Engine) -> None:
    """Impuestos, etiquetas (casillas), reparto, y los impuestos y etiquetas de cada apunte."""
    state = models(sync(api))
    assert state["account.tax"]["rows"] == 2, "incluye el impuesto archivado"
    assert state["account.account.tag"]["rows"] == 2
    assert state["account.tax.repartition.line"]["rows"] == 2
    with migrated_db.connect() as conn:
        tax = conn.execute(
            text(
                "SELECT name, type_tax_use, amount, tax_group_id_name, price_include_override "
                "FROM raw.account_tax WHERE odoo_id = 1"
            )
        ).one()
        # El porcentaje es NUMERIC exacto; un campo que esta versión de Odoo no tiene queda NULL.
        assert tuple(tax) == ("IVA 21% (Bienes)", "sale", Decimal(21), "IVA 21%", None)
        split = conn.execute(
            text(
                "SELECT repartition_type, tag_ids, account_id FROM raw.account_tax_repartition_line"
                " ORDER BY odoo_id"
            )
        ).all()
        assert [tuple(r) for r in split] == [("base", [101], None), ("tax", [102], 477)]
        lines = conn.execute(
            text(
                "SELECT account_id, tax_ids, tax_tag_ids, tax_line_id, tax_base_amount "
                "FROM raw.account_move_line WHERE move_id = 1 ORDER BY odoo_id"
            )
        ).all()
    assert [tuple(r) for r in lines] == [
        (430, [], [], None, Decimal(0)),
        (700, [1], [101], None, Decimal(0)),
        (477, [], [102], 1, Decimal("100.10")),
    ]
    # La base de una línea de cuota se puede sumar por casilla sin pasar por float.
    total = scalar(
        migrated_db,
        "SELECT sum(tax_base_amount) FROM raw.account_move_line "
        "WHERE tax_tag_ids @> '[102]'::jsonb AND parent_state = 'posted'",
    )
    assert total == Decimal("100.10") + Decimal("0.20") + Decimal("2500.00") + Decimal(
        "999.99"
    ) + Decimal("333.33")


def test_datos_de_crm_hasta_el_modelo(api: TestClient, migrated_db: Engine) -> None:
    """Origen, canales, etapas, actividades, pedido de la oportunidad y foto semanal."""
    sync(api)
    with migrated_db.connect() as conn:
        opp = conn.execute(
            text(
                "SELECT estado, origen, tiene_correo, tiene_telefono, etapa_orden, fecha_cambio_etapa "
                "FROM mart.fact_oportunidades WHERE oportunidad_id = 1"
            )
        ).one()
        activities = conn.execute(
            text(
                "SELECT actividad_id, tipo, realizada, fecha_limite::text FROM mart.fact_actividades "
                "ORDER BY actividad_id"
            )
        ).all()
        order_opportunity = conn.execute(
            text("SELECT DISTINCT oportunidad_id FROM mart.fact_ventas")
        ).scalar_one()
        photo = conn.execute(
            text("SELECT oportunidad_id, estado, importe FROM pipeline_snapshots")
        ).all()
    assert tuple(opp[:5]) == ("abierta", "Feria del sector", True, False, 3)
    assert str(opp[5]) == "2026-03-01"
    assert [tuple(a) for a in activities] == [
        (1, "Llamada", False, "2026-03-08"),
        (2, "Correo", True, "2026-02-20"),
    ]
    assert order_opportunity == 1
    assert [(r[0], r[1], str(r[2])) for r in photo] == [(1, "abierta", "12000.00")]


def test_los_importes_se_guardan_exactos(api: TestClient, migrated_db: Engine) -> None:
    sync(api)
    # 100,10 + 0,20 no es exactamente 100,30 en coma flotante; en NUMERIC sí.
    total = scalar(
        migrated_db,
        "SELECT sum(haber) FROM mart.fact_asientos WHERE cuenta_id = 700 AND fecha < '2026-02-01'",
    )
    assert total == Decimal("100.30")
    assert isinstance(total, Decimal)
    assert scalar(
        migrated_db, "SELECT debit FROM raw.account_move_line WHERE odoo_id = 10"
    ) == Decimal("121.12")
    assert (
        scalar(
            migrated_db,
            "SELECT analytic_distribution->>'7' FROM raw.account_move_line WHERE odoo_id = 11",
        )
        == "100.0"
    )


def test_solo_los_asientos_contabilizados_entran_en_las_metricas(
    api: TestClient, migrated_db: Engine
) -> None:
    sync(api)
    assert scalar(migrated_db, "SELECT count(*) FROM mart.fact_asientos") == 15
    assert scalar(migrated_db, "SELECT count(*) FROM mart.fact_asientos_borrador") == 3
    assert scalar(migrated_db, "SELECT count(*) FROM mart.fact_asientos WHERE asiento_id = 6") == 0
    # La nota de la factura 5 no es un apunte.
    assert scalar(migrated_db, "SELECT count(*) FROM mart.fact_asientos WHERE apunte_id = 59") == 0
    # El libro cuadra: debe = haber.
    assert scalar(migrated_db, "SELECT sum(debe) - sum(haber) FROM mart.fact_asientos") == 0


def test_agregado_mensual_coincide_con_el_detalle(api: TestClient, migrated_db: Engine) -> None:
    sync(api)
    with migrated_db.connect() as conn:
        detail = conn.execute(
            text(
                "SELECT empresa_id, date_trunc('month', fecha)::date, sum(debe), sum(haber) "
                "FROM mart.fact_asientos GROUP BY 1, 2 ORDER BY 1, 2"
            )
        ).all()
        aggregate = conn.execute(
            text(
                "SELECT empresa_id, mes, sum(debe), sum(haber) FROM mart.agg_asientos_mes "
                "GROUP BY 1, 2 ORDER BY 1, 2"
            )
        ).all()
    assert detail == aggregate
    assert len(detail) == 4


# --- Cuadre ------------------------------------------------------------------------------


def test_el_cuadre_coincide_al_centimo_en_todos_los_periodos(
    api: TestClient, migrated_db: Engine
) -> None:
    result = sync(api)
    reconciliation = result["status"]["reconciliation"]
    # 2 empresas x 3 meses (de enero a marzo de 2026).
    assert reconciliation["checked_periods"] == 6
    assert reconciliation["failed_periods"] == 0
    assert result["status"]["reliable"] is True
    row = scalar(
        migrated_db,
        "SELECT odoo_debit = mart_debit AND odoo_credit = mart_credit AND odoo_debit = 121.36 "
        "FROM reconciliations WHERE company_id = 1 AND period = '2026-01-01'",
    )
    assert row is True


def test_un_descuadre_se_detecta_y_marca_los_datos_como_no_fiables(
    api: TestClient, fake: FakeOdoo, migrated_db: Engine
) -> None:
    sync(api)
    # Alguien cambia un importe en Odoo sin tocar la fecha de modificación (por SQL):
    # la carga incremental no lo ve, pero el cuadre sí.
    line = next(r for r in fake.models["account.move.line"] if r["id"] == 31)
    line["credit"] += 1.00

    result = sync(api)
    status = result["status"]
    assert status["reliable"] is False
    assert status["runs"][0]["status"] == "con_avisos"
    assert "cuadre" in status["runs"][0]["warnings"][0]
    mismatch = status["reconciliation"]["mismatches"]
    assert [(m["company_id"], m["period"]) for m in mismatch] == [(1, "2026-02-01")]
    assert Decimal(mismatch[0]["odoo_credit"]) - Decimal(mismatch[0]["mart_credit"]) == Decimal(
        "1.00"
    )
    assert isinstance(mismatch[0]["odoo_credit"], str), "en JSON los importes viajan como texto"
    with migrated_db.connect() as conn:
        differences = conn.execute(
            text("SELECT differences FROM reconciliations WHERE NOT ok")
        ).scalar_one()
    assert [d["account_id"] for d in differences] == [700]


# --- Incremental -------------------------------------------------------------------------


def test_segunda_ejecucion_sin_duplicados(api: TestClient, migrated_db: Engine) -> None:
    first = sync(api)
    counts = {m: v["rows"] for m, v in models(first).items()}
    second = sync(api)
    assert {m: v["rows"] for m, v in models(second).items()} == counts
    assert scalar(migrated_db, "SELECT count(*) FROM raw.account_move_line") == 19
    assert (
        scalar(
            migrated_db,
            "SELECT count(*) FROM (SELECT odoo_id FROM raw.account_move_line "
            "GROUP BY tenant_id, odoo_id HAVING count(*) > 1) d",
        )
        == 0
    )
    # La pasada incremental relee solo el margen de seguridad, no toda la tabla.
    assert second["status"]["runs"][0]["rows_synced"] < first["status"]["runs"][0]["rows_synced"]
    assert second["status"]["reconciliation"]["failed_periods"] == 0


def test_los_cambios_en_odoo_llegan_en_la_siguiente_pasada(
    api: TestClient, fake: FakeOdoo, migrated_db: Engine
) -> None:
    sync(api)
    # Se contabiliza el borrador y se corrige un nombre.
    for row in fake.models["account.move.line"]:
        if row["move_id"] and row["move_id"][0] == 6:
            row.update(parent_state="posted", write_date="2026-04-01 10:00:00")
    fake.models["account.move"][5].update(state="posted", write_date="2026-04-01 10:00:00")
    fake.models["res.partner"][0].update(name="Cliente Uno, S.L.", write_date="2026-04-01 10:00:01")

    result = sync(api)
    assert scalar(migrated_db, "SELECT count(*) FROM mart.fact_asientos") == 18
    assert scalar(migrated_db, "SELECT count(*) FROM mart.fact_asientos_borrador") == 0
    assert (
        scalar(migrated_db, "SELECT nombre FROM mart.dim_cliente WHERE cliente_id = 10")
        == "Cliente Uno, S.L."
    )
    assert result["status"]["reconciliation"]["failed_periods"] == 0


def test_los_borrados_en_odoo_se_detectan(
    api: TestClient, fake: FakeOdoo, migrated_db: Engine
) -> None:
    sync(api)
    fake.models["account.move"] = [r for r in fake.models["account.move"] if r["id"] != 6]
    fake.models["account.move.line"] = [
        r for r in fake.models["account.move.line"] if not (r["move_id"] and r["move_id"][0] == 6)
    ]
    result = sync(api)
    assert models(result)["account.move.line"]["deleted_last_run"] == 3
    assert models(result)["account.move.line"]["rows"] == 16
    assert scalar(migrated_db, "SELECT count(*) FROM raw.account_move WHERE odoo_id = 6") == 0
    assert scalar(migrated_db, "SELECT count(*) FROM mart.fact_asientos_borrador") == 0
    assert result["status"]["runs"][0]["rows_deleted"] == 4


# --- Reanudación ---------------------------------------------------------------------------


def test_una_carga_troceada_da_el_mismo_resultado(api: TestClient, migrated_db: Engine) -> None:
    """Con un presupuesto mínimo, cada invocación hace un solo paso y deja el resto."""
    invocations = 0
    while True:
        result = api.post("/sync/run", json={"budget_seconds": 0.0001}).json()
        invocations += 1
        if invocations == 3:
            status = api.get("/sync/status").json()
            assert status["running"] is True
            assert status["current"]["stage_label"] == "Copiando datos de Odoo"
            assert "modelos" in status["current"]["progress"]
        if result["done"]:
            break
        assert invocations < 400
    assert invocations > 40, "debe repartirse en muchas invocaciones"
    run = result["status"]["runs"][0]
    assert run["status"] == "correcta" and run["invocations"] == invocations
    assert scalar(migrated_db, "SELECT count(*) FROM mart.fact_asientos") == 15
    assert result["status"]["reconciliation"]["checked_periods"] == 6
    assert result["status"]["reconciliation"]["failed_periods"] == 0
    assert len(result["status"]["runs"]) == 1, "es una sola sincronización, no varias"


def test_un_fallo_temporal_se_reintenta_y_uno_definitivo_no(
    api: TestClient, fake: FakeOdoo
) -> None:
    api.post("/sync/run", json={"budget_seconds": 0.0001})
    fake.api_blocked = True
    result = api.post("/sync/run", json={}).json()
    assert result["ok"] is False and result["done"] is True
    assert result["status"]["runs"][0]["status"] == "error"
    assert "API" in result["error"]["message"]
    # Resuelto el problema, la siguiente sincronización empieza de nuevo y termina bien.
    fake.api_blocked = False
    assert sync(api)["status"]["runs"][0]["status"] == "correcta"


def test_un_dato_inesperado_cierra_la_sincronizacion_con_error(
    api: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Un fallo que no es de Odoo no deja la ejecución «en curso» para siempre."""
    from engine.sync.runner import SyncRunner

    original = SyncRunner._step

    def broken(self: SyncRunner, run: Any) -> None:
        raise ValueError("fecha imposible: 0202-13-45")

    monkeypatch.setattr(SyncRunner, "_step", broken)
    result = api.post("/sync/run", json={}).json()
    assert result["ok"] is False and result["done"] is True
    assert result["status"]["runs"][0]["status"] == "error"
    # El mensaje es genérico: el dato que rompió no viaja a la interfaz.
    assert "0202-13-45" not in str(result) and "fecha imposible" not in str(result)
    monkeypatch.setattr(SyncRunner, "_step", original)
    assert sync(api)["status"]["runs"][0]["status"] == "correcta"


def test_dos_sincronizaciones_a_la_vez_no_se_pisan(
    api: TestClient, migrated_db: Engine, tenant: str
) -> None:
    from engine.sync.runner import _lock_key

    with migrated_db.connect() as other:
        other.execute(text("SELECT pg_advisory_xact_lock(:k)"), {"k": _lock_key(uuid.UUID(tenant))})
        result = api.post("/sync/run", json={}).json()
        assert result["busy"] is True and result["done"] is False
        assert result["status"]["runs"] == []
    assert sync(api)["ok"] is True


# --- Casos límite --------------------------------------------------------------------------


def test_modelo_sin_permiso_avisa_pero_no_detiene_el_resto(api: TestClient, fake: FakeOdoo) -> None:
    fake.denied_models.add("crm.lead")
    result = sync(api)
    assert models(result)["crm.lead"]["status"] == "sin_permiso"
    assert models(result)["account.move.line"]["status"] == "al_dia"
    run = result["status"]["runs"][0]
    assert run["status"] == "con_avisos"
    assert "oportunidades" in run["warnings"][0]


def test_un_campo_que_no_existe_en_esta_version_queda_vacio(
    api: TestClient, fake: FakeOdoo, migrated_db: Engine
) -> None:
    fake.missing_fields["account.move.line"] = {"analytic_distribution", "balance"}
    assert sync(api)["status"]["runs"][0]["status"] == "correcta"
    assert (
        scalar(
            migrated_db,
            "SELECT count(*) FROM raw.account_move_line WHERE analytic_distribution IS NOT NULL",
        )
        == 0
    )
    # El saldo se deduce de debe y haber cuando Odoo no lo da.
    assert scalar(
        migrated_db, "SELECT saldo FROM mart.fact_asientos WHERE apunte_id = 10"
    ) == Decimal("121.12")


def test_registros_sin_fecha_de_modificacion(
    api: TestClient, fake: FakeOdoo, migrated_db: Engine
) -> None:
    fake.models["res.partner"].append({"id": 99, "name": "Importado por SQL", "write_date": False})
    sync(api)
    assert (
        scalar(migrated_db, "SELECT name FROM raw.res_partner WHERE odoo_id = 99")
        == "Importado por SQL"
    )


def test_sin_conexion_guardada(api: TestClient) -> None:
    api.delete("/odoo/connection/api-key")
    result = api.post("/sync/run", json={}).json()
    assert result["ok"] is False
    assert result["error"]["code"] == "sin_conexion"
    assert result["status"]["has_connection"] is False


def test_la_tarea_programada_solo_trabaja_cuando_toca(api: TestClient) -> None:
    status = api.get("/sync/status").json()
    assert status["due"] is True and status["interval_hours"] == 24
    assert (
        sync(api, trigger="programada", only_if_due=True)["status"]["runs"][0]["trigger"]
        == "programada"
    )
    again = api.post("/sync/run", json={"trigger": "programada", "only_if_due": True}).json()
    assert again["skipped"] is True
    assert len(again["status"]["runs"]) == 1

    assert api.put("/sync/settings", json={"interval_hours": 1}).json()["interval_hours"] == 1
    assert api.put("/sync/settings", json={"interval_hours": 0}).status_code == 422


def test_las_rutas_de_sincronizacion_exigen_secreto_y_tenant(
    client: TestClient, auth_headers: dict[str, str]
) -> None:
    assert client.get("/sync/status").status_code == 401
    assert client.post("/sync/run", json={}).status_code == 401
    assert client.get("/sync/status", headers=auth_headers).status_code == 400


# --- Cargador ------------------------------------------------------------------------------


def test_muchos_registros_en_el_mismo_segundo(migrated_db: Engine, tenant: str) -> None:
    """Una carga masiva deja miles de registros con la misma fecha: no debe atascarse."""
    partners = [
        {"id": i, "name": f"Contacto {i}", "write_date": "2026-01-01 12:00:00"}
        for i in range(1, 24)
    ] + [{"id": 100, "name": "Posterior", "write_date": "2026-01-02 09:00:00"}]
    fake = FakeOdoo(models={**accounting_models(), "res.partner": partners})
    spec = dataclasses.replace(MODELS_BY_NAME["res.partner"], page_size=5)

    with Session(migrated_db) as db:
        state = SyncState(tenant_id=uuid.UUID(tenant), model=spec.model)
        db.add(state)
        db.flush()
        loader = ModelLoader(db, fake.client(), uuid.UUID(tenant), spec, state)
        loader.start_pass()
        steps = 0
        while not loader.step().finished:
            steps += 1
            assert steps < 50, "la carga no avanza"
        db.commit()
        assert state.status == "al_dia" and state.row_count == 24
    assert scalar(migrated_db, "SELECT count(DISTINCT odoo_id) FROM raw.res_partner") == 24


@pytest.mark.parametrize(
    ("kind", "value", "expected"),
    [
        ("money", Decimal("1234.56"), {"x": Decimal("1234.56")}),
        ("money", 100, {"x": Decimal("100")}),
        ("money", False, {"x": None}),
        ("number", 0, {"x": Decimal("0")}),
        ("text", False, {"x": None}),
        ("text", "a\x00b", {"x": "ab"}),
        ("bool", False, {"x": False}),
        ("bool", None, {"x": None}),
        ("int", 3, {"x": 3}),
        ("date", "2026-01-31", {"x": date(2026, 1, 31)}),
        ("m2o", [5, "Nombre"], {"x": 5}),
        ("m2o", False, {"x": None}),
        ("m2o_named", [5, "Nombre"], {"x": 5, "x_name": "Nombre"}),
        ("m2o_named", False, {"x": None, "x_name": None}),
        ("json", {"7": Decimal("33.33")}, {"x": {"7": "33.33"}}),
        ("m2m", [3, 7], {"x": [3, 7]}),
        # «Sin ninguno» es una lista vacía; «sin dato» es NULL.
        ("m2m", [], {"x": []}),
        ("m2m", False, {"x": None}),
    ],
)
def test_conversion_de_valores_de_odoo(kind: str, value: Any, expected: dict[str, Any]) -> None:
    assert convert(Field("x", kind), value) == expected  # type: ignore[arg-type]


def test_conversion_de_fechas_con_hora() -> None:
    converted = convert(Field("x", "datetime"), "2026-01-31 23:59:58")["x"]
    assert converted.isoformat() == "2026-01-31T23:59:58+00:00"


def test_rango_de_meses() -> None:
    assert month_range(date(2025, 11, 20), date(2026, 2, 1)) == [
        date(2025, 11, 1),
        date(2025, 12, 1),
        date(2026, 1, 1),
        date(2026, 2, 1),
    ]


def test_la_especificacion_cubre_los_modelos_del_plan() -> None:
    names = {spec.model for spec in MODELS}
    assert names >= {
        "account.move",
        "account.move.line",
        "account.account",
        "account.journal",
        "account.analytic.account",
        "account.analytic.line",
        "res.partner",
        "res.company",
        "res.currency",
        "res.currency.rate",
        "product.product",
        "product.category",
        "sale.order",
        "sale.order.line",
        "purchase.order",
        "purchase.order.line",
        "stock.quant",
        "crm.lead",
    }
    # Ningún importe se declara como número genérico por descuido.
    for spec in MODELS:
        for field in spec.fields:
            if field.name in {"debit", "credit", "balance", "amount_total", "price_subtotal"}:
                assert field.kind == "money", f"{spec.model}.{field.name}"


def test_proyectos_tareas_hitos_y_partes_de_horas(api: TestClient, migrated_db: Engine) -> None:
    """PRO-1: el proyecto con su cliente y su cuenta analítica, sus tareas, hitos y actualización,
    los partes de horas con su proyecto y tarea, y el pedido de venta vinculado."""
    result = sync(api)
    assert result["status"]["runs"][0]["status"] == "correcta"
    assert models(result)["project.task"]["rows"] == 3
    with migrated_db.connect() as conn:
        project = conn.execute(
            text(
                "SELECT name, partner_id, partner_id_name, account_id, user_id_name, date_start, "
                "date, stage_id_name, last_update_status, allocated_hours "
                "FROM raw.project_project WHERE odoo_id = 1"
            )
        ).one()
        tasks = conn.execute(
            text(
                "SELECT name, state, allocated_hours, effective_hours, progress, milestone_id, "
                "user_ids FROM raw.project_task ORDER BY odoo_id"
            )
        ).all()
        milestones = conn.execute(
            text(
                "SELECT name, deadline, is_reached, reached_date FROM raw.project_milestone "
                "ORDER BY odoo_id"
            )
        ).all()
        update = conn.execute(
            text("SELECT status, progress, date FROM raw.project_update WHERE odoo_id = 1")
        ).one()
        hours = conn.execute(
            text(
                "SELECT project_id, task_id, sum(unit_amount), sum(amount), max(employee_id_name) "
                "FROM raw.account_analytic_line GROUP BY 1, 2 ORDER BY 2"
            )
        ).all()
        order_project = conn.execute(
            text("SELECT project_id FROM raw.sale_order WHERE odoo_id = 1")
        ).scalar_one()
    assert project[:5] == ("Proyecto A", 10, "Cliente Uno", 7, "Usuario BI")
    assert (project[5].isoformat(), project[6].isoformat()) == ("2026-01-10", "2026-03-31")
    assert project[7:9] == ("En curso", "at_risk")
    assert project[9] == Decimal("40")
    assert [(t[0], t[1], t[2], t[3], t[4]) for t in tasks] == [
        ("Análisis", "1_done", Decimal("16"), Decimal("20"), Decimal("125")),
        ("Desarrollo", "01_in_progress", Decimal("20"), Decimal("6"), Decimal("30")),
        ("Pruebas", "01_in_progress", Decimal("4"), Decimal("0"), Decimal("0")),
    ]
    assert [t[5] for t in tasks] == [1, 2, 2]
    assert tasks[0][6] == [7] and tasks[2][6] == []
    assert [(m[0], m[1].isoformat(), m[2]) for m in milestones] == [
        ("Diseño", "2026-01-31", True),
        ("Entrega", "2026-03-15", False),
    ]
    assert milestones[0][3].isoformat() == "2026-01-29" and milestones[1][3] is None
    assert (update[0], update[1], update[2].isoformat()) == ("at_risk", 45, "2026-02-20")
    # Partes de horas: 20 h en la tarea 1 y 6 h en la 2, con su coste valorado en negativo.
    assert [(h[0], h[1], h[2], h[3], h[4]) for h in hours] == [
        (1, 1, Decimal("20"), Decimal("-600"), "Empleada Uno"),
        (1, 2, Decimal("6"), Decimal("-180"), "Empleada Uno"),
    ]
    assert order_project == 1


def test_un_odoo_sin_el_modulo_de_proyectos_sincroniza_igual(
    client: TestClient, tenant: str, auth_headers: dict[str, str], migrated_db: Engine
) -> None:
    """Sin el módulo instalado los modelos no existen: la sincronización termina y no copia nada."""
    data = accounting_models()
    for model in ("project.project", "project.task", "project.milestone", "project.update"):
        del data[model]
    fake = FakeOdoo(models=data)
    client.app.dependency_overrides[get_client_factory] = lambda: fake.factory  # type: ignore[attr-defined]
    client.headers.update({**auth_headers, "X-Tenant-Id": tenant})
    try:
        assert client.put("/odoo/connection", json=FORM).json()["ok"] is True
        result = sync(client)
        assert result["status"]["runs"][0]["status"] in ("correcta", "con_avisos")
        assert scalar(migrated_db, "SELECT count(*) FROM raw.project_project") == 0
        assert scalar(migrated_db, "SELECT count(*) FROM raw.account_move_line") > 0
    finally:
        client.app.dependency_overrides.clear()  # type: ignore[attr-defined]
