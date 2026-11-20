"""Los dos adaptadores deben comportarse igual a través de la interfaz común."""

from collections.abc import Callable
from decimal import Decimal

import pytest

from engine.odoo.client import Json2Client, JsonRpcClient, OdooVersion
from engine.odoo.errors import OdooError
from engine.odoo.inspect import inspect_connection
from tests.support.fake_odoo import API_KEY, FakeOdoo

Servers = Callable[..., FakeOdoo]


@pytest.fixture(params=["json2", "jsonrpc"])
def server(request: pytest.FixtureRequest) -> Servers:
    """Fábrica de Odoo simulado, una vez por cada API."""
    return FakeOdoo if request.param == "json2" else FakeOdoo.v17


def test_elige_el_adaptador_por_la_version() -> None:
    assert isinstance(FakeOdoo().client(), Json2Client)
    assert isinstance(FakeOdoo.v17().client(), JsonRpcClient)
    saas = FakeOdoo(version="saas~19.2", version_info=["saas~19", 2, 0, "final", 0, ""])
    assert isinstance(saas.client(), Json2Client)
    assert saas.client().version == OdooVersion("saas~19.2", 19)
    v20 = FakeOdoo(version="20.0", version_info=[20, 0, 0, "final", 0, ""])
    assert isinstance(v20.client(), Json2Client)


def test_authenticate_devuelve_el_usuario(server: Servers) -> None:
    assert server().client().authenticate() == 7


def test_search_read_search_count_y_fields_get(server: Servers) -> None:
    client = server().client()
    rows = client.search_read("res.partner", [("id", ">", 5)], ["name"], order="id")
    assert rows == [{"id": 6, "name": "Cliente 6"}, {"id": 7, "name": "Cliente 7"}]
    assert client.search_count("res.partner", []) == 7
    assert client.fields_get("res.partner")["name"]["type"] == "char"


def test_read_group_devuelve_las_claves_pedidas_y_decimales(server: Servers) -> None:
    rows = (
        server()
        .client()
        .read_group("account.move.line", [], ["account_id"], ["debit:sum", "credit:sum"])
    )
    by_account = {row["account_id"][0]: row for row in rows}
    assert set(by_account[10]) == {"account_id", "debit:sum", "credit:sum"}
    # 100,10 + 0,20: como float no daría exactamente 100,30.
    assert by_account[10]["debit:sum"] == Decimal("100.3")
    assert isinstance(by_account[10]["debit:sum"], Decimal)
    assert by_account[20]["credit:sum"] == Decimal("100.3")


def test_la_paginacion_recorre_todo_sin_repetir(server: Servers) -> None:
    client = server().client()
    pages = list(client.iter_search_read("res.partner", [], ["name"], page_size=3))
    assert [len(page) for page in pages] == [3, 3, 1]
    assert [row["id"] for page in pages for row in page] == [1, 2, 3, 4, 5, 6, 7]


def test_solo_se_permiten_metodos_de_lectura(server: Servers) -> None:
    fake = server()
    client = fake.client()
    sent = len(fake.requests)
    for method in ("write", "create", "unlink", "action_post", "button_draft"):
        with pytest.raises(PermissionError):
            client.call("account.move", method, ids=[1])
    assert len(fake.requests) == sent, "no debe salir ninguna petición de escritura"


@pytest.mark.parametrize(
    ("kwargs", "code"),
    [
        ({"api_key": "clave-mala"}, "credenciales"),
        ({"database": "otra"}, "base_de_datos"),
    ],
)
def test_errores_de_acceso(server: Servers, kwargs: dict[str, str], code: str) -> None:
    with pytest.raises(OdooError) as info:
        server().client(**kwargs).authenticate()
    assert info.value.code == code
    assert info.value.hint


def test_json2_avisa_si_la_clave_es_de_otro_usuario() -> None:
    with pytest.raises(OdooError) as info:
        FakeOdoo().client(login="otro@example.com").authenticate()
    assert info.value.code == "usuario_no_coincide"
    assert "bi@example.com" in info.value.hint


def test_permiso_denegado_y_modelo_inexistente(server: Servers) -> None:
    client = server(denied_models={"account.move"}).client()
    with pytest.raises(OdooError) as denied:
        client.search_read("account.move", [], ["id"])
    assert denied.value.code == "permisos"
    with pytest.raises(OdooError) as missing:
        client.search_read("purchase.order", [], ["id"])
    assert missing.value.code == "modelo_no_existe"


def test_plan_sin_api(server: Servers) -> None:
    with pytest.raises(OdooError) as info:
        server(api_blocked=True).client().authenticate()
    assert info.value.code == "api_no_disponible"
    assert "Custom" in info.value.hint


def test_los_errores_no_contienen_la_clave_ni_trazas(server: Servers) -> None:
    client = server().client()
    for model in ("purchase.order", "modelo.inventado"):
        with pytest.raises(OdooError) as info:
            client.search_read(model, [], ["id"])
        text = f"{info.value.message} {info.value.hint} {info.value!r}"
        assert API_KEY not in text
        assert "Traceback" not in text


def test_resumen_de_la_conexion(server: Servers) -> None:
    fake = server(denied_models={"account.journal"})
    summary = inspect_connection(fake.client())
    assert summary.api == fake.client().api
    assert summary.version == fake.version
    assert (summary.user_id, summary.user_login) == (7, "bi@example.com")
    assert [c.name for c in summary.companies] == ["Empresa Demo", "Filial Lisboa"]
    assert summary.currency == "EUR"
    assert summary.modules == {
        "account": True,
        "sale": True,
        "purchase": False,
        "stock": False,
        "crm": True,
        "analytic": True,
    }
    # Solo se reclaman permisos de módulos instalados.
    assert summary.missing_permissions == ["account.journal"]
    assert API_KEY not in repr(summary.to_dict())


def test_el_resumen_avisa_de_la_caducidad_solo_en_json2() -> None:
    assert any("tres meses" in w for w in inspect_connection(FakeOdoo().client()).warnings)
    assert not any("tres meses" in w for w in inspect_connection(FakeOdoo.v17().client()).warnings)


def test_la_clave_viaja_solo_donde_debe() -> None:
    fake = FakeOdoo()
    fake.client().authenticate()
    version_request = next(r for r in fake.requests if r.url.path == "/web/version")
    assert "authorization" not in version_request.headers
    for request in fake.requests:
        assert API_KEY not in str(request.url)
        assert request.headers["host"] == "empresa.odoo.example"
