"""Marco fiscal de Sentidiño BI+ (fase 05a): territorio, reglas normativas y matriz de obligaciones.

Esto es control preventivo de coherencia contable-fiscal, no presentación de declaraciones ni
asesoramiento. Principios de la especificación, que aquí se hacen cumplir en código:

- El perfil fiscal es de cada empresa y tiene fecha de inicio: un cliente puede tener empresas
  en territorios distintos, y una empresa puede cambiar de régimen.
- Nada se supone: sin territorio fiscal, todo queda en revisión humana. Un cliente foral no recibe
  ninguna regla estatal; Canarias, Ceuta y Melilla tienen IGIC e IPSI, que son otra rama.
- Una regla normativa solo activa un cálculo jurídico si está `verified`, con base legal, fuente
  oficial, artículo, vigencia, revisor y fecha de aprobación. Solo un usuario de Sentidiño puede
  verificarla. Una regla fuera de vigencia no se aplica.
- Ninguna fecha límite, tipo ni plazo está codificado aquí. Sin declaración cargada, nunca se
  marca cumplimiento.
"""

import uuid
from datetime import date
from typing import Any

from sqlalchemy import CursorResult, text
from sqlalchemy.orm import Session

from engine.bi_plus.errors import AuditError, Conflict, NotFound

TERRITORIES = {
    "peninsula_baleares": "Península y Baleares",
    "canarias": "Canarias",
    "ceuta_melilla": "Ceuta y Melilla",
    "alava": "Álava (régimen foral)",
    "bizkaia": "Bizkaia (régimen foral)",
    "gipuzkoa": "Gipuzkoa (régimen foral)",
    "navarra": "Navarra (régimen foral)",
}
FORAL = ("alava", "bizkaia", "gipuzkoa", "navarra")
TAXES = ("iva", "is", "retenciones", "irpf", "otros")
# Modelos de la Agencia Tributaria que la pantalla fiscal vigila. No llevan fechas ni importes:
# los plazos solo pueden venir de una regla verificada con su fuente.
OBLIGATIONS = (
    ("iva_303", "IVA: autoliquidación (modelo 303)", "iva"),
    ("iva_390", "IVA: resumen anual (modelo 390)", "iva"),
    ("iva_349", "Operaciones intracomunitarias (modelo 349)", "iva"),
    ("ret_111", "Retenciones de trabajo y profesionales (modelo 111)", "retenciones"),
    ("ret_115", "Retenciones de alquileres (modelo 115)", "retenciones"),
    ("is_200", "Impuesto sobre sociedades (modelo 200)", "is"),
    ("is_202", "Pagos fraccionados del impuesto sobre sociedades (modelo 202)", "is"),
    ("otros_347", "Operaciones con terceros (modelo 347)", "otros"),
)
# Modelo de la Agencia Tributaria de cada obligación, para saber si hay declaraciones cargadas.
MODEL_OF = {
    "iva_303": "303",
    "iva_390": "390",
    "iva_349": "349",
    "ret_111": "111",
    "ret_115": "115",
    "is_200": "200",
    "is_202": "202",
    "otros_347": "347",
}
RULE_COLUMNS = (
    "r.id, r.rule_id, r.version, r.jurisdiction, r.tax, r.legal_basis, r.official_url, r.article, "
    "r.publication_date, r.effective_from, r.effective_to, r.entity_conditions, r.exceptions, "
    "r.transition_rules, r.evidence_requirements, r.reviewer, r.approved_at, u.name, r.status, "
    "r.actualizado"
)
DRAFT_FIELDS = (
    "rule_id",
    "jurisdiction",
    "tax",
    "legal_basis",
    "official_url",
    "article",
    "publication_date",
    "effective_from",
    "effective_to",
    "entity_conditions",
    "exceptions",
    "transition_rules",
    "evidence_requirements",
)


EMPTY_PROFILE: dict[str, Any] = {
    "vigente_desde": None,
    "territorio": None,
    "criterio_caja": None,
    "sii": None,
    "prorrata": None,
    "actualizado": None,
}


def companies(db: Session, tenant: uuid.UUID) -> list[dict[str, Any]]:
    """Empresas de Odoo del cliente: cada una tiene su propio perfil fiscal."""
    rows = db.execute(
        text(
            "SELECT odoo_id, name FROM raw.res_company WHERE tenant_id = :t ORDER BY name, odoo_id"
        ),
        {"t": tenant},
    ).all()
    return [{"id": int(r[0]), "nombre": r[1]} for r in rows]


def _profile(row: Any) -> dict[str, Any]:
    return {
        "vigente_desde": row[1].isoformat(),
        "territorio": row[2],
        "criterio_caja": row[3],
        "sii": row[4],
        "prorrata": row[5],
        "actualizado": row[6].isoformat(),
    }


def profiles(db: Session, tenant: uuid.UUID) -> dict[int, list[dict[str, Any]]]:
    """Perfiles de cada empresa, del más reciente al más antiguo."""
    rows = db.execute(
        text(
            "SELECT empresa_id, vigente_desde, territorio, criterio_caja, sii, prorrata, "
            "actualizado FROM tax_profiles WHERE tenant_id = :t "
            "ORDER BY empresa_id, vigente_desde DESC"
        ),
        {"t": tenant},
    ).all()
    out: dict[int, list[dict[str, Any]]] = {}
    for row in rows:
        out.setdefault(int(row[0]), []).append(_profile(row))
    return out


def effective(history: list[dict[str, Any]], day: date) -> dict[str, Any] | None:
    """Perfil vigente en una fecha: el más reciente que ya había empezado. None si no hay."""
    iso = day.isoformat()
    return next((p for p in history if p["vigente_desde"] <= iso), None)


def profile_at(db: Session, tenant: uuid.UUID, company: int, day: date) -> dict[str, Any]:
    return effective(profiles(db, tenant).get(company, []), day) or dict(EMPTY_PROFILE)


def list_profiles(db: Session, tenant: uuid.UUID, today: date) -> dict[str, Any]:
    every = profiles(db, tenant)
    return {
        "empresas": [
            {
                **company,
                "vigente": effective(every.get(company["id"], []), today),
                "historial": every.get(company["id"], []),
            }
            for company in companies(db, tenant)
        ]
    }


def save_profile(
    db: Session,
    tenant: uuid.UUID,
    company: int,
    since: date,
    territory: str | None,
    cash: bool | None,
    sii: bool | None,
    prorata: bool | None,
    actor: uuid.UUID | None,
) -> dict[str, Any]:
    """Guarda el perfil de una empresa desde una fecha. La misma fecha lo corrige; otra lo añade."""
    if territory is not None and territory not in TERRITORIES:
        raise AuditError("El territorio fiscal no es válido.")
    if company not in {c["id"] for c in companies(db, tenant)}:
        raise NotFound("Esa empresa no existe.")
    db.execute(
        text(
            "INSERT INTO tax_profiles (tenant_id, empresa_id, vigente_desde, territorio, "
            "criterio_caja, sii, prorrata, actualizado_por) VALUES (:t, :e, :d, :ter, :c, :s, :p, "
            ":u) ON CONFLICT (tenant_id, empresa_id, vigente_desde) DO UPDATE "
            "SET territorio = EXCLUDED.territorio, criterio_caja = EXCLUDED.criterio_caja, "
            "sii = EXCLUDED.sii, prorrata = EXCLUDED.prorrata, actualizado = now(), "
            "actualizado_por = EXCLUDED.actualizado_por"
        ),
        {
            "t": tenant,
            "e": company,
            "d": since,
            "ter": territory,
            "c": cash,
            "s": sii,
            "p": prorata,
            "u": actor,
        },
    )
    return next(p for p in profiles(db, tenant)[company] if p["vigente_desde"] == since.isoformat())


def _rule(row: Any) -> dict[str, Any]:
    def day(value: date | None) -> str | None:
        return value.isoformat() if value else None

    return {
        "id": int(row[0]),
        "regla": row[1],
        "version": int(row[2]),
        "jurisdiccion": row[3],
        "impuesto": row[4],
        "base_legal": row[5],
        "url_oficial": row[6],
        "articulo": row[7],
        "fecha_publicacion": day(row[8]),
        "vigente_desde": day(row[9]),
        "vigente_hasta": day(row[10]),
        "condiciones_entidad": row[11],
        "excepciones": row[12],
        "transitorias": row[13],
        "evidencia_requerida": row[14],
        "revisor": row[15],
        "aprobada": row[16].isoformat() if row[16] else None,
        "aprobada_por": row[17],
        "estado": row[18],
        "actualizado": row[19].isoformat(),
    }


def list_rules(db: Session, tenant: uuid.UUID) -> list[dict[str, Any]]:
    rows = db.execute(
        text(
            f"SELECT {RULE_COLUMNS} FROM tax_rules r "  # noqa: S608
            "LEFT JOIN users u ON u.id = r.approved_by WHERE r.tenant_id = :t "
            "ORDER BY r.rule_id, r.version DESC"
        ),
        {"t": tenant},
    ).all()
    return [_rule(r) for r in rows]


def get_rule(db: Session, tenant: uuid.UUID, rule_pk: int) -> dict[str, Any]:
    row = db.execute(
        text(
            f"SELECT {RULE_COLUMNS} FROM tax_rules r "  # noqa: S608
            "LEFT JOIN users u ON u.id = r.approved_by WHERE r.tenant_id = :t AND r.id = :i"
        ),
        {"t": tenant, "i": rule_pk},
    ).one_or_none()
    if row is None:
        raise NotFound("Esa regla no existe.")
    return _rule(row)


def create_rule(db: Session, tenant: uuid.UUID, values: dict[str, Any]) -> dict[str, Any]:
    """Alta de una regla en borrador. Si ya existe ese identificador, es una versión nueva."""
    if values["jurisdiction"] not in TERRITORIES:
        raise AuditError("La jurisdicción no es válida.")
    if values["tax"] not in TAXES:
        raise AuditError("El impuesto no es válido.")
    version = int(
        db.execute(
            text(
                "SELECT COALESCE(max(version), 0) + 1 FROM tax_rules "
                "WHERE tenant_id = :t AND rule_id = :r"
            ),
            {"t": tenant, "r": values["rule_id"]},
        ).scalar_one()
    )
    columns = [f for f in DRAFT_FIELDS if f in values]
    new_id = db.execute(
        text(
            f"INSERT INTO tax_rules (tenant_id, version, {', '.join(columns)}) "  # noqa: S608
            f"VALUES (:tenant, :version, {', '.join(':' + c for c in columns)}) RETURNING id"
        ),
        {"tenant": tenant, "version": version, **{c: values[c] for c in columns}},
    ).scalar_one()
    return get_rule(db, tenant, int(new_id))


def verify_rule(
    db: Session, tenant: uuid.UUID, rule_pk: int, reviewer: str, actor: uuid.UUID
) -> dict[str, Any]:
    """Pasa una regla de borrador a verificada. Solo un usuario de Sentidiño puede hacerlo."""
    role = db.execute(
        text("SELECT role FROM users WHERE id = :u AND tenant_id = :t AND active"),
        {"u": actor, "t": tenant},
    ).scalar_one_or_none()
    if role != "sentidino_admin":
        raise AuditError("Solo un administrador de Sentidiño puede verificar una regla fiscal.")
    current = get_rule(db, tenant, rule_pk)
    if current["estado"] != "draft":
        raise AuditError("Solo se verifica una regla en borrador.")
    missing = [
        label
        for key, label in (
            ("base_legal", "la base legal"),
            ("url_oficial", "la fuente oficial"),
            ("articulo", "el artículo"),
            ("vigente_desde", "la fecha de entrada en vigor"),
        )
        if not current[key]
    ]
    if missing:
        raise AuditError(f"Para verificarla falta {', '.join(missing)}.")
    if not (reviewer or "").strip():
        raise AuditError("Verificar una regla exige el nombre del revisor profesional.")
    if not str(current["url_oficial"]).startswith("https://"):
        raise AuditError("La fuente oficial debe ser una dirección https.")
    updated = db.execute(
        text(
            "UPDATE tax_rules SET status = 'verified', reviewer = :rv, approved_at = now(), "
            "approved_by = :u, actualizado = now() "
            "WHERE tenant_id = :t AND id = :i AND status = 'draft'"
        ),
        {"rv": reviewer.strip(), "u": actor, "t": tenant, "i": rule_pk},
    )
    if not isinstance(updated, CursorResult) or updated.rowcount != 1:
        raise Conflict("La regla ha cambiado: vuelve a cargarla.")
    return get_rule(db, tenant, rule_pk)


def retire_rule(db: Session, tenant: uuid.UUID, rule_pk: int) -> dict[str, Any]:
    current = get_rule(db, tenant, rule_pk)
    if current["estado"] == "retired":
        raise AuditError("La regla ya está retirada.")
    db.execute(
        text(
            "UPDATE tax_rules SET status = 'retired', actualizado = now() "
            "WHERE tenant_id = :t AND id = :i"
        ),
        {"t": tenant, "i": rule_pk},
    )
    return get_rule(db, tenant, rule_pk)


def matrix(
    db: Session, tenant: uuid.UUID, today: date, company: int | None = None
) -> dict[str, Any]:
    """Obligaciones de una empresa. Sin regla, declaración o territorio: no evaluable."""
    available = companies(db, tenant)
    chosen = next((c for c in available if c["id"] == company), None) if company else None
    if company and chosen is None:
        raise NotFound("Esa empresa no existe.")
    if chosen is None and available:
        chosen = available[0]
    settings = profile_at(db, tenant, chosen["id"], today) if chosen else dict(EMPTY_PROFILE)
    territory = settings["territorio"]
    active = db.execute(
        text(
            "SELECT rule_id, version, tax FROM tax_rules WHERE tenant_id = :t "
            "AND status = 'verified' AND jurisdiction = :j AND effective_from <= :d "
            "AND (effective_to IS NULL OR effective_to >= :d) ORDER BY rule_id, version"
        ),
        {"t": tenant, "j": territory, "d": today},
    ).all()
    by_tax: dict[str, list[str]] = {}
    for rule_id, version, tax in active:
        by_tax.setdefault(tax, []).append(f"{rule_id} v{version}")
    # Reglas del catálogo común: valen para todos los clientes del territorio.
    from engine.bi_plus.parametros import load_common_rules

    for rule in load_common_rules().reglas:
        if rule.active(territory, today):
            by_tax.setdefault(rule.impuesto, []).append(f"{rule.regla} v{rule.version} (común)")
    loaded: dict[str, int] = {}
    if chosen is not None:
        for model, count in db.execute(
            text(
                "SELECT modelo, count(*) FROM tax_declarations WHERE tenant_id = :t "
                "AND empresa_id = :e AND anulado IS NULL GROUP BY modelo"
            ),
            {"t": tenant, "e": chosen["id"]},
        ):
            loaded[model] = int(count)
    rows = []
    for key, name, tax in OBLIGATIONS:
        reason: str
        state: str
        rules: list[str] = []
        if chosen is None:
            state, reason = "pendiente", "Todavía no hay empresas: sincroniza con Odoo."
        elif territory is None:
            state, reason = (
                "pendiente",
                "Falta indicar el territorio fiscal de esta empresa en Ajustes.",
            )
        elif territory in FORAL:
            state, reason = (
                "no_aplica_regla_estatal",
                "Régimen foral: no se aplica ninguna regla estatal; haría falta una regla propia"
                " de la Hacienda foral.",
            )
        elif territory in ("canarias", "ceuta_melilla") and tax == "iva":
            state, reason = (
                "no_aplica_regla_estatal",
                "En este territorio el IVA estatal no es el impuesto indirecto aplicable (IGIC o"
                " IPSI): es otra rama de reglas.",
            )
        elif tax not in by_tax:
            state, reason = (
                "sin_regla_verificada",
                "No hay ninguna regla verificada y vigente para este impuesto y territorio.",
            )
        else:
            state, reason = "aplicable", "Hay una regla verificada y vigente."
            rules = by_tax[tax]
        rows.append(
            {
                "id": key,
                "nombre": name,
                "impuesto": tax,
                "estado": state,
                "motivo": reason,
                "reglas": rules,
                # Cargar una declaración no prueba cumplimiento: sin fecha límite de una regla
                # verificada, nunca se marca cumplimiento ni se inventa una fecha.
                "declaracion": "cargada" if loaded.get(MODEL_OF[key]) else "no_cargada",
                "declaraciones": loaded.get(MODEL_OF[key], 0),
                "cumplimiento": None,
                "fecha_limite": None,
                "fecha_limite_nota": "Sin fuente verificada: no se muestra ninguna fecha.",
            }
        )
    return {"empresas": available, "empresa": chosen, "perfil": settings, "obligaciones": rows}
