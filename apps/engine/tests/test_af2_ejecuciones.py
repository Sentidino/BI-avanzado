"""AF2-01: plantillas, ejecuciones con su paquete de resultados y previsiones emitidas."""

import uuid
from collections.abc import Iterator
from datetime import UTC, date, datetime
from decimal import Decimal
from typing import Any

import pytest
from fastapi.testclient import TestClient
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import Engine, text
from sqlalchemy.exc import DBAPIError
from sqlalchemy.orm import Session

from engine.af2 import emisiones, plantillas
from engine.af2.paquete import (
    LIMIT_CODES,
    Chart,
    Comparison,
    Evidence,
    Fact,
    Limit,
    PackageError,
    Point,
    Result,
    Series,
    body,
    decimal_text,
    fingerprint,
    status_of,
)
from engine.af2.plantillas import Context, Template
from engine.sync.mart import refresh_view
from tests.support.crm import insert

D = Decimal
SYNCED = datetime(2026, 12, 9, 7, 30, tzinfo=UTC)


class Params(BaseModel):
    model_config = ConfigDict(extra="forbid")
    modo: str = Field(default="completo", pattern="^(completo|parcial|vacio)$")


def _calculo(context: Context) -> Result:
    """Plantilla de pruebas: caja y colchón de dos semanas, con cifras fijas."""
    mode = context.parametros.modo  # type: ignore[attr-defined]
    evidence = (
        Evidence("saldo_v1", "consulta", "Saldo de caja y bancos", {"metrica": "tesoreria"}),
        Evidence("reserva_v1", "configuracion", "Reserva operativa"),
    )
    if mode == "vacio":
        return Result(
            hechos=(Fact("caja", "Caja utilizable", None, "moneda"),),
            limitaciones=(Limit("sin_saldo_inicial", ("caja",)),),
        )
    reserve = None if mode == "parcial" else D("150000")
    headroom = None if reserve is None else D("160000.004")
    weeks = (
        Point("2027-01-10", D("380000"), "previsto", "Semana 1"),
        Point("2027-01-17", D("370000.1"), "previsto", "Semana 2"),
    )
    return Result(
        hechos=(
            Fact(
                "caja", "Caja utilizable", D("400000"), "moneda", fecha=context.corte,
                comparacion=Comparison("Mes anterior", D("350000"), D("50000"), D("14.2857")),
                evidencias=("saldo_v1",),
            ),
            Fact("colchon_min", "Menor colchón", headroom, "moneda", "estimado",
                 evidencias=("saldo_v1", "reserva_v1")),
            Fact("semana_min", "Semana del menor colchón", D(8), "semanas", "estimado",
                 fecha=date(2027, 2, 28)),
        ),
        series=(Series("caja_base", "Caja prevista", "semana", "Semana", "moneda", weeks, "base"),),
        graficas=(Chart("caja_semanal", "lineas", "Caja por semana", ("caja_base",), D(0),
                        "Reserva operativa cubierta"),),
        evidencias=evidence,
        limitaciones=(
            (Limit("sin_reserva_operativa", ("colchon_min",), "reserva operativa"),)
            if mode == "parcial"
            else ()
        ),
        fuentes=("Odoo: apuntes publicados",),
        supuestos_version="demo-v1",
    )  # fmt: skip


TEST = Template(
    "prueba_caja", "I05", "Plantilla de pruebas", "¿Cuándo podría faltar dinero?",
    "D08.weekly_headroom", "semana", ("base",), ("lineas", "tabla"), "3", Params, _calculo,
)  # fmt: skip


@pytest.fixture
def activa(monkeypatch: pytest.MonkeyPatch) -> None:
    """Registra una plantilla activa: las de producto están todas desactivadas."""
    monkeypatch.setattr(plantillas, "TEMPLATES", {**plantillas.TEMPLATES, TEST.id: TEST})


def _company(engine: Engine, tenant: str, synced: datetime | None = SYNCED) -> None:
    for odoo_id, name in ((1, "Matriz"), (2, "Filial")):
        insert(engine, "raw.res_company", tenant_id=tenant, odoo_id=odoo_id, name=name,
               currency_id=1, currency_id_name="EUR")  # fmt: skip
    if synced is not None:
        insert(engine, "sync_runs", tenant_id=tenant, trigger="manual", status="correcta",
               stage="fin", finished_at=synced)  # fmt: skip
    with Session(engine) as session:
        refresh_view(session, "dim_empresa")
        session.commit()


@pytest.fixture
def data(db: tuple[Engine, str]) -> Iterator[tuple[Engine, str]]:
    _company(*db)
    yield db


def _headers(auth_headers: dict[str, str], tenant: str) -> dict[str, str]:
    return {**auth_headers, "X-Tenant-Id": tenant}


def _run(client: TestClient, headers: dict[str, str], **body_: Any) -> Any:
    return client.post("/af2/run", json={"plantilla": TEST.id, "empresa": 1, **body_},
                       headers=headers)  # fmt: skip


# ---------------------------------------------------------------------------- paquete (puro)


def test_los_decimales_salen_como_cadena_con_los_decimales_de_su_unidad() -> None:
    assert decimal_text(D("160000.004"), "moneda") == "160000.00"
    assert decimal_text(D("-0.001"), "moneda") == "0.00"  # nunca «-0.00»
    assert decimal_text(D("43.636363"), "porcentaje") == "43.64"
    assert decimal_text(D(8), "semanas") == "8"
    assert decimal_text(None, "moneda") is None  # sin dato no hay cero
    with pytest.raises(PackageError, match="coma flotante"):
        decimal_text(0.1, "moneda")  # type: ignore[arg-type]
    with pytest.raises(PackageError, match="finito"):
        decimal_text(D("NaN"), "moneda")


def test_estado_del_paquete() -> None:
    fact = Fact("a", "A", D(1), "moneda")
    assert status_of(Result(hechos=(fact,))) == "ok"
    assert status_of(Result(hechos=(fact,), limitaciones=(Limit("sin_precio"),))) == "partial"
    assert status_of(Result(hechos=(Fact("a", "A", None, "moneda"),))) == "missing"
    # Una serie sin ningún valor no cuenta como dato: no se dibuja una línea de ceros.
    empty = Series("s", "S", "mes", "Mes", "moneda", (Point("2026-01-31", None),))
    assert status_of(Result(series=(empty,))) == "missing"
    assert status_of(Result()) == "missing"


@pytest.mark.parametrize(
    ("result", "message"),
    [
        (Result(hechos=(Fact("a", "A", D(1), "moneda", evidencias=("no_esta",)),)), "evidencias"),
        (Result(hechos=(Fact("a", "A", D(1), "moneda"), Fact("a", "B", D(2), "moneda"))),
         "repetidos"),
        (Result(hechos=(Fact("Caja Total", "A", D(1), "moneda"),)), "no válido"),
        (Result(hechos=(Fact("a", "A", D(1), "euros"),)), "Unidad desconocida"),  # type: ignore[arg-type]
        (Result(graficas=(Chart("g", "lineas", "G", ("no_esta",)),)), "series que no existen"),
        (Result(limitaciones=(Limit("me_lo_invento"),)), "desconocido"),
        (Result(limitaciones=(Limit("sin_precio", ("no_esta",)),)), "no existe"),
        (
            Result(
                series=(
                    Series("s1", "S1", "mes", "Mes", "moneda", ()),
                    Series("s2", "S2", "mes", "Mes", "porcentaje", ()),
                ),
                graficas=(Chart("g", "lineas", "G", ("s1", "s2")),),
            ),
            "unidades distintas",
        ),
    ],
)  # fmt: skip
def test_un_paquete_con_referencias_rotas_se_rechaza(result: Result, message: str) -> None:
    with pytest.raises(PackageError, match=message):
        body(result)


def test_la_huella_no_depende_de_cuando_se_ejecuto() -> None:
    package = {"run_id": "a", "creado": "hoy", "hechos": [{"id": "x", "valor": "1.00"}]}
    same = {"run_id": "b", "creado": "mañana", "hechos": [{"id": "x", "valor": "1.00"}]}
    other = {"run_id": "a", "creado": "hoy", "hechos": [{"id": "x", "valor": "1.01"}]}
    assert fingerprint(package) == fingerprint(same) != fingerprint(other)
    assert len(fingerprint(package)) == 64


# ---------------------------------------------------------------------------- plantillas


def test_las_diez_plantillas_estan_registradas_y_solo_las_implementadas_activas(
    client: TestClient, auth_headers: dict[str, str], data: tuple[Engine, str]
) -> None:
    response = client.get("/af2/templates", headers=_headers(auth_headers, data[1]))
    assert response.status_code == 200
    found = response.json()
    templates = {item["informe"]: item for item in found["plantillas"]}
    assert sorted(templates) == [f"I{n:02d}" for n in range(1, 11)]
    # Solo las plantillas con su cálculo implementado y verificado están activas: I05 (AF2-03) e I01 (AF2-09).
    assert [key for key, item in templates.items() if item["disponible"]] == ["I01", "I05"]
    assert templates["I05"]["id"] == "weekly_liquidity"
    assert templates["I05"]["metrica"] == "D08.weekly_headroom"
    assert templates["I05"]["series"] == ["base", "downside"]
    assert "supuestos" in templates["I05"]["parametros"]["properties"]
    assert found["codigos"] == LIMIT_CODES


def test_una_plantilla_desactivada_no_se_ejecuta_ni_da_cifras(
    client: TestClient, auth_headers: dict[str, str], data: tuple[Engine, str]
) -> None:
    engine, tenant = data
    headers = _headers(auth_headers, tenant)
    disabled = [key for key, item in plantillas.registry().items() if not item.disponible]
    assert len(disabled) == 8
    for template in disabled:
        response = client.post("/af2/run", json={"plantilla": template, "empresa": 1},
                               headers=headers)  # fmt: skip
        assert response.status_code == 409, template
        assert "todavía no está disponible" in response.json()["detail"]
    unknown = client.post("/af2/run", json={"plantilla": "no_existe", "empresa": 1},
                          headers=headers)  # fmt: skip
    assert unknown.status_code == 404
    with engine.connect() as conn:
        assert conn.execute(text("SELECT count(*) FROM af2_runs")).scalar_one() == 0


# ---------------------------------------------------------------------------- ejecuciones


def test_ejecutar_guarda_el_paquete_y_se_puede_volver_a_leer(
    client: TestClient, auth_headers: dict[str, str], data: tuple[Engine, str], activa: None
) -> None:
    engine, tenant = data
    headers = _headers(auth_headers, tenant)
    response = _run(client, headers)
    assert response.status_code == 201, response.text
    package = response.json()
    assert package["estado"] == "ok"
    assert (package["plantilla"], package["version_plantilla"], package["informe"]) == (
        "prueba_caja", "3", "I05",
    )  # fmt: skip
    assert package["perimetro"] == {"tipo": "company", "empresa_id": 1, "empresa": "Matriz"}
    # Sin fecha, el corte es el día de la última sincronización correcta (hora de Madrid).
    assert package["corte"] == "2026-12-09"
    assert package["moneda"] == "EUR"
    assert package["parametros"] == {"modo": "completo"}
    assert package["supuestos_version"] == "demo-v1"
    assert package["conciliacion"] == "no_medida"
    assert package["limitaciones"] == []
    facts = {fact["id"]: fact for fact in package["hechos"]}
    assert facts["caja"] == {
        "id": "caja", "etiqueta": "Caja utilizable", "valor": "400000.00", "unidad": "moneda",
        "naturaleza": "observado", "fecha": "2026-12-09",
        "comparacion": {"etiqueta": "Mes anterior", "valor": "350000.00",
                        "diferencia": "50000.00", "diferencia_pct": "14.29"},
        "cobertura": None, "evidencias": ["saldo_v1"],
    }  # fmt: skip
    assert facts["colchon_min"]["valor"] == "160000.00"
    assert (facts["semana_min"]["valor"], facts["semana_min"]["fecha"]) == ("8", "2027-02-28")
    series = package["series"][0]
    assert (series["id"], series["escenario"], series["unidad"]) == ("caja_base", "base", "moneda")
    assert [point["valor"] for point in series["puntos"]] == ["380000.00", "370000.10"]
    assert {point["estado"] for point in series["puntos"]} == {"previsto"}
    assert package["graficas"] == [
        {"id": "caja_semanal", "tipo": "lineas", "titulo": "Caja por semana",
         "series": ["caja_base"], "umbral": "0.00",
         "umbral_etiqueta": "Reserva operativa cubierta"},
    ]  # fmt: skip
    assert [item["id"] for item in package["evidencias"]] == ["saldo_v1", "reserva_v1"]
    assert len(package["huella"]) == 64

    again = client.get(f"/af2/run/{package['run_id']}", headers=headers)
    assert again.status_code == 200
    assert again.json() == package
    with engine.connect() as conn:
        row = conn.execute(
            text("SELECT empresa_id, estado, codigos, corte, huella FROM af2_runs")
        ).one()
    assert (row[0], row[1], row[2], row[3]) == (1, "ok", [], date(2026, 12, 9))
    assert row[4] == package["huella"]

    # El mismo cálculo con los mismos datos es la misma ejecución: no se guarda otra copia.
    second = _run(client, headers).json()
    assert second == package
    with engine.connect() as conn:
        assert conn.execute(text("SELECT count(*) FROM af2_runs")).scalar_one() == 1
    # Con otros parámetros, otra ejecución.
    other = _run(client, headers, parametros={"modo": "parcial"}).json()
    assert other["run_id"] != package["run_id"]


def test_salida_parcial_conserva_lo_acreditado_y_dice_que_falta(
    client: TestClient, auth_headers: dict[str, str], data: tuple[Engine, str], activa: None
) -> None:
    package = _run(client, _headers(auth_headers, data[1]), parametros={"modo": "parcial"}).json()
    assert package["estado"] == "partial"
    facts = {fact["id"]: fact for fact in package["hechos"]}
    assert facts["caja"]["valor"] == "400000.00"
    assert facts["colchon_min"]["valor"] is None  # pendiente: ni cero ni el valor del ejemplo
    assert package["limitaciones"] == [
        {
            "codigo": "sin_reserva_operativa",
            "mensaje": LIMIT_CODES["sin_reserva_operativa"],
            "afecta": ["colchon_min"],
            "detalle": "reserva operativa",
        }
    ]


def test_sin_ninguna_cifra_el_estado_es_missing_y_no_hay_serie(
    client: TestClient, auth_headers: dict[str, str], data: tuple[Engine, str], activa: None
) -> None:
    package = _run(client, _headers(auth_headers, data[1]), parametros={"modo": "vacio"}).json()
    assert package["estado"] == "missing"
    assert package["series"] == []
    assert package["graficas"] == []
    assert [limit["codigo"] for limit in package["limitaciones"]] == ["sin_saldo_inicial"]


def test_el_motor_anade_las_limitaciones_de_los_datos(
    client: TestClient, auth_headers: dict[str, str], data: tuple[Engine, str], activa: None
) -> None:
    engine, tenant = data
    headers = _headers(auth_headers, tenant)
    # Un corte posterior a la última sincronización: puede faltar información reciente.
    late = _run(client, headers, corte="2026-12-31").json()
    assert late["corte"] == "2026-12-31"
    assert late["estado"] == "partial"
    assert late["limitaciones"] == [
        {
            "codigo": "datos_desactualizados",
            "mensaje": LIMIT_CODES["datos_desactualizados"],
            "afecta": [],
            "detalle": "2026-12-09",
        }
    ]
    # Un periodo que no cuadra con Odoo: cifras provisionales.
    insert(engine, "reconciliations", tenant_id=tenant, company_id=1, period=date(2026, 11, 1),
           run_id=1, ok=False, odoo_debit=D(10), odoo_credit=D(10), mart_debit=D(9),
           mart_credit=D(10))  # fmt: skip
    codes = [limit["codigo"] for limit in _run(client, headers).json()["limitaciones"]]
    assert codes == ["cuadre_pendiente"]


def test_otro_cliente_u_otra_empresa_no_leen_la_ejecucion_aunque_sepan_el_id(
    client: TestClient, auth_headers: dict[str, str], data: tuple[Engine, str], activa: None
) -> None:
    engine, tenant = data
    headers = _headers(auth_headers, tenant)
    run_id = _run(client, headers).json()["run_id"]
    with engine.begin() as conn:
        other = str(
            conn.execute(
                text("INSERT INTO tenants (slug, name) VALUES ('otro', 'Otro') RETURNING id")
            ).scalar_one()
        )
    assert (
        client.get(f"/af2/run/{run_id}", headers=_headers(auth_headers, other)).status_code == 404
    )
    # La ejecución es de la empresa 1: pedirla como de la 2 es como si no existiera.
    assert (
        client.get(f"/af2/run/{run_id}", params={"empresa": 2}, headers=headers).status_code == 404
    )
    assert (
        client.get(f"/af2/run/{run_id}", params={"empresa": 1}, headers=headers).status_code == 200
    )
    assert client.get(f"/af2/run/{uuid.uuid4()}", headers=headers).status_code == 404
    assert client.get("/af2/run/no-es-un-uuid", headers=headers).status_code == 422


def test_peticiones_que_no_se_atienden(
    client: TestClient, auth_headers: dict[str, str], data: tuple[Engine, str], activa: None
) -> None:
    engine, tenant = data
    headers = _headers(auth_headers, tenant)
    assert _run(client, headers, empresa=99).status_code == 404  # empresa que no existe
    assert _run(client, headers, empresa=0).status_code == 422  # «todas» no existe aquí
    bad = _run(client, headers, parametros={"modo": "otro"})
    assert bad.status_code == 422
    assert "modo" in bad.json()["detail"]
    assert _run(client, headers, parametros={"sql": "DROP TABLE"}).status_code == 422
    assert _run(client, headers, corte="31/12/2026").status_code == 422
    assert _run(client, headers, extra=1).status_code == 422
    with engine.connect() as conn:
        assert conn.execute(text("SELECT count(*) FROM af2_runs")).scalar_one() == 0


def test_sin_sincronizacion_no_hay_ejecucion(
    client: TestClient, auth_headers: dict[str, str], db: tuple[Engine, str], activa: None
) -> None:
    _company(*db, synced=None)
    response = _run(client, _headers(auth_headers, db[1]))
    assert response.status_code == 409
    assert "sincronización" in response.json()["detail"]


def test_una_ejecucion_no_se_modifica(
    client: TestClient, auth_headers: dict[str, str], data: tuple[Engine, str], activa: None
) -> None:
    engine, tenant = data
    _run(client, _headers(auth_headers, tenant))
    with pytest.raises(DBAPIError, match="solo crece"), engine.begin() as conn:
        conn.execute(text("UPDATE af2_runs SET estado = 'ok' WHERE tenant_id = :t"), {"t": tenant})


# ---------------------------------------------------------------------------- emisiones

SERIE = {
    "disponible": True,
    "modelo": "ets",
    "wape": "0.0812",
    "wape_referencia": "0.1200",
    "meses_validacion": 12,
    "meses_historia": 30,
    "mes_en_curso": {"mes": "2026-12-01", "hasta": "2026-12-09", "valor": "100.00"},
    "puntos": [
        {"mes": "2026-12-01", "valor": "1000.00", "inf80": "900.00", "sup80": "1100.00"},
        {"mes": "2027-01-01", "valor": "1100.50", "inf80": "950.00", "sup80": "1250.00"},
    ],
}
TESORERIA = {
    "fecha": "2026-12-09",
    "saldo_inicial": "400000.00",
    "semanas": [
        {"semana": 1, "desde": "2026-12-09", "hasta": "2026-12-15"},
        {"semana": 2, "desde": "2026-12-16", "hasta": "2026-12-22"},
    ],
    "escenarios": [
        {"id": "esperado", "semanas": [{"semana": 1, "saldo": "380000.00"},
                                       {"semana": 2, "saldo": "370000.00"}]},
        {"id": "prudente", "semanas": [{"semana": 1, "saldo": "360000.00"},
                                       {"semana": 2, "saldo": "340000.00"}]},
    ],
}  # fmt: skip


def _issues(engine: Engine) -> list[Any]:
    with engine.connect() as conn:
        return list(
            conn.execute(
                text(
                    "SELECT kind, key, escenario, corte, grano, horizonte, metodo, puntos, detalle"
                    "  FROM af2_forecast_issues ORDER BY id"
                )
            ).all()
        )


def test_cada_prevision_se_guarda_como_se_emitio(db: tuple[Engine, str]) -> None:
    engine, tenant = db
    with Session(engine) as session:
        assert emisiones.record(session, uuid.UUID(tenant), "serie", "ingresos", SERIE) == 1
        assert (
            emisiones.record(session, uuid.UUID(tenant), "tesoreria", "13_semanas", TESORERIA) == 2
        )
        session.commit()
    serie, expected, prudent = _issues(engine)
    assert serie[:7] == ("serie", "ingresos", None, date(2026, 12, 9), "mes", 2, "ets")
    # Solo periodo y valor, con el importe como cadena.
    assert serie[7] == [
        {"periodo": "2026-12-01", "valor": "1000.00"},
        {"periodo": "2027-01-01", "valor": "1100.50"},
    ]
    assert serie[8]["wape"] == "0.0812"
    assert expected[:6] == ("tesoreria", "13_semanas", "esperado", date(2026, 12, 9), "semana", 2)
    assert expected[7] == [
        {"periodo": "2026-12-15", "valor": "380000.00"},
        {"periodo": "2026-12-22", "valor": "370000.00"},
    ]
    assert prudent[2] == "prudente"


def test_una_prevision_que_no_cambia_no_es_una_emision_nueva(db: tuple[Engine, str]) -> None:
    engine, tenant = db
    key = uuid.UUID(tenant)
    with Session(engine) as session:
        emisiones.record(session, key, "serie", "ingresos", SERIE)
        # El mismo día, aunque cambien las cifras: como mucho una emisión al día.
        changed = {**SERIE, "puntos": [{"mes": "2026-12-01", "valor": "999.00"}]}
        assert emisiones.record(session, key, "serie", "ingresos", changed) == 0
        # Otro día con los mismos puntos: la previsión no ha cambiado.
        later = {**SERIE, "mes_en_curso": {**SERIE["mes_en_curso"], "hasta": "2026-12-10"}}  # type: ignore[dict-item]
        assert emisiones.record(session, key, "serie", "ingresos", later) == 0
        # Otro día y otros puntos: emisión nueva. La de otra serie no interfiere.
        moved = {**changed, "mes_en_curso": later["mes_en_curso"]}
        assert emisiones.record(session, key, "serie", "ingresos", moved) == 1
        assert emisiones.record(session, key, "serie", "gastos", SERIE) == 1
        # Una previsión no disponible no deja emisión.
        assert emisiones.record(session, key, "serie", "ebitda", {"disponible": False}) == 0
        session.commit()
    assert [(row[1], row[3]) for row in _issues(engine)] == [
        ("ingresos", date(2026, 12, 9)),
        ("ingresos", date(2026, 12, 10)),
        ("gastos", date(2026, 12, 9)),
    ]
    with pytest.raises(DBAPIError, match="solo crece"), engine.begin() as conn:
        conn.execute(text("UPDATE af2_forecast_issues SET metodo = 'x' WHERE tenant_id = :t"),
                     {"t": tenant})  # fmt: skip
