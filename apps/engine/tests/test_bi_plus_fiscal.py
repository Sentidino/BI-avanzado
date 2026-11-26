"""Marco fiscal de Sentidiño BI+ (fase 05a): territorio, reglas verificables, matriz y F01."""

import uuid
from datetime import date, timedelta
from decimal import Decimal
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import Engine, text
from sqlalchemy.exc import IntegrityError

from tests.support.crm import insert
from tests.test_bi_plus_resultados import prepare, run

TODAY = date.today()
NEXT = TODAY + timedelta(days=1)


def company(engine: Engine, tenant: str, odoo_id: int = 1, name: str = "Empresa Demo") -> None:
    with engine.begin() as conn:
        conn.execute(
            text(
                "INSERT INTO raw.res_company (tenant_id, odoo_id, name, currency_id, "
                "currency_id_name) VALUES (:t, :i, :n, 1, 'EUR') ON CONFLICT DO NOTHING"
            ),
            {"t": tenant, "i": odoo_id, "n": name},
        )


def settings(
    client: TestClient,
    headers: dict[str, str],
    territory: str | None,
    empresa: int = 1,
    since: str = "2000-01-01",
    **extra: Any,
) -> None:
    response = client.put(
        "/bi-plus/fiscal/perfiles",
        headers=headers,
        json={"empresa": empresa, "vigente_desde": since, "territorio": territory, **extra},
    )
    assert response.status_code == 200, response.text


def invoice(
    engine: Engine,
    tenant: str,
    odoo_id: int,
    tax: str,
    booked: str | None,
    kind: str = "out_invoice",
    empresa: int = 1,
    days_ago: int = 30,
) -> None:
    day = TODAY - timedelta(days=days_ago)
    insert(
        engine, "raw.account_move", tenant_id=tenant, odoo_id=odoo_id, name=f"F/{odoo_id}",
        move_type=kind, state="posted", date=day, company_id=empresa, amount_tax=Decimal(tax),
    )  # fmt: skip
    if booked is not None:
        insert(
            engine, "raw.account_move_line", tenant_id=tenant, odoo_id=odoo_id * 10, move_id=odoo_id,
            date=day, company_id=empresa, parent_state="posted", account_id=477000, journal_id=1,
            debit=max(Decimal(booked), Decimal(0)), credit=max(-Decimal(booked), Decimal(0)),
            balance=Decimal(booked), display_type="tax",
        )  # fmt: skip


@pytest.fixture
def base(
    db: tuple[Engine, str], client: TestClient, auth_headers: dict[str, str]
) -> tuple[Engine, str, dict[str, str]]:
    engine, tenant = db
    prepare(engine, tenant, ledger=False)
    company(engine, tenant)
    insert(
        engine, "raw.account_account", tenant_id=tenant, odoo_id=477000, code="477000",
        name="Hacienda Pública, IVA repercutido", account_type="liability_current",
    )  # fmt: skip
    return engine, tenant, {**auth_headers, "X-Tenant-Id": tenant}


def test_sin_territorio_no_se_evalua_nada(base: tuple[Engine, str, dict[str, str]]) -> None:
    engine, tenant, _ = base
    invoice(engine, tenant, 1, "21.00", "-21.00")
    result = run(engine, tenant)["F01"]
    assert result["estado"] == "no_probado" and "territorio" in result["motivo"]


@pytest.mark.parametrize(
    "territory", ["alava", "bizkaia", "gipuzkoa", "navarra", "canarias", "ceuta_melilla"]
)
def test_foral_y_otros_territorios_no_reciben_la_regla_estatal(
    base: tuple[Engine, str, dict[str, str]], client: TestClient, territory: str
) -> None:
    engine, tenant, headers = base
    settings(client, headers, territory)
    invoice(engine, tenant, 1, "21.00", None)  # sin cuota contabilizada: sería un hallazgo
    result = run(engine, tenant)["F01"]
    assert result["estado"] == "no_aplica", territory
    assert "estatal" in result["motivo"] or "IGIC" in result["motivo"]


def test_f01_distingue_redondeo_de_diferencia_material(
    base: tuple[Engine, str, dict[str, str]], client: TestClient
) -> None:
    engine, tenant, headers = base
    settings(client, headers, "peninsula_baleares")
    invoice(engine, tenant, 1, "21.00", "-21.00")  # cuadra
    invoice(engine, tenant, 2, "21.03", "-21.00")  # redondeo (3 céntimos)
    invoice(engine, tenant, 3, "21.00", "-16.00")  # material: faltan 5 €
    invoice(engine, tenant, 4, "10.50", None)  # sin cuota contabilizada
    invoice(
        engine, tenant, 5, "21.00", "21.00", kind="out_refund"
    )  # abono: signo contrario, cuadra
    results = run(engine, tenant)
    assert results["F01"]["estado"] == "incidencia" and results["F01"]["poblacion"] == 5
    from tests.test_bi_plus_resultados import findings

    [finding] = findings(engine, tenant, "F01")
    assert sorted(e["registro_id"] for e in finding["evidencia"]) == [3, 4]
    assert finding["importe_observado"] == "15.50"
    assert "redondeo" in finding["hechos"][2] and ": 1." in finding["hechos"][2]
    assert any("eclaración" in missing for missing in finding["falta_evidencia"])


def test_f01_conforme_si_todo_cuadra(
    base: tuple[Engine, str, dict[str, str]], client: TestClient
) -> None:
    engine, tenant, headers = base
    settings(client, headers, "peninsula_baleares")
    invoice(engine, tenant, 1, "21.00", "-21.00")
    assert run(engine, tenant)["F01"]["estado"] == "conforme"


def test_el_perfil_es_de_cada_empresa_y_no_supone_nada(
    db: tuple[Engine, str], client: TestClient, auth_headers: dict[str, str]
) -> None:
    engine, tenant = db
    headers = {**auth_headers, "X-Tenant-Id": tenant}
    company(engine, tenant, 1, "Empresa Demo")
    company(engine, tenant, 2, "Filial Navarra")
    first = client.get("/bi-plus/fiscal/perfiles", headers=headers).json()
    assert [(c["id"], c["vigente"], c["historial"]) for c in first["empresas"]] == [
        (1, None, []),
        (2, None, []),
    ]
    bad = {"empresa": 1, "vigente_desde": "2000-01-01", "territorio": "marte"}
    assert client.put("/bi-plus/fiscal/perfiles", headers=headers, json=bad).status_code == 422
    missing = {"empresa": 99, "vigente_desde": "2000-01-01", "territorio": "navarra"}
    assert client.put("/bi-plus/fiscal/perfiles", headers=headers, json=missing).status_code == 404
    settings(client, headers, "peninsula_baleares", empresa=1)
    settings(client, headers, "navarra", empresa=2, criterio_caja=False)
    saved = {
        c["id"]: c
        for c in client.get("/bi-plus/fiscal/perfiles", headers=headers).json()["empresas"]
    }
    assert saved[1]["vigente"]["territorio"] == "peninsula_baleares"
    assert saved[2]["vigente"]["territorio"] == "navarra"
    assert saved[2]["vigente"]["criterio_caja"] is False and saved[2]["vigente"]["sii"] is None
    # La matriz es de una empresa: cada una con su territorio.
    one = client.get("/bi-plus/fiscal?empresa=1", headers=headers).json()
    two = client.get("/bi-plus/fiscal?empresa=2", headers=headers).json()
    assert one["empresa"]["id"] == 1 and one["perfil"]["territorio"] == "peninsula_baleares"
    assert {o["estado"] for o in two["obligaciones"]} == {"no_aplica_regla_estatal"}
    assert client.get("/bi-plus/fiscal?empresa=99", headers=headers).status_code == 404


def test_el_perfil_tiene_fecha_de_inicio_e_historial(
    db: tuple[Engine, str], client: TestClient, auth_headers: dict[str, str]
) -> None:
    engine, tenant = db
    headers = {**auth_headers, "X-Tenant-Id": tenant}
    company(engine, tenant)
    settings(client, headers, "peninsula_baleares", since="2000-01-01", sii=False)
    settings(client, headers, "peninsula_baleares", since=NEXT.isoformat(), sii=True)
    [row] = client.get("/bi-plus/fiscal/perfiles", headers=headers).json()["empresas"]
    # El que empieza mañana está en el historial, pero hoy sigue vigente el anterior.
    assert [p["vigente_desde"] for p in row["historial"]] == [NEXT.isoformat(), "2000-01-01"]
    assert row["vigente"]["vigente_desde"] == "2000-01-01" and row["vigente"]["sii"] is False
    # Guardar la misma fecha corrige ese perfil, no añade otro.
    settings(client, headers, "canarias", since="2000-01-01")
    [row] = client.get("/bi-plus/fiscal/perfiles", headers=headers).json()["empresas"]
    assert len(row["historial"]) == 2 and row["vigente"]["territorio"] == "canarias"
    assert row["vigente"]["sii"] is None


def test_f01_usa_el_perfil_de_cada_empresa_en_la_fecha_de_la_factura(
    base: tuple[Engine, str, dict[str, str]], client: TestClient
) -> None:
    engine, tenant, headers = base
    company(engine, tenant, 2, "Filial Navarra")
    settings(client, headers, "peninsula_baleares", empresa=1)
    settings(client, headers, "navarra", empresa=2)
    invoice(engine, tenant, 1, "21.00", "-21.00", empresa=1)  # cuadra
    invoice(engine, tenant, 2, "21.00", None, empresa=2)  # foral: no se le aplica la regla
    result = run(engine, tenant)["F01"]
    assert result["estado"] == "conforme" and result["evaluados"] == 1
    assert "Navarra" in result["motivo"]
    # La empresa 1 era canaria hasta hace 60 días: una factura de hace 90 no se evalúa con IVA.
    settings(client, headers, "canarias", empresa=1, since="2000-01-01")
    since = (TODAY - timedelta(days=60)).isoformat()
    settings(client, headers, "peninsula_baleares", empresa=1, since=since)
    invoice(engine, tenant, 3, "21.00", None, empresa=1, days_ago=90)
    result = run(engine, tenant)["F01"]
    assert result["estado"] == "conforme" and result["evaluados"] == 1
    assert "Canarias" in result["motivo"]


def test_f01_no_da_por_conforme_si_falta_el_perfil_de_una_empresa(
    base: tuple[Engine, str, dict[str, str]], client: TestClient
) -> None:
    engine, tenant, headers = base
    company(engine, tenant, 2, "Filial sin perfil")
    settings(client, headers, "peninsula_baleares", empresa=1)
    invoice(engine, tenant, 1, "21.00", "-21.00", empresa=1)
    invoice(engine, tenant, 2, "21.00", "-21.00", empresa=2)
    result = run(engine, tenant)["F01"]
    assert result["estado"] == "no_probado" and result["evaluados"] == 1
    assert "sin territorio fiscal" in result["motivo"]


RULE = {
    "regla": "iva-cuota-repercutida",
    "jurisdiccion": "peninsula_baleares",
    "impuesto": "iva",
    "base_legal": "Ley 37/1992 del IVA",
    "url_oficial": "https://www.boe.es/buscar/act.php?id=BOE-A-1992-28740",
    "articulo": "Artículo 88",
    "vigente_desde": "2020-01-01",
}


def make_user(engine: Engine, tenant: str, role: str, email: str) -> str:
    with engine.begin() as conn:
        return str(
            conn.execute(
                text(
                    "INSERT INTO users (tenant_id, email, name, password_hash, role) VALUES (:t, :e, :n, 'x', :r) RETURNING id"
                ),
                {"t": tenant, "e": email, "n": role, "r": role},
            ).scalar_one()
        )


def test_solo_sentidino_verifica_y_una_regla_incompleta_no_se_verifica(
    db: tuple[Engine, str], client: TestClient, auth_headers: dict[str, str]
) -> None:
    engine, tenant = db
    headers = {**auth_headers, "X-Tenant-Id": tenant}
    admin = make_user(engine, tenant, "cliente_admin", "c@x.es")
    sentidino = make_user(engine, tenant, "sentidino_admin", "s@x.es")
    created = client.post("/bi-plus/fiscal/reglas", headers=headers, json=RULE)
    assert created.status_code == 200, created.text
    rule = created.json()
    assert rule["estado"] == "draft" and rule["version"] == 1 and rule["revisor"] is None
    url = f"/bi-plus/fiscal/reglas/{rule['id']}/verificar"
    # Un administrador del cliente no puede verificar.
    denied = client.post(url, headers=headers, json={"revisor": "Ana Asesora", "user_id": admin})
    assert denied.status_code == 422 and "Sentidiño" in denied.json()["detail"]
    ok = client.post(url, headers=headers, json={"revisor": "Ana Asesora", "user_id": sentidino})
    assert ok.status_code == 200, ok.text
    assert (
        ok.json()["estado"] == "verified"
        and ok.json()["revisor"] == "Ana Asesora"
        and ok.json()["aprobada"]
    )
    assert (
        client.post(
            url, headers=headers, json={"revisor": "Ana Asesora", "user_id": sentidino}
        ).status_code
        == 422
    )
    # Una regla sin fuente, artículo o vigencia no se puede verificar.
    incomplete = client.post(
        "/bi-plus/fiscal/reglas",
        headers=headers,
        json={"regla": "vacia", "jurisdiccion": "canarias", "impuesto": "otros"},
    ).json()
    bad = client.post(
        f"/bi-plus/fiscal/reglas/{incomplete['id']}/verificar",
        headers=headers,
        json={"revisor": "Ana", "user_id": sentidino},
    )
    assert bad.status_code == 422 and "falta" in bad.json()["detail"]
    # Una fuente que no sea https tampoco.
    http = client.post(
        "/bi-plus/fiscal/reglas",
        headers=headers,
        json={**RULE, "regla": "sin-https", "url_oficial": "http://x.es"},
    ).json()
    assert (
        client.post(
            f"/bi-plus/fiscal/reglas/{http['id']}/verificar",
            headers=headers,
            json={"revisor": "Ana", "user_id": sentidino},
        ).status_code
        == 422
    )
    # Una vigencia al revés la rechaza la propia base de datos.
    assert (
        client.post(
            "/bi-plus/fiscal/reglas",
            headers=headers,
            json={**RULE, "regla": "al-reves", "vigente_hasta": "2019-01-01"},
        ).status_code
        == 422
    )


def test_la_base_de_datos_impide_una_regla_verificada_incompleta(db: tuple[Engine, str]) -> None:
    engine, tenant = db
    with pytest.raises(IntegrityError), engine.begin() as conn:
        conn.execute(
            text(
                "INSERT INTO tax_rules (tenant_id, rule_id, version, jurisdiction, tax, status) "
                "VALUES (:t, 'x', 1, 'peninsula_baleares', 'iva', 'verified')"
            ),
            {"t": tenant},
        )


def test_nueva_version_y_matriz_por_territorio_y_vigencia(
    db: tuple[Engine, str], client: TestClient, auth_headers: dict[str, str]
) -> None:
    engine, tenant = db
    headers = {**auth_headers, "X-Tenant-Id": tenant}
    sentidino = make_user(engine, tenant, "sentidino_admin", "s@x.es")
    # Sin empresas no hay nada que evaluar.
    empty = client.get("/bi-plus/fiscal", headers=headers).json()
    assert empty["empresa"] is None
    assert {o["estado"] for o in empty["obligaciones"]} == {"pendiente"}
    company(engine, tenant)

    def matrix() -> dict[str, dict[str, Any]]:
        body = client.get("/bi-plus/fiscal", headers=headers).json()
        return {o["id"]: o for o in body["obligaciones"]}

    # Sin territorio: todo pendiente, sin fechas ni cumplimiento.
    assert {o["estado"] for o in matrix().values()} == {"pendiente"}
    settings(client, headers, "gipuzkoa")
    assert {o["estado"] for o in matrix().values()} == {"no_aplica_regla_estatal"}
    settings(client, headers, "canarias")
    assert matrix()["iva_303"]["estado"] == "no_aplica_regla_estatal"
    assert matrix()["is_200"]["estado"] == "sin_regla_verificada"
    settings(client, headers, "peninsula_baleares")
    assert matrix()["iva_303"]["estado"] == "sin_regla_verificada"
    # Una regla verificada y vigente activa el IVA, no el impuesto de sociedades.
    rule = client.post("/bi-plus/fiscal/reglas", headers=headers, json=RULE).json()
    client.post(
        f"/bi-plus/fiscal/reglas/{rule['id']}/verificar",
        headers=headers,
        json={"revisor": "Ana", "user_id": sentidino},
    )
    m = matrix()
    assert m["iva_303"]["estado"] == "aplicable" and m["iva_303"]["reglas"] == [
        "iva-cuota-repercutida v1"
    ]
    assert m["is_200"]["estado"] == "sin_regla_verificada"
    # Aun aplicable, sin declaración cargada no hay cumplimiento ni fecha límite.
    assert m["iva_303"]["cumplimiento"] is None and m["iva_303"]["fecha_limite"] is None
    assert m["iva_303"]["declaracion"] == "no_cargada"
    # Una segunda alta con el mismo identificador es la versión 2, en borrador.
    second = client.post("/bi-plus/fiscal/reglas", headers=headers, json=RULE).json()
    assert second["version"] == 2 and second["estado"] == "draft"
    # Retirar la regla la saca de la matriz.
    client.post(f"/bi-plus/fiscal/reglas/{rule['id']}/retirar", headers=headers)
    assert matrix()["iva_303"]["estado"] == "sin_regla_verificada"
    # Una regla verificada pero ya fuera de vigencia no se aplica.
    old = client.post(
        "/bi-plus/fiscal/reglas",
        headers=headers,
        json={**RULE, "regla": "caducada", "vigente_hasta": "2021-12-31"},
    ).json()
    client.post(
        f"/bi-plus/fiscal/reglas/{old['id']}/verificar",
        headers=headers,
        json={"revisor": "Ana", "user_id": sentidino},
    )
    assert matrix()["iva_303"]["estado"] == "sin_regla_verificada"
    other = client.get(
        "/bi-plus/fiscal", headers={**auth_headers, "X-Tenant-Id": str(uuid.uuid4())}
    ).json()
    assert other["reglas"] == []
