"""Transporte HTTP hacia Odoo: IP fijada, tiempo de espera, reintentos y límite de peticiones."""

import json
import random
import ssl
import threading
import time
from collections.abc import Callable
from decimal import Decimal
from typing import Any

import httpx

from engine.odoo import errors
from engine.odoo.urlcheck import OdooUrl, Resolver, resolve_public_address, system_resolver

USER_AGENT = "sentidino-bi/0.1 (+https://sentidino.es)"
RETRY_STATUSES = frozenset({429, 502, 503, 504})
MAX_RESPONSE_BYTES = 64 * 1024 * 1024


class RateLimiter:
    """Separa las peticiones para no superar un máximo por segundo."""

    def __init__(
        self,
        per_second: float,
        clock: Callable[[], float] = time.monotonic,
        sleep: Callable[[float], None] = time.sleep,
    ) -> None:
        self._interval = 1.0 / per_second if per_second > 0 else 0.0
        self._clock = clock
        self._sleep = sleep
        self._next = 0.0
        self._lock = threading.Lock()

    def wait(self) -> None:
        if self._interval == 0.0:
            return
        with self._lock:
            now = self._clock()
            delay = self._next - now
            self._next = max(now, self._next) + self._interval
        if delay > 0:
            self._sleep(delay)


class OdooTransport:
    """Envía peticiones JSON a un Odoo ya validado contra SSRF."""

    def __init__(
        self,
        url: OdooUrl,
        *,
        timeout: float = 30.0,
        max_retries: int = 3,
        requests_per_second: float = 5.0,
        resolver: Resolver = system_resolver,
        verify: ssl.SSLContext | bool = True,
        http_transport: httpx.BaseTransport | None = None,
        sleep: Callable[[float], None] = time.sleep,
    ) -> None:
        self.url = url
        self._max_retries = max_retries
        self._sleep = sleep
        self._limiter = RateLimiter(requests_per_second, sleep=sleep)
        # La IP se resuelve y valida una sola vez; todas las peticiones van a esa IP.
        self._address = resolve_public_address(url, resolver)
        host = f"[{self._address}]" if ":" in self._address else self._address
        netloc = host if url.port == 443 else f"{host}:{url.port}"
        self._pinned_base = f"https://{netloc}{url.path}"
        self._host_header = url.host if url.port == 443 else f"{url.host}:{url.port}"
        self._client = httpx.Client(
            timeout=httpx.Timeout(timeout, connect=min(timeout, 10.0)),
            follow_redirects=False,  # una redirección podría sacar la petición del host validado
            verify=verify,
            transport=http_transport,
            trust_env=False,
            headers={"User-Agent": USER_AGENT, "Accept": "application/json"},
        )

    def close(self) -> None:
        self._client.close()

    def request(
        self,
        method: str,
        path: str,
        *,
        json_body: Any = None,
        headers: dict[str, str] | None = None,
    ) -> httpx.Response:
        """Hace la petición con reintentos. Devuelve la respuesta sin interpretar el estado."""
        attempt = 0
        while True:
            self._limiter.wait()
            try:
                response = self._client.request(
                    method,
                    f"{self._pinned_base}{path}",
                    json=json_body,
                    headers={**(headers or {}), "Host": self._host_header},
                    # El certificado se valida contra el nombre real, no contra la IP.
                    extensions={"sni_hostname": self.url.host},
                )
            except httpx.TimeoutException as exc:
                failure: errors.OdooError = errors.timeout()
                cause: Exception = exc
            except httpx.HTTPError as exc:
                failure = errors.unreachable()
                cause = exc
            else:
                if response.status_code not in RETRY_STATUSES or attempt >= self._max_retries:
                    return response
                self._backoff(attempt, response.headers.get("Retry-After"))
                attempt += 1
                continue
            if attempt >= self._max_retries:
                raise failure from cause
            self._backoff(attempt, None)
            attempt += 1

    def _backoff(self, attempt: int, retry_after: str | None) -> None:
        """Espera exponencial con variación aleatoria: 0,5 s, 1 s, 2 s… hasta 30 s."""
        delay = min(30.0, 0.5 * (2**attempt))
        if retry_after and retry_after.isdigit():
            delay = min(30.0, max(delay, float(retry_after)))
        self._sleep(delay + random.uniform(0, delay / 4))  # noqa: S311 - no es criptográfico


def parse_json(response: httpx.Response) -> Any:
    """Interpreta el cuerpo como JSON. Los decimales se leen como Decimal, nunca como float."""
    if len(response.content) > MAX_RESPONSE_BYTES:
        raise errors.server_error(response.status_code, "La respuesta es demasiado grande.")
    try:
        return json.loads(response.content, parse_float=Decimal)
    except (ValueError, UnicodeDecodeError) as exc:
        raise errors.not_odoo() from exc
