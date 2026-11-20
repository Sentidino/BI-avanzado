import datetime
import ipaddress
import ssl
import threading
from collections.abc import Iterator
from decimal import Decimal
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path

import httpx
import pytest
from cryptography import x509
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import ec
from cryptography.x509.oid import NameOID

from engine.odoo.errors import OdooError
from engine.odoo.transport import OdooTransport, RateLimiter, parse_json
from engine.odoo.urlcheck import parse_odoo_url
from tests.support.fake_odoo import fake_resolver

URL = parse_odoo_url("https://empresa.odoo.example")


def make_transport(handler, sleeps: list[float], **kwargs) -> OdooTransport:  # type: ignore[no-untyped-def]
    return OdooTransport(
        URL,
        resolver=fake_resolver,
        http_transport=httpx.MockTransport(handler),
        sleep=sleeps.append,
        requests_per_second=1000,
        **kwargs,
    )


def test_reintenta_con_espera_exponencial_y_acaba_bien() -> None:
    statuses = iter([503, 502, 200])
    sleeps: list[float] = []
    transport = make_transport(lambda request: httpx.Response(next(statuses), json={}), sleeps)
    assert transport.request("GET", "/web/version").status_code == 200
    backoffs = [s for s in sleeps if s >= 0.5]
    assert len(backoffs) == 2
    assert 0.5 <= backoffs[0] <= 0.625
    assert 1.0 <= backoffs[1] <= 1.25


def test_respeta_retry_after() -> None:
    statuses = iter([429, 200])
    sleeps: list[float] = []
    transport = make_transport(
        lambda request: httpx.Response(next(statuses), headers={"Retry-After": "7"}, json={}),
        sleeps,
    )
    transport.request("GET", "/x")
    assert max(sleeps) >= 7


def test_tras_agotar_los_reintentos_devuelve_el_ultimo_estado() -> None:
    calls = []

    def handler(request: httpx.Request) -> httpx.Response:
        calls.append(request)
        return httpx.Response(503)

    transport = make_transport(handler, [], max_retries=2)
    assert transport.request("GET", "/x").status_code == 503
    assert len(calls) == 3


def test_no_reintenta_errores_del_cliente() -> None:
    calls = []

    def handler(request: httpx.Request) -> httpx.Response:
        calls.append(request)
        return httpx.Response(401)

    assert make_transport(handler, []).request("GET", "/x").status_code == 401
    assert len(calls) == 1


@pytest.mark.parametrize(
    ("exception", "code"),
    [(httpx.ConnectError("x"), "no_responde"), (httpx.ReadTimeout("x"), "tiempo_agotado")],
)
def test_fallos_de_red_se_traducen_tras_reintentar(exception: Exception, code: str) -> None:
    calls = []

    def handler(request: httpx.Request) -> httpx.Response:
        calls.append(request)
        raise exception

    with pytest.raises(OdooError) as info:
        make_transport(handler, [], max_retries=1).request("GET", "/x")
    assert info.value.code == code
    assert len(calls) == 2


def test_no_sigue_redirecciones() -> None:
    transport = make_transport(
        lambda request: httpx.Response(302, headers={"Location": "https://169.254.169.254/"}), []
    )
    assert transport.request("GET", "/x").status_code == 302


def test_no_se_crea_si_el_host_resuelve_a_una_ip_interna() -> None:
    with pytest.raises(OdooError) as info:
        OdooTransport(URL, resolver=lambda host, port: ["10.0.0.8"])
    assert info.value.code == "url_no_permitida"


def test_limitador_separa_las_peticiones() -> None:
    now = [0.0]
    sleeps: list[float] = []

    def sleep(seconds: float) -> None:
        sleeps.append(seconds)
        now[0] += seconds

    limiter = RateLimiter(4, clock=lambda: now[0], sleep=sleep)
    for _ in range(4):
        limiter.wait()
    assert sleeps == [0.25, 0.25, 0.25]


def test_los_decimales_no_pasan_por_float() -> None:
    body = parse_json(httpx.Response(200, content=b'{"total": 1234567.89, "n": 3}'))
    assert body == {"total": Decimal("1234567.89"), "n": 3}
    assert isinstance(body["total"], Decimal)


def test_una_respuesta_html_no_es_odoo() -> None:
    with pytest.raises(OdooError) as info:
        parse_json(httpx.Response(200, text="<html>hola</html>"))
    assert info.value.code == "no_es_odoo"


# --- Conexión real por TLS con la IP fijada -------------------------------------------------


class _Handler(BaseHTTPRequestHandler):
    seen_hosts: list[str] = []  # noqa: RUF012

    def do_GET(self) -> None:
        type(self).seen_hosts.append(self.headers["Host"])
        body = b'{"version": "19.0"}'
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, *args: object) -> None:
        pass


@pytest.fixture
def tls_server(tmp_path: Path) -> Iterator[tuple[int, ssl.SSLContext]]:
    """Servidor HTTPS local con un certificado emitido para «erp.cliente.example»."""
    key = ec.generate_private_key(ec.SECP256R1())
    name = x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, "erp.cliente.example")])
    now = datetime.datetime.now(datetime.UTC)
    cert = (
        x509.CertificateBuilder()
        .subject_name(name)
        .issuer_name(name)
        .public_key(key.public_key())
        .serial_number(x509.random_serial_number())
        .not_valid_before(now - datetime.timedelta(minutes=5))
        .not_valid_after(now + datetime.timedelta(hours=1))
        .add_extension(
            x509.SubjectAlternativeName([x509.DNSName("erp.cliente.example")]), critical=False
        )
        .add_extension(x509.BasicConstraints(ca=True, path_length=None), critical=True)
        .sign(key, hashes.SHA256())
    )
    cert_file, key_file = tmp_path / "cert.pem", tmp_path / "key.pem"
    cert_file.write_bytes(cert.public_bytes(serialization.Encoding.PEM))
    key_file.write_bytes(
        key.private_bytes(
            serialization.Encoding.PEM,
            serialization.PrivateFormat.PKCS8,
            serialization.NoEncryption(),
        )
    )
    server_context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    server_context.load_cert_chain(cert_file, key_file)
    server = HTTPServer(("127.0.0.1", 0), _Handler)
    server.socket = server_context.wrap_socket(server.socket, server_side=True)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    client_context = ssl.create_default_context(cafile=str(cert_file))
    try:
        yield server.server_port, client_context
    finally:
        server.shutdown()
        thread.join()


def _loopback_transport(
    host: str, port: int, context: ssl.SSLContext, monkeypatch
) -> OdooTransport:  # type: ignore[no-untyped-def]
    # Solo en este test se admite 127.0.0.1 como «pública», para poder abrir un servidor local.
    monkeypatch.setattr(
        "engine.odoo.urlcheck.is_public_ip", lambda a: ipaddress.ip_address(a).is_loopback
    )
    return OdooTransport(
        parse_odoo_url(f"https://{host}:{port}"),
        resolver=lambda h, p: ["127.0.0.1"],
        verify=context,
        max_retries=0,
    )


def test_conecta_a_la_ip_fijada_validando_el_certificado_del_nombre(
    tls_server: tuple[int, ssl.SSLContext], monkeypatch: pytest.MonkeyPatch
) -> None:
    port, context = tls_server
    _Handler.seen_hosts.clear()
    transport = _loopback_transport("erp.cliente.example", port, context, monkeypatch)
    response = transport.request("GET", "/web/version")
    assert response.status_code == 200
    assert parse_json(response) == {"version": "19.0"}
    # El servidor ve el nombre real, aunque la conexión se abrió contra la IP.
    assert _Handler.seen_hosts == [f"erp.cliente.example:{port}"]


def test_rechaza_un_certificado_emitido_para_otro_nombre(
    tls_server: tuple[int, ssl.SSLContext], monkeypatch: pytest.MonkeyPatch
) -> None:
    port, context = tls_server
    transport = _loopback_transport("otro.cliente.example", port, context, monkeypatch)
    with pytest.raises(OdooError) as info:
        transport.request("GET", "/web/version")
    assert info.value.code == "no_responde"
