"""Validación de la URL de Odoo para evitar SSRF.

Solo se aceptan URLs https hacia direcciones públicas. La dirección IP validada se fija
para toda la conexión (ver transport.py), de modo que un cambio posterior del DNS no
pueda redirigir las peticiones a una red interna.
"""

import ipaddress
import socket
from collections.abc import Callable
from dataclasses import dataclass
from urllib.parse import urlsplit

from engine.odoo import errors

Resolver = Callable[[str, int], list[str]]

MAX_URL_LENGTH = 2000


@dataclass(frozen=True)
class OdooUrl:
    """URL base normalizada: https://host[:puerto][/prefijo], sin barra final."""

    base: str
    host: str
    port: int
    path: str


def parse_odoo_url(raw: str) -> OdooUrl:
    """Comprueba el formato. No resuelve DNS."""
    value = raw.strip()
    if not value or len(value) > MAX_URL_LENGTH:
        raise errors.invalid_url("está vacía o es demasiado larga.")
    if "://" not in value:
        value = f"https://{value}"
    try:
        parts = urlsplit(value)
        port = parts.port
    except ValueError as exc:
        raise errors.invalid_url("no se puede interpretar.") from exc
    if parts.scheme != "https":
        raise errors.invalid_url("debe empezar por https://.")
    if parts.username or parts.password:
        raise errors.invalid_url("no debe incluir usuario ni contraseña.")
    if parts.query or parts.fragment:
        raise errors.invalid_url("no debe incluir parámetros.")
    host = (parts.hostname or "").rstrip(".").lower()
    if not host:
        raise errors.invalid_url("falta el nombre del servidor.")
    if host == "localhost" or host.endswith((".localhost", ".local", ".internal")):
        raise errors.forbidden_url()

    # El usuario suele pegar la dirección del navegador: se quitan /web, /odoo y similares.
    path = parts.path.rstrip("/")
    for suffix in ("/web", "/odoo", "/web/login"):
        if path.endswith(suffix):
            path = path[: -len(suffix)]
    port = port or 443
    netloc = host if port == 443 else f"{host}:{port}"
    return OdooUrl(base=f"https://{netloc}{path}", host=host, port=port, path=path)


def is_public_ip(address: str) -> bool:
    try:
        ip = ipaddress.ip_address(address)
    except ValueError:
        return False
    if isinstance(ip, ipaddress.IPv6Address) and ip.ipv4_mapped is not None:
        ip = ip.ipv4_mapped
    # is_global excluye redes privadas, loopback, enlace local (169.254.0.0/16, metadatos de
    # nube), CGNAT, multidifusión y rangos reservados.
    return ip.is_global and not ip.is_multicast


def system_resolver(host: str, port: int) -> list[str]:
    try:
        infos = socket.getaddrinfo(host, port, type=socket.SOCK_STREAM)
    except (socket.gaierror, UnicodeError) as exc:
        raise errors.unreachable() from exc
    return [str(info[4][0]) for info in infos]


def resolve_public_address(url: OdooUrl, resolver: Resolver = system_resolver) -> str:
    """Devuelve una IP pública del servidor, o falla si alguna de sus IP no lo es."""
    addresses = resolver(url.host, url.port)
    if not addresses:
        raise errors.unreachable()
    # Si el nombre resuelve a varias direcciones, todas deben ser públicas.
    if not all(is_public_ip(address) for address in addresses):
        raise errors.forbidden_url()
    ipv4 = [address for address in addresses if ":" not in address]
    return ipv4[0] if ipv4 else addresses[0]
