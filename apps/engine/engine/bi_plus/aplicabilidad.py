"""Detector de aplicabilidad territorial y de régimen (05c).

Contrasta lo que el cliente declaró en su perfil fiscal (territorio) con lo que los datos de Odoo
muestran: qué impuestos se aplican de verdad en los apuntes publicados de la empresa. Sirve para
avisar de incoherencias y de ramas que el perfil no recoge (un IGIC en una empresa «peninsular»,
una operación intracomunitaria sin modelo 349, un recargo de equivalencia).

Reglas de honestidad:

- **Es una pista, nunca una conclusión.** El nombre de un impuesto en Odoo lo pone la
  localización o el cliente: se clasifica por palabras del nombre, se enseña el impuesto concreto y
  la decisión es de una persona. Nada cambia el perfil ni se aplica sin que el cliente lo indique.
- **No inventa territorio.** Sin perfil, solo se enseña la evidencia y se pide indicarlo.
- **El sector no se deduce.** Odoo no trae la actividad (CNAE) de la empresa y no se adivina con
  nombres de cuentas: queda «no evaluable» hasta que el cliente la indique.
- Solo lectura: no escribe en Odoo ni en el perfil fiscal.
"""

import unicodedata
import uuid
from datetime import date, timedelta
from typing import Any

from sqlalchemy import text
from sqlalchemy.orm import Session

from engine.bi_plus import fiscal
from engine.bi_plus.errors import NotFound

WINDOW_DAYS = 730  # dos años de apuntes publicados
# Clase de impuesto → palabras que, en el nombre o la etiqueta del impuesto de Odoo, la sugieren.
# Se comparan sin tildes ni mayúsculas.
KINDS: dict[str, tuple[str, ...]] = {
    "igic": ("igic",),
    "ipsi": ("ipsi",),
    "recargo_equivalencia": ("recargo", "equivalencia"),
    "intracomunitaria": ("intracomunitari", "intra-comunitari"),
    "inversion_sujeto_pasivo": ("inversion del sujeto", "inversion sujeto"),
    "exportacion": ("exportacion",),
    "exento": ("exent",),
    "retencion_irpf": ("retencion", "irpf"),
    "alquiler": ("alquiler", "arrendamiento"),
    "iva": ("iva",),
}
LABELS = {
    "igic": "IGIC (Canarias)",
    "ipsi": "IPSI (Ceuta y Melilla)",
    "recargo_equivalencia": "Recargo de equivalencia",
    "intracomunitaria": "Operaciones intracomunitarias",
    "inversion_sujeto_pasivo": "Inversión del sujeto pasivo",
    "exportacion": "Exportaciones",
    "exento": "Operaciones exentas",
    "retencion_irpf": "Retenciones de IRPF",
    "alquiler": "Alquileres con retención",
    "iva": "IVA",
}
# Obligaciones que cada clase de impuesto sugiere revisar (ids de fiscal.OBLIGATIONS).
SUGGESTS = {
    "intracomunitaria": ("iva_349",),
    "retencion_irpf": ("ret_111",),
    "alquiler": ("ret_115",),
}
# Clases que el producto aún no sabe tratar: piden revisión humana, no reglas automáticas.
UNSUPPORTED = ("recargo_equivalencia", "inversion_sujeto_pasivo", "igic", "ipsi")


def _plain(value: str | None) -> str:
    base = unicodedata.normalize("NFKD", value or "").casefold()
    return "".join(ch for ch in base if not unicodedata.combining(ch))


def classify(name: str | None, label: str | None = None, group: str | None = None) -> list[str]:
    """Clases de impuesto que sugiere el texto del impuesto de Odoo (puede ser más de una)."""
    haystack = f" {_plain(name)} {_plain(label)} {_plain(group)} "
    found = []
    for kind, words in KINDS.items():
        if any(w in haystack for w in words):
            found.append(kind)
    return found


def _usage(db: Session, tenant: uuid.UUID, company: int, since: date) -> list[dict[str, Any]]:
    rows = db.execute(
        text(
            "SELECT t.odoo_id, t.name, t.invoice_label, t.type_tax_use, t.tax_group_id_name, "
            "  count(*) AS lines, count(DISTINCT l.move_id) AS moves, min(l.date), max(l.date) "
            "FROM raw.account_move_line l "
            "CROSS JOIN LATERAL jsonb_array_elements_text("
            "  CASE WHEN jsonb_typeof(l.tax_ids) = 'array' THEN l.tax_ids ELSE '[]'::jsonb END"
            ") AS x(tid) "
            "JOIN raw.account_tax t ON t.tenant_id = l.tenant_id AND t.odoo_id = x.tid::bigint "
            "WHERE l.tenant_id = :t AND l.company_id = :c AND l.parent_state = 'posted' "
            "  AND l.date >= :since "
            "GROUP BY t.odoo_id, t.name, t.invoice_label, t.type_tax_use, t.tax_group_id_name "
            "ORDER BY count(*) DESC, t.odoo_id"
        ),
        {"t": tenant, "c": company, "since": since},
    ).all()
    return [
        {
            "impuesto_id": int(r[0]),
            "nombre": r[1],
            "uso": r[3],
            "grupo": r[4],
            "clases": classify(r[1], r[2], r[4]),
            "lineas": int(r[5]),
            "documentos": int(r[6]),
            "primera": r[7].isoformat() if r[7] else None,
            "ultima": r[8].isoformat() if r[8] else None,
        }
        for r in rows
    ]


def _signal(code: str, level: str, title: str, detail: str, evidence: list[str]) -> dict[str, Any]:
    return {
        "codigo": code,
        "nivel": level,
        "titulo": title,
        "detalle": detail,
        "evidencia": evidence,
    }


def _evidence(usage: list[dict[str, Any]], kind: str) -> list[str]:
    return [
        f"{u['nombre']}: {u['lineas']} línea(s) en {u['documentos']} documento(s), de"
        f" {u['primera']} a {u['ultima']}."
        for u in usage
        if kind in u["clases"]
    ]


def detect(
    db: Session, tenant: uuid.UUID, today: date, company: int | None = None
) -> dict[str, Any]:
    """Pistas de aplicabilidad de una empresa. Nunca modifica el perfil."""
    available = fiscal.companies(db, tenant)
    chosen = next((c for c in available if c["id"] == company), None) if company else None
    if company and chosen is None:
        raise NotFound("Esa empresa no existe.")
    if chosen is None and available:
        chosen = available[0]
    if chosen is None:
        return {
            "empresas": available,
            "empresa": None,
            "territorio": None,
            "impuestos": [],
            "senales": [],
            "sector": _sector(),
            "nota": "Todavía no hay empresas: sincroniza con Odoo.",
        }
    profile = fiscal.profile_at(db, tenant, chosen["id"], today)
    territory = profile["territorio"]
    usage = _usage(db, tenant, chosen["id"], today - timedelta(days=WINDOW_DAYS))
    present = {k for u in usage for k in u["clases"]}
    signals: list[dict[str, Any]] = []
    if not usage:
        signals.append(
            _signal(
                "sin_evidencia",
                "info",
                "No hay impuestos aplicados en apuntes publicados",
                "Sin apuntes con impuestos en los últimos dos años no hay nada que contrastar con"
                " el perfil.",
                [],
            )
        )
    if territory is None and usage:
        guess = [LABELS[k] for k in ("igic", "ipsi", "iva") if k in present]
        signals.append(
            _signal(
                "territorio_sin_indicar",
                "aviso",
                "Falta indicar el territorio fiscal",
                "Los datos muestran "
                + (", ".join(guess) or "impuestos")
                + ", pero la aplicación no decide el territorio: indícalo en Ajustes.",
                [e for k in ("igic", "ipsi", "iva") for e in _evidence(usage, k)][:5],
            )
        )
    if territory in ("peninsula_baleares", *fiscal.FORAL) and present & {"igic", "ipsi"}:
        kind = "igic" if "igic" in present else "ipsi"
        signals.append(
            _signal(
                "territorio_incoherente",
                "alto",
                f"Hay {LABELS[kind]} en una empresa con territorio "
                f"«{fiscal.TERRITORIES[territory]}»",
                "Puede ser un territorio mal indicado, operaciones con otro territorio o"
                " impuestos mal configurados en Odoo. Revisarlo con la asesoría.",
                _evidence(usage, kind),
            )
        )
    if territory == "canarias" and "iva" in present and "igic" not in present:
        signals.append(
            _signal(
                "territorio_incoherente",
                "alto",
                "Empresa en Canarias con IVA y sin IGIC en los apuntes",
                "Lo habitual en Canarias es el IGIC. Puede ser territorio mal indicado u"
                " operaciones con la península; revisar.",
                _evidence(usage, "iva"),
            )
        )
    if territory == "ceuta_melilla" and "iva" in present and "ipsi" not in present:
        signals.append(
            _signal(
                "territorio_incoherente",
                "alto",
                "Empresa en Ceuta o Melilla con IVA y sin IPSI en los apuntes",
                "Lo habitual allí es el IPSI. Puede ser territorio mal indicado u operaciones"
                " con la península; revisar.",
                _evidence(usage, "iva"),
            )
        )
    for kind, obligations in SUGGESTS.items():
        if kind not in present:
            continue
        names = [n for key, n, _ in fiscal.OBLIGATIONS if key in obligations]
        signals.append(
            _signal(
                f"obligacion_{kind}",
                "aviso",
                f"{LABELS[kind]}: revisar si hay que presentar {', '.join(names)}",
                "Los datos usan impuestos de esta clase. Que exista la obligación depende de"
                " importes y circunstancias que la aplicación no decide.",
                _evidence(usage, kind),
            )
        )
    for kind in UNSUPPORTED:
        if kind in present and not (kind in ("igic", "ipsi") and territory in ("canarias",)):
            if kind in ("igic", "ipsi") and territory is None:
                continue  # ya cubierto por «territorio_sin_indicar»
            signals.append(
                _signal(
                    f"sin_tratamiento_{kind}",
                    "aviso",
                    f"{LABELS[kind]}: la aplicación todavía no lo concilia",
                    "Los controles actuales no tratan este régimen o impuesto: sus resultados"
                    " no deben leerse como cobertura de esta parte.",
                    _evidence(usage, kind),
                )
            )
    return {
        "empresas": available,
        "empresa": chosen,
        "territorio": territory,
        "impuestos": usage,
        "senales": signals,
        "sector": _sector(),
        "nota": "Pistas a partir del nombre de los impuestos de Odoo: no cambian el perfil ni"
        " concluyen nada. Decide una persona.",
    }


def _sector() -> dict[str, Any]:
    return {
        "estado": "no_evaluable",
        "motivo": "Odoo no trae la actividad (CNAE) de la empresa y no se deduce de las cuentas:"
        " hace falta que el cliente la indique para evaluar la aplicabilidad sectorial.",
    }
