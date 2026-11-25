"""Plan de mejora de Sentidiño BI+ (fase 04b): cuantificación, cartera y ciclo de vida."""

from decimal import Decimal
from typing import Any

from fastapi.testclient import TestClient
from sqlalchemy import Engine, text

from engine.bi_plus.plan import portfolio, quantify

D = Decimal

BASE = {
    "titulo": "Renegociar el proveedor principal",
    "problema": "El coste unitario de la materia prima ha subido un 8 %.",
    "acciones": "Pedir oferta a dos alternativas y renegociar el contrato marco.",
    "beneficio_bruto_anual": "60000",
    "coste_inicial": "15000",
    "mes_inicio_efecto": 7,
}


def test_ejemplo_de_la_especificacion() -> None:
    q = quantify(D(60000), D(15000), D(0), 7)
    assert q["meses_efecto_primer_anio"] == "6"
    assert q["bruto_primer_anio"] == "30000.00"
    assert q["neto_primer_anio"] == "15000.00"
    # El coste inicial es único: no resta del beneficio anualizado.
    assert q["neto_anualizado"] == "60000.00"


def test_coste_recurrente_prorrateado_y_anualizado() -> None:
    q = quantify(D(12000), D(1000), D(2400), 10)  # 3 meses de efecto
    assert q["bruto_primer_anio"] == "3000.00"
    assert q["coste_primer_anio"] == "1600.00"
    assert q["neto_primer_anio"] == "1400.00"
    assert q["neto_anualizado"] == "9600.00"


def action(
    id: int, state: str, net_first: str, group: str | None, verified: str | None = None
) -> dict[str, Any]:
    return {
        "id": id,
        "titulo": f"A{id}",
        "estado": state,
        "grupo_solape": group,
        "coste_inicial": "100.00",
        "resultado_verificado": verified,
        "cuantificacion": {
            "bruto_primer_anio": net_first,
            "neto_primer_anio": net_first,
            "neto_anualizado": net_first,
        },
    }


def test_cartera_no_suma_acciones_que_comparten_base() -> None:
    actions = [
        action(1, "propuesta", "1000.00", "proveedor-a"),
        action(2, "en_curso", "1500.00", "proveedor-a"),  # gana: mayor neto
        action(3, "aprobada", "400.00", None),
        action(4, "descartada", "9999.00", None),  # no cuenta
        action(5, "verificada", "0.00", "ahorro-x", verified="700.00"),
        action(6, "verificada", "0.00", "ahorro-x", verified="500.00"),  # solapa con la 5
    ]
    cartera = portfolio(actions)
    expected = cartera["previsto"]
    assert expected["acciones"] == 3 and expected["sumadas"] == 2
    assert expected["neto_primer_anio"] == "1900.00"  # 1500 + 400, nunca 1000 + 1500 + 400
    assert [x["id"] for x in expected["no_sumadas_por_solape"]] == [1]
    realized = cartera["realizado"]
    assert realized["acciones"] == 2 and realized["resultado_verificado"] == "700.00"
    assert [x["id"] for x in realized["no_sumadas_por_solape"]] == [6]
    assert "no se mezclan" in cartera["politica"]


def test_ciclo_de_vida_y_verificacion(
    db: tuple[Engine, str], client: TestClient, auth_headers: dict[str, str]
) -> None:
    _, tenant = db
    headers = {**auth_headers, "X-Tenant-Id": tenant}
    created = client.post("/bi-plus/plan", headers=headers, json=BASE)
    assert created.status_code == 200, created.text
    body = created.json()
    assert (
        body["estado"] == "propuesta" and body["cuantificacion"]["neto_primer_anio"] == "15000.00"
    )
    aid, revision = body["id"], body["revision"]

    def move(state: str, **extra: Any) -> Any:
        nonlocal revision
        response = client.post(
            f"/bi-plus/plan/{aid}/estado",
            headers=headers,
            json={"estado": state, "revision": revision, **extra},
        )
        if response.status_code == 200:
            revision = response.json()["revision"]
        return response

    assert move("completada").status_code == 422  # no se salta etapas
    for state in ("aprobada", "en_curso", "completada"):
        assert move(state).status_code == 200
    # Verificar exige el resultado medido y su fecha.
    assert move("verificada").status_code == 422
    done = move("verificada", resultado_verificado="12000.50", fecha_verificacion="2026-12-31")
    assert done.status_code == 200, done.text
    assert done.json()["resultado_verificado"] == "12000.50" and done.json()["transiciones"] == []
    cartera = client.get("/bi-plus/plan", headers=headers).json()["cartera"]
    assert cartera["realizado"]["resultado_verificado"] == "12000.50"
    assert cartera["previsto"]["acciones"] == 0  # lo verificado no cuenta como previsto
    # Una verificada ya no se edita.
    edit = client.put(f"/bi-plus/plan/{aid}", headers=headers, json={**BASE, "revision": revision})
    assert edit.status_code == 422


def test_edicion_conflicto_y_validaciones(
    db: tuple[Engine, str], client: TestClient, auth_headers: dict[str, str]
) -> None:
    engine, tenant = db
    headers = {**auth_headers, "X-Tenant-Id": tenant}
    first = client.post("/bi-plus/plan", headers=headers, json=BASE).json()
    ok = client.put(
        f"/bi-plus/plan/{first['id']}",
        headers=headers,
        json={
            **BASE,
            "titulo": "Otro título",
            "grupo_solape": "  Proveedor-A ",
            "revision": first["revision"],
        },
    )
    assert ok.status_code == 200 and ok.json()["titulo"] == "Otro título"
    assert ok.json()["grupo_solape"] == "proveedor-a"  # normalizado
    stale = client.put(
        f"/bi-plus/plan/{first['id']}",
        headers=headers,
        json={**BASE, "revision": first["revision"]},
    )
    assert stale.status_code == 409
    for bad in (
        {"beneficio_bruto_anual": "-5"},
        {"beneficio_bruto_anual": "1e3"},
        {"coste_inicial": "10.123"},
        {"mes_inicio_efecto": 13},
        {"prioridad": "urgente"},
        {"titulo": "ab"},
    ):
        assert (
            client.post("/bi-plus/plan", headers=headers, json={**BASE, **bad}).status_code == 422
        ), bad
    # Responsable ajeno al cliente y hallazgo inexistente: rechazados.
    import uuid

    assert (
        client.post(
            "/bi-plus/plan", headers=headers, json={**BASE, "responsable_id": str(uuid.uuid4())}
        ).status_code
        == 422
    )
    assert (
        client.post("/bi-plus/plan", headers=headers, json={**BASE, "hallazgo_id": 999}).status_code
        == 422
    )
    with engine.begin() as conn:
        user = str(
            conn.execute(
                text(
                    "INSERT INTO users (tenant_id, email, name, password_hash, role) "
                    "VALUES (:t, 'p@x.es', 'Pilar', 'x', 'cliente_admin') RETURNING id"
                ),
                {"t": tenant},
            ).scalar_one()
        )
    owned = client.post(
        "/bi-plus/plan",
        headers=headers,
        json={**BASE, "responsable_id": user, "vence": "2026-12-31"},
    )
    assert owned.status_code == 200 and owned.json()["responsable"] == "Pilar"
    assert client.get("/bi-plus/plan/9999", headers=headers).status_code == 404
    other = client.get("/bi-plus/plan", headers={**auth_headers, "X-Tenant-Id": str(uuid.uuid4())})
    assert other.json()["acciones"] == []
