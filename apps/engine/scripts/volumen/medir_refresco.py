"""Mide el refresco de cada vista del modelo analítico, que es lo que repite cada sincronización.

    VOLUME_DATABASE_URL=postgresql+psycopg://postgres@localhost:5433/sentidino_vol \
        uv run python -m scripts.volumen.medir_refresco
"""

import os
import time

from sqlalchemy import create_engine, text

from engine.sync.mart import MART_VIEWS


def main() -> None:
    url = os.environ["VOLUME_DATABASE_URL"]
    if not url.rsplit("/", 1)[-1].startswith("sentidino_vol"):
        raise SystemExit("VOLUME_DATABASE_URL debe apuntar a la base de volumen (sentidino_vol…).")
    engine = create_engine(url)
    total = 0.0
    for name in MART_VIEWS:
        with engine.begin() as conn:
            started = time.perf_counter()
            conn.execute(text(f"REFRESH MATERIALIZED VIEW mart.{name}"))
            took = time.perf_counter() - started
        total += took
        print(f"{name:26s} {took:8.2f} s")
    print(f"{'TOTAL':26s} {total:8.2f} s")


if __name__ == "__main__":
    main()
