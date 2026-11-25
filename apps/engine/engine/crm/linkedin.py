"""Generador de LinkedIn: revisión de lo que se va a enviar a Claude.

El generador solo recibe temas generalizados y material aprobado. Antes de enviar nada, se busca
en los textos el nombre de cualquier cliente, empresa prospectada o contacto del CRM: si aparece,
la interfaz pide generalizarlo. Lo mismo se hace con los borradores que devuelve Claude.
"""

import re
import unicodedata
import uuid
from typing import Any

from sqlalchemy import text
from sqlalchemy.orm import Session

from engine.db import limit_statement_time

# Formas jurídicas que no ayudan a reconocer una empresa: se quitan antes de buscar.
LEGAL = re.compile(r"\b(s\.?\s?l\.?\s?u?\.?|s\.?\s?a\.?\s?u?\.?|s\.?\s?coop\.?|c\.?\s?b\.?)$")
MIN_LENGTH = 4


def normalize(value: str) -> str:
    """Minúsculas, sin tildes ni signos, espacios simples."""
    plain = unicodedata.normalize("NFKD", value).encode("ascii", "ignore").decode()
    plain = re.sub(r"[^a-z0-9]+", " ", plain.lower())
    return re.sub(r"\s+", " ", plain).strip()


def _names(db: Session, tenant: uuid.UUID) -> dict[str, tuple[str, str]]:
    """Nombre normalizado -> (nombre original, tipo)."""
    rows = db.execute(
        text(
            "SELECT nombre, 'cliente' FROM mart.dim_cliente WHERE tenant_id = :t "
            "UNION SELECT partner_name, 'empresa del CRM' FROM raw.crm_lead "
            "  WHERE tenant_id = :t AND partner_name IS NOT NULL "
            "UNION SELECT contact_name, 'contacto del CRM' FROM raw.crm_lead "
            "  WHERE tenant_id = :t AND contact_name IS NOT NULL"
        ),
        {"t": tenant},
    ).all()
    found: dict[str, tuple[str, str]] = {}
    for name, kind in rows:
        if not name:
            continue
        key = LEGAL.sub("", normalize(name)).strip()
        if len(key) >= MIN_LENGTH:
            found.setdefault(key, (str(name), str(kind)))
    return found


def screen(db: Session, tenant: uuid.UUID, texts: dict[str, str]) -> list[dict[str, Any]]:
    """Nombres del CRM que aparecen en cada campo. Lista vacía si no hay ninguno."""
    limit_statement_time(db)
    names = _names(db, tenant)
    hits = []
    for field, value in texts.items():
        haystack = f" {normalize(value)} "
        for key, (original, kind) in names.items():
            if f" {key} " in haystack:
                hits.append({"campo": field, "termino": original, "tipo": kind})
    return hits
