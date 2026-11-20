import pytest

from engine.odoo.errors import OdooError
from engine.odoo.urlcheck import is_public_ip, parse_odoo_url, resolve_public_address


@pytest.mark.parametrize(
    ("raw", "base"),
    [
        ("https://miempresa.odoo.com", "https://miempresa.odoo.com"),
        ("  https://MiEmpresa.odoo.com/  ", "https://miempresa.odoo.com"),
        ("miempresa.odoo.com", "https://miempresa.odoo.com"),
        ("https://erp.example.com:8443/", "https://erp.example.com:8443"),
        ("https://miempresa.odoo.com/web", "https://miempresa.odoo.com"),
        ("https://miempresa.odoo.com/odoo/", "https://miempresa.odoo.com"),
        ("https://example.com/erp/web/login", "https://example.com/erp"),
    ],
)
def test_normaliza_la_url(raw: str, base: str) -> None:
    assert parse_odoo_url(raw).base == base


@pytest.mark.parametrize(
    "raw",
    [
        "",
        "http://miempresa.odoo.com",
        "ftp://miempresa.odoo.com",
        "https://usuario:clave@miempresa.odoo.com",
        "https://miempresa.odoo.com/?redirect=1",
        "https://miempresa.odoo.com/#x",
        "https://",
        "https://host:puerto",
    ],
)
def test_rechaza_urls_mal_formadas(raw: str) -> None:
    with pytest.raises(OdooError) as info:
        parse_odoo_url(raw)
    assert info.value.code == "url_invalida"


@pytest.mark.parametrize("raw", ["https://localhost", "https://odoo.local", "https://db.internal"])
def test_rechaza_nombres_internos(raw: str) -> None:
    with pytest.raises(OdooError) as info:
        parse_odoo_url(raw)
    assert info.value.code == "url_no_permitida"


@pytest.mark.parametrize(
    "address",
    [
        "127.0.0.1",
        "10.0.0.5",
        "172.16.3.4",
        "192.168.1.10",
        "169.254.169.254",
        "100.64.0.1",
        "0.0.0.0",
        "224.0.0.1",
        "::1",
        "fe80::1",
        "fc00::1",
        "::ffff:10.0.0.1",
        "no-es-ip",
    ],
)
def test_direcciones_no_publicas(address: str) -> None:
    assert is_public_ip(address) is False


@pytest.mark.parametrize("address", ["93.184.216.34", "8.8.8.8", "2606:4700:4700::1111"])
def test_direcciones_publicas(address: str) -> None:
    assert is_public_ip(address) is True


def test_resuelve_y_prefiere_ipv4() -> None:
    url = parse_odoo_url("https://miempresa.odoo.com")
    resolver = lambda host, port: ["2606:4700:4700::1111", "93.184.216.34"]  # noqa: E731
    assert resolve_public_address(url, resolver) == "93.184.216.34"


@pytest.mark.parametrize(
    "addresses",
    [["10.0.0.5"], ["93.184.216.34", "127.0.0.1"], ["169.254.169.254"], ["::ffff:192.168.0.1"]],
)
def test_si_alguna_ip_es_interna_se_rechaza(addresses: list[str]) -> None:
    url = parse_odoo_url("https://rebinding.example.com")
    with pytest.raises(OdooError) as info:
        resolve_public_address(url, lambda host, port: addresses)
    assert info.value.code == "url_no_permitida"


def test_ip_literal_interna_se_rechaza_al_resolver() -> None:
    url = parse_odoo_url("https://192.168.1.10")
    with pytest.raises(OdooError) as info:
        resolve_public_address(url)
    assert info.value.code == "url_no_permitida"


def test_sin_resolucion_dns() -> None:
    url = parse_odoo_url("https://no-existe.example.com")
    with pytest.raises(OdooError) as info:
        resolve_public_address(url, lambda host, port: [])
    assert info.value.code == "no_responde"
