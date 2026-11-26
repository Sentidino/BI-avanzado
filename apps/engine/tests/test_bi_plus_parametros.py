"""Parámetros y reglas fiscales en dos capas (05b-4): catálogo común y ajuste del cliente."""

import uuid
from datetime import date, timedelta
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import Engine
from sqlalchemy.orm import Session

from engine.bi_plus import parametros
from engine.bi_plus.parametros import (
    CommonRule,
    CommonRuleCatalog,
    Parameter,
    ParameterCatalog,
    load_common_rules,
    load_parameters,
    resolve,
)
from tests.test_bi_plus_fiscal import company, settings

TODAY = date.today()
BASE: dict[str, Any] = {
    "id": "iva.tipo_general",
    "impuesto": "iva",
    "nombre": "IVA, tipo general",
    "valor": "21",
    "unidad": "porcentaje",
    "jurisdicciones": ["peninsula_baleares"],
    "base_legal": "Ley 37/1992 del IVA",
    "articulo": "Artículo 90.Uno",
    "url_oficial": "https://www.boe.es/buscar/act.php?id=BOE-A-1992-28740",
    "vigente_desde": "2012-09-01",
    "estado": "draft",
}
VERIFIED = {**BASE, "estado": "verified", "revisor": "Ana Asesora", "verificado": "2026-11-01"}


def use_catalog(monkeypatch: pytest.MonkeyPatch, *items: dict[str, Any]) -> None:
    catalog = ParameterCatalog.model_validate({"version": 1, "parametros": list(items)})
    monkeypatch.setattr(parametros, "load_parameters", lambda: catalog)


def value(engine: Engine, tenant: str, parameter: str, empresa: int = 1, day: date = TODAY) -> Any:
    with Session(engine) as db:
        return resolve(db, uuid.UUID(tenant), parameter, empresa, day)


VERIFIED_IDS = {
    "iva.tipo_general",
    "iva.recargo_equivalencia_general",
    "iva.recargo_equivalencia_reducido",
    "iva.recargo_equivalencia_superreducido",
}


def test_el_catalogo_comun_es_valido_y_solo_cuatro_parametros_estan_verificados() -> None:
    catalog = load_parameters()
    assert len(catalog.parametros) == 12
    for item in catalog.parametros:
        assert item.url_oficial.startswith("https://www.boe.es/buscar/act.php?id=BOE-A-")
        assert item.articulo.startswith("Artículo ")
        # Ningún parámetro estatal se aplica a un territorio foral.
        assert not {"alava", "bizkaia", "gipuzkoa", "navarra"} & set(item.jurisdicciones)
    verified = {p.id for p in catalog.parametros if p.estado == "verified"}
    # IVA general y los tres recargos: el resto sigue en borrador a propósito (ver el catálogo).
    assert verified == VERIFIED_IDS
    for item in catalog.parametros:
        if item.id in VERIFIED_IDS:
            assert item.revisor == "David Fernández Espada" and item.verificado == date(
                2026, 11, 27
            )
            assert item.vigente_desde == date(2012, 9, 1) and item.in_force(date.today())
        else:
            assert item.estado == "draft" and item.revisor is None, item.id
    # Los valores verificados, tal como los da el BOE.
    values = {p.id: p.valor for p in catalog.parametros}
    assert values["iva.tipo_general"] == "21"
    assert values["iva.recargo_equivalencia_general"] == "5.2"
    assert values["iva.recargo_equivalencia_reducido"] == "1.4"
    assert values["iva.recargo_equivalencia_superreducido"] == "0.50"
    # El tipo general del impuesto sobre sociedades no se usa como único tipo: las pymes tienen escala.
    assert next(p for p in catalog.parametros if p.id == "is.tipo_general").estado == "draft"
    assert load_common_rules().reglas == []


def test_un_parametro_verificado_exige_revisor_fechas_y_fuente_oficial() -> None:
    Parameter.model_validate(VERIFIED)
    for broken in (
        {**VERIFIED, "revisor": None},
        {**VERIFIED, "verificado": None},
        {**VERIFIED, "vigente_desde": None},
        {**BASE, "url_oficial": "https://blog.ejemplo.es/iva"},
        {**BASE, "valor": "21,0"},
        {**BASE, "id": "cliente.iva"},
        {**BASE, "vigente_hasta": "2010-01-01"},
    ):
        with pytest.raises(ValueError):
            Parameter.model_validate(broken)
    # Dos versiones del mismo parámetro no pueden estar en vigor a la vez.
    with pytest.raises(ValueError, match="solapan"):
        ParameterCatalog.model_validate(
            {
                "version": 1,
                "parametros": [BASE, {**BASE, "valor": "23", "vigente_desde": "2027-01-01"}],
            }
        )
    ParameterCatalog.model_validate(
        {
            "version": 1,
            "parametros": [
                {**BASE, "vigente_hasta": "2026-12-31"},
                {**BASE, "valor": "23", "vigente_desde": "2027-01-01"},
            ],
        }
    )
    with pytest.raises(ValueError, match="revisor"):
        CommonRule.model_validate(
            {
                "regla": "iva-303",
                "version": 1,
                "jurisdiccion": "peninsula_baleares",
                "impuesto": "iva",
                "base_legal": "Ley 37/1992",
                "articulo": "Artículo 164",
                "url_oficial": "https://www.boe.es/x",
                "estado": "verified",
            }
        )


def test_un_borrador_no_calcula_y_uno_verificado_si(
    db: tuple[Engine, str],
    client: TestClient,
    auth_headers: dict[str, str],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    engine, tenant = db
    headers = {**auth_headers, "X-Tenant-Id": tenant}
    company(engine, tenant)
    # Sin territorio no hay parámetro que valga, ni siquiera uno verificado.
    assert value(engine, tenant, "iva.tipo_general")["valor"] is None
    settings(client, headers, "peninsula_baleares")
    draft = value(engine, tenant, "iva.tipo_reducido")
    assert draft["valor"] is None and "borrador" in draft["motivo"]
    # El IVA general está verificado en el catálogo real y calcula.
    assert value(engine, tenant, "iva.tipo_general")["valor"] == "21"
    use_catalog(monkeypatch, VERIFIED)
    assert value(engine, tenant, "iva.tipo_general") == {
        "valor": "21",
        "origen": "catalogo",
        "articulo": "Artículo 90.Uno",
    }
    # Antes de su entrada en vigor no se aplica.
    assert value(engine, tenant, "iva.tipo_general", day=date(2012, 8, 31))["valor"] is None
    # Otro territorio no recibe el parámetro estatal.
    settings(client, headers, "navarra")
    assert "territorio" in value(engine, tenant, "iva.tipo_general")["motivo"]


def test_una_version_nueva_del_catalogo_se_aplica_desde_su_fecha(
    db: tuple[Engine, str],
    client: TestClient,
    auth_headers: dict[str, str],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    engine, tenant = db
    company(engine, tenant)
    settings(client, {**auth_headers, "X-Tenant-Id": tenant}, "peninsula_baleares")
    use_catalog(
        monkeypatch,
        {**VERIFIED, "vigente_hasta": "2026-12-31"},
        {**VERIFIED, "valor": "23", "vigente_desde": "2027-01-01"},
    )
    assert value(engine, tenant, "iva.tipo_general", day=date(2026, 12, 31))["valor"] == "21"
    assert value(engine, tenant, "iva.tipo_general", day=date(2027, 1, 1))["valor"] == "23"


def test_el_ajuste_manual_del_cliente_gana_y_se_puede_anular(
    db: tuple[Engine, str],
    client: TestClient,
    auth_headers: dict[str, str],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    engine, tenant = db
    headers = {**auth_headers, "X-Tenant-Id": tenant}
    company(engine, tenant)
    company(engine, tenant, 2, "Filial")
    settings(client, headers, "peninsula_baleares")
    settings(client, headers, "peninsula_baleares", empresa=2)
    use_catalog(monkeypatch, VERIFIED)
    url = "/bi-plus/fiscal/parametros/ajustes"
    body = {
        "parametro": "iva.tipo_general",
        "empresa": 1,
        "valor": "10.5",
        "vigente_desde": "2026-01-01",
        "motivo": "Régimen especial confirmado por la asesoría.",
    }
    # Sin motivo suficiente, con un parámetro inventado o con coma decimal, se rechaza.
    assert (
        client.post(url, headers=headers, json={**body, "motivo": "porque sí"}).status_code == 422
    )
    assert (
        client.post(url, headers=headers, json={**body, "parametro": "iva.otro"}).status_code == 422
    )
    assert client.post(url, headers=headers, json={**body, "valor": "10,5"}).status_code == 422
    assert client.post(url, headers=headers, json={**body, "empresa": 99}).status_code == 404
    created = client.post(url, headers=headers, json=body)
    assert created.status_code == 200 and created.json()["valor"] == "10.5"
    # Solo cambia la empresa 1; la 2 sigue con el catálogo.
    assert value(engine, tenant, "iva.tipo_general", 1) == {
        "valor": "10.5",
        "origen": "cliente",
        "ajuste_id": created.json()["id"],
    }
    assert value(engine, tenant, "iva.tipo_general", 2)["origen"] == "catalogo"
    # Antes de su fecha de inicio manda el catálogo.
    assert value(engine, tenant, "iva.tipo_general", 1, date(2025, 12, 31))["valor"] == "21"
    # No caben dos ajustes vigentes a la vez para lo mismo.
    assert client.post(url, headers=headers, json={**body, "valor": "12"}).status_code == 409
    listing = client.get("/bi-plus/fiscal/parametros?empresa=1", headers=headers).json()
    [row] = listing["parametros"]
    assert row["valor_aplicado"] == "10.5" and row["origen"] == "cliente"
    assert row["catalogo"]["valor"] == "21" and row["catalogo"]["utilizable"] is True
    assert row["ajuste"]["motivo"] == body["motivo"]
    # Anulado, vuelve el catálogo; el ajuste no se puede anular dos veces.
    cancel = f"{url}/{created.json()['id']}/anular"
    assert client.post(cancel, headers=headers, json={}).status_code == 200
    assert client.post(cancel, headers=headers, json={}).status_code == 404
    assert value(engine, tenant, "iva.tipo_general", 1)["origen"] == "catalogo"


def test_parametro_propio_del_cliente_y_ajuste_sobre_un_borrador(
    db: tuple[Engine, str], client: TestClient, auth_headers: dict[str, str]
) -> None:
    engine, tenant = db
    headers = {**auth_headers, "X-Tenant-Id": tenant}
    company(engine, tenant)
    settings(client, headers, "peninsula_baleares")
    url = "/bi-plus/fiscal/parametros/ajustes"
    custom = {
        "parametro": "cliente.prorrata_provisional",
        "valor": "82",
        "vigente_desde": "2026-01-01",
        "motivo": "Porcentaje provisional de prorrata del ejercicio.",
    }
    # Uno propio necesita nombre y unidad.
    assert client.post(url, headers=headers, json=custom).status_code == 422
    full = {**custom, "nombre": "Prorrata provisional", "unidad": "porcentaje"}
    assert client.post(url, headers=headers, json=full).status_code == 200
    assert value(engine, tenant, "cliente.prorrata_provisional")["valor"] == "82"
    # IVA general verificado calcula; el reducido, en borrador, no hasta que el cliente lo ajusta.
    listing = client.get("/bi-plus/fiscal/parametros", headers=headers).json()
    rows = {r["id"]: r for r in listing["parametros"]}
    assert listing["territorio"] == "peninsula_baleares"
    assert rows["iva.tipo_general"]["valor_aplicado"] == "21"
    assert rows["iva.tipo_general"]["origen"] == "catalogo"
    assert rows["iva.tipo_reducido"]["valor_aplicado"] is None
    assert rows["iva.tipo_reducido"]["catalogo"]["estado"] == "draft"
    assert rows["cliente.prorrata_provisional"]["origen"] == "cliente"
    assert rows["cliente.prorrata_provisional"]["catalogo"] is None
    # Un ajuste con fecha de fin deja de aplicarse al pasar.
    past = (TODAY - timedelta(days=1)).isoformat()
    closed = {
        "parametro": "iva.tipo_reducido",
        "valor": "10",
        "vigente_desde": "2020-01-01",
        "vigente_hasta": past,
        "motivo": "Valor contrastado por la asesoría hasta ayer.",
    }
    assert client.post(url, headers=headers, json=closed).status_code == 200
    assert value(engine, tenant, "iva.tipo_reducido")["valor"] is None
    assert (
        value(engine, tenant, "iva.tipo_reducido", day=TODAY - timedelta(days=5))["valor"] == "10"
    )


def test_una_regla_comun_verificada_activa_la_obligacion_en_su_territorio(
    db: tuple[Engine, str],
    client: TestClient,
    auth_headers: dict[str, str],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    engine, tenant = db
    headers = {**auth_headers, "X-Tenant-Id": tenant}
    company(engine, tenant)
    settings(client, headers, "peninsula_baleares")

    def state() -> dict[str, Any]:
        body = client.get("/bi-plus/fiscal", headers=headers).json()
        return {o["id"]: o for o in body["obligaciones"]}

    assert state()["iva_303"]["estado"] == "sin_regla_verificada"
    rule = {
        "regla": "iva-autoliquidacion",
        "version": 1,
        "jurisdiccion": "peninsula_baleares",
        "impuesto": "iva",
        "base_legal": "Ley 37/1992 del IVA",
        "articulo": "Artículo 164",
        "url_oficial": "https://www.boe.es/buscar/act.php?id=BOE-A-1992-28740",
        "vigente_desde": "2020-01-01",
        "estado": "verified",
        "revisor": "Ana Asesora",
        "verificado": "2026-11-01",
    }
    catalog = CommonRuleCatalog.model_validate({"version": 1, "reglas": [rule]})
    monkeypatch.setattr(parametros, "load_common_rules", lambda: catalog)
    iva = state()["iva_303"]
    assert iva["estado"] == "aplicable" and iva["reglas"] == ["iva-autoliquidacion v1 (común)"]
    assert state()["is_200"]["estado"] == "sin_regla_verificada"
    # En borrador, o en otro territorio, no activa nada.
    draft = CommonRuleCatalog.model_validate(
        {"version": 1, "reglas": [{**rule, "estado": "draft", "revisor": None, "verificado": None}]}
    )
    monkeypatch.setattr(parametros, "load_common_rules", lambda: draft)
    assert state()["iva_303"]["estado"] == "sin_regla_verificada"
    monkeypatch.setattr(parametros, "load_common_rules", lambda: catalog)
    settings(client, headers, "canarias")
    assert state()["is_200"]["estado"] == "sin_regla_verificada"
