"""Detector de aplicabilidad territorial y de régimen (05c): pistas, nunca conclusiones."""

import json
from datetime import date, timedelta
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import Engine

from engine.bi_plus.aplicabilidad import classify
from tests.support.crm import insert
from tests.test_bi_plus_fiscal import company, settings

URL = "/bi-plus/fiscal/aplicabilidad"
RECENT = (date.today() - timedelta(days=30)).isoformat()
OLD = (date.today() - timedelta(days=900)).isoformat()


@pytest.fixture
def base(
    db: tuple[Engine, str], client: TestClient, auth_headers: dict[str, str]
) -> tuple[Engine, str, TestClient, dict[str, str]]:
    engine, tenant = db
    company(engine, tenant)
    return engine, tenant, client, {**auth_headers, "X-Tenant-Id": tenant}


def tax(engine: Engine, tenant: str, odoo_id: int, name: str, group: str = "IVA") -> None:
    insert(
        engine, "raw.account_tax", tenant_id=tenant, odoo_id=odoo_id, name=name,
        type_tax_use="sale", tax_group_id_name=group, company_id=1,
    )  # fmt: skip


def use(engine: Engine, tenant: str, line: int, tax_id: int, day: str = RECENT) -> None:
    insert(
        engine, "raw.account_move_line", tenant_id=tenant, odoo_id=line, move_id=line,
        company_id=1, parent_state="posted", date=day, tax_ids=json.dumps([tax_id]),
    )  # fmt: skip


def detect(client: TestClient, headers: dict[str, str]) -> dict[str, Any]:
    response = client.get(URL, headers=headers, params={"empresa": 1})
    assert response.status_code == 200, response.text
    body: dict[str, Any] = response.json()
    return body


def codes(body: dict[str, Any]) -> set[str]:
    return {s["codigo"] for s in body["senales"]}


def test_clasifica_por_el_texto_sin_tildes_ni_mayusculas() -> None:
    assert classify("IGIC 7% Repercutido") == ["igic"]
    assert "intracomunitaria" in classify("IVA 21% Adquisiciones Intracomunitarias")
    assert "retencion_irpf" in classify("Retención IRPF 15%")
    assert "inversion_sujeto_pasivo" in classify("IVA 21% Inversión del sujeto pasivo")
    assert classify("Impuesto raro") == []


def test_sin_apuntes_no_hay_evidencia_y_el_sector_no_se_deduce(
    base: tuple[Engine, str, TestClient, dict[str, str]],
) -> None:
    _, _, client, headers = base
    body = detect(client, headers)
    assert codes(body) == {"sin_evidencia"}
    assert body["sector"]["estado"] == "no_evaluable"
    assert "CNAE" in body["sector"]["motivo"]


def test_igic_en_una_empresa_peninsular_es_una_incoherencia_con_su_evidencia(
    base: tuple[Engine, str, TestClient, dict[str, str]],
) -> None:
    engine, tenant, client, headers = base
    settings(client, headers, "peninsula_baleares")
    tax(engine, tenant, 5, "IGIC 7% Repercutido")
    use(engine, tenant, 1, 5)
    body = detect(client, headers)
    assert "territorio_incoherente" in codes(body)
    signal = next(s for s in body["senales"] if s["codigo"] == "territorio_incoherente")
    assert signal["nivel"] == "alto" and "IGIC 7% Repercutido" in signal["evidencia"][0]
    assert "sin_tratamiento_igic" in codes(body)


def test_el_mismo_igic_en_canarias_es_coherente(
    base: tuple[Engine, str, TestClient, dict[str, str]],
) -> None:
    engine, tenant, client, headers = base
    settings(client, headers, "canarias")
    tax(engine, tenant, 5, "IGIC 7% Repercutido")
    use(engine, tenant, 1, 5)
    body = detect(client, headers)
    assert "territorio_incoherente" not in codes(body)
    assert "sin_tratamiento_igic" not in codes(body)


def test_iva_en_canarias_sin_igic_y_ceuta_sin_ipsi_se_avisa(
    base: tuple[Engine, str, TestClient, dict[str, str]],
) -> None:
    engine, tenant, client, headers = base
    tax(engine, tenant, 1, "IVA 21% Repercutido")
    use(engine, tenant, 1, 1)
    settings(client, headers, "canarias")
    assert "territorio_incoherente" in codes(detect(client, headers))
    settings(client, headers, "ceuta_melilla", since="2001-01-01")
    assert "territorio_incoherente" in codes(detect(client, headers))
    settings(client, headers, "peninsula_baleares", since="2002-01-01")
    assert "territorio_incoherente" not in codes(detect(client, headers))


def test_sin_territorio_enseña_la_evidencia_pero_no_decide(
    base: tuple[Engine, str, TestClient, dict[str, str]],
) -> None:
    engine, tenant, client, headers = base
    tax(engine, tenant, 1, "IVA 21% Repercutido")
    use(engine, tenant, 1, 1)
    body = detect(client, headers)
    assert body["territorio"] is None
    assert codes(body) == {"territorio_sin_indicar"}
    assert body["impuestos"][0]["lineas"] == 1


def test_intracomunitaria_retencion_y_recargo_sugieren_revisar(
    base: tuple[Engine, str, TestClient, dict[str, str]],
) -> None:
    engine, tenant, client, headers = base
    settings(client, headers, "peninsula_baleares")
    tax(engine, tenant, 2, "IVA 21% Adquisiciones Intracomunitarias", "IVA")
    tax(engine, tenant, 3, "Retención IRPF 15%", "Retenciones")
    tax(engine, tenant, 4, "IVA 21% + Recargo de equivalencia 5,2%")
    for line, tax_id in ((1, 2), (2, 3), (3, 4)):
        use(engine, tenant, line, tax_id)
    found = codes(detect(client, headers))
    assert {"obligacion_intracomunitaria", "obligacion_retencion_irpf"} <= found
    assert "sin_tratamiento_recargo_equivalencia" in found


def test_los_apuntes_de_hace_mas_de_dos_años_no_cuentan(
    base: tuple[Engine, str, TestClient, dict[str, str]],
) -> None:
    engine, tenant, client, headers = base
    settings(client, headers, "peninsula_baleares")
    tax(engine, tenant, 5, "IGIC 7% Repercutido")
    use(engine, tenant, 1, 5, day=OLD)
    assert codes(detect(client, headers)) == {"sin_evidencia"}


def test_empresa_inexistente_y_sin_empresas(
    db: tuple[Engine, str], client: TestClient, auth_headers: dict[str, str]
) -> None:
    _, tenant = db
    headers = {**auth_headers, "X-Tenant-Id": tenant}
    empty = client.get(URL, headers=headers)
    assert empty.status_code == 200 and empty.json()["empresa"] is None
    company(db[0], tenant)
    assert client.get(URL, headers=headers, params={"empresa": 99}).status_code == 404
