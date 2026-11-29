"""Mide lo que tarda el motor en servir cada pantalla de BI+ sobre la base de volumen.

Arranca el motor con `DATABASE_URL` apuntando a `sentidino_vol` y, desde `apps/engine`:

    ENGINE_URL=http://127.0.0.1:8013 ENGINE_SHARED_SECRET=… \
        uv run python -m scripts.volumen.medir_bi_plus 3
"""

import os
import sys
import time
import uuid

import httpx
from sqlalchemy import create_engine, text

ENDPOINTS: list[tuple[str, str, str]] = [
    ("POST", "/bi-plus/ejecuciones", "Ejecutar todos los controles"),
    ("GET", "/bi-plus/ejecuciones/ultima", "Centro de auditoría"),
    ("GET", "/bi-plus/hallazgos", "Hallazgos"),
    ("GET", "/bi-plus/diagnostico", "Diagnóstico de negocio"),
    ("GET", "/bi-plus/diagnostico/margen", "Puente de margen"),
    ("GET", "/bi-plus/situacion", "Situación de la empresa"),
    ("GET", "/bi-plus/recomendaciones", "Mejoras y recomendaciones"),
    ("GET", "/bi-plus/fiscal", "Fiscalidad"),
    ("GET", "/bi-plus/plan", "Plan de mejora"),
]


def main() -> None:
    base = os.environ["ENGINE_URL"]
    secret = os.environ["ENGINE_SHARED_SECRET"]
    url = os.environ["DATABASE_URL"]
    if "sentidino_vol" not in url.rsplit("/", 1)[-1]:
        raise SystemExit("DATABASE_URL debe apuntar a la base de volumen (sentidino_vol…).")
    with create_engine(url).connect() as conn:
        tenant = conn.execute(text("SELECT id FROM tenants LIMIT 1")).scalar_one()
    headers = {"X-Engine-Secret": secret, "X-Tenant-Id": str(uuid.UUID(str(tenant)))}
    rounds = int(sys.argv[1]) if len(sys.argv) > 1 else 3
    with httpx.Client(base_url=base, headers=headers, timeout=300) as client:
        for method, path, name in ENDPOINTS:
            times: list[float] = []
            status = 0
            for _ in range(rounds):
                started = time.perf_counter()
                response = client.request(method, path, json={} if method == "POST" else None)
                times.append((time.perf_counter() - started) * 1000)
                status = response.status_code
            print(
                f"{name:34s} {status}  primera {times[0]:8.0f} ms   mejor después "
                f"{min(times[1:] or times):8.0f} ms"
            )


if __name__ == "__main__":
    main()
