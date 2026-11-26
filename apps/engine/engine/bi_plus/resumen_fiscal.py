"""Situación fiscal de una empresa y un ejercicio (05b-13): todo lo fiscal en una vista.

Junta lo que ya existe, sin calcular nada nuevo: el perfil fiscal, las declaraciones con su
versión eficaz, la deuda de cada una, el resultado de los controles fiscales de la última
revisión con sus hallazgos abiertos y, sobre todo, **qué falta para poder concluir algo**.
Para una persona con conocimientos medios, eso último es lo más útil: un control «no probado»
no es un control aprobado, y conviene decir qué dato lo desbloquea.

No afirma cumplimiento ni vencimiento: sin fechas límite verificadas, ninguna de las dos
cosas.
"""

import uuid
from datetime import date
from typing import Any

from sqlalchemy import text
from sqlalchemy.orm import Session

from engine.bi_plus import audit, declaraciones, deuda, fiscal, parametros
from engine.bi_plus.errors import NotFound

CONTROLS = ("F01", "F04", "F06", "F08", "F10")
# Qué concepto de qué modelo necesita cada control, para decir qué falta indicar.
NEEDS = {
    "F04": [("303", "cuota_devengada", "la cuota devengada del 303")],
    "F06": [
        ("111", "retenciones", "las retenciones del 111"),
        ("115", "retenciones", "las retenciones del 115"),
    ],
    "F08": [
        ("200", "resultado_contable", "el resultado contable del 200"),
        ("200", "base_imponible", "la base imponible del 200"),
        ("200", "a_ingresar", "el importe a ingresar del 200"),
    ],
}  # fmt: skip
PENDING = tuple(audit.PENDING_STATES)


def _open_findings(db: Session, tenant: uuid.UUID, company: int) -> dict[str, dict[str, Any]]:
    rows = db.execute(
        text(
            "SELECT regla, count(*), COALESCE(sum(importe_observado), 0) FROM audit_findings "
            "WHERE tenant_id = :t AND estado = ANY(:s) AND regla = ANY(:r) "
            "AND (empresa_id = :c OR empresa_id IS NULL) GROUP BY regla"
        ),
        {"t": tenant, "s": list(PENDING), "r": list(CONTROLS), "c": company},
    ).all()
    return {r[0]: {"abiertos": int(r[1]), "importe": format(r[2], ".2f")} for r in rows}


def _missing(
    db: Session,
    tenant: uuid.UUID,
    company: int,
    year: int,
    profile: dict[str, Any],
    loaded_models: set[str],
    has_run: bool,
) -> list[dict[str, str]]:
    """Lo que impide concluir, en el orden en que conviene resolverlo."""
    out: list[dict[str, str]] = []
    if profile["territorio"] is None:
        out.append(
            {
                "id": "territorio",
                "texto": "Indica el territorio fiscal de la empresa: sin él no se evalúa nada.",
                "enlace": "/ajustes/fiscalidad",
            }
        )
    if not has_run:
        out.append(
            {
                "id": "revision",
                "texto": "Todavía no se ha ejecutado ninguna revisión: ningún control tiene"
                " resultado.",
                "enlace": "/bi-plus",
            }
        )
    if not loaded_models:
        out.append(
            {
                "id": "declaraciones",
                "texto": f"No hay declaraciones cargadas del ejercicio {year}: lo declarado es"
                " desconocido y no se puede conciliar con el libro.",
                "enlace": "/bi-plus/fiscalidad/declaraciones",
            }
        )
    for rule, needs in NEEDS.items():
        for model, concept, label in needs:
            if model in loaded_models and not declaraciones.box_map(db, tenant, model, concept):
                out.append(
                    {
                        "id": f"casillas-{model}-{concept}",
                        "texto": f"Indica qué casillas del modelo {model} son {label}: sin ello"
                        f" {rule} no puede comparar.",
                        "enlace": "/bi-plus/fiscalidad/declaraciones",
                    }
                )
    if (
        "200" in loaded_models
        and parametros.resolve(db, tenant, "is.tipo_general", company, date(year, 12, 31))["valor"]
        is None
    ):
        out.append(
            {
                "id": "tipo-sociedades",
                "texto": "No hay un tipo del impuesto sobre sociedades verificado ni un ajuste del"
                " cliente: la cuota y el importe a ingresar no se calculan.",
                "enlace": "/bi-plus/fiscalidad/parametros",
            }
        )
    return out


def resumen(
    db: Session, tenant: uuid.UUID, today: date, company: int | None, year: int | None
) -> dict[str, Any]:
    available = fiscal.companies(db, tenant)
    chosen = next((c for c in available if c["id"] == company), None) if company else None
    if company and chosen is None:
        raise NotFound("Esa empresa no existe.")
    if chosen is None and available:
        chosen = available[0]
    exercise = year if year is not None else today.year
    base: dict[str, Any] = {"empresas": available, "empresa": chosen, "ejercicio": exercise}
    if chosen is None:
        return {**base, "perfil": None, "periodos": [], "controles": [], "faltan": []}
    end = date(exercise, 12, 31)
    profile = fiscal.profile_at(db, tenant, chosen["id"], end)
    debts = {
        (d["modelo"], d["periodo"]): d
        for d in deuda.overview(db, tenant, today, chosen["id"], exercise)["deudas"]
    }
    periods = []
    for item in declaraciones.periods(db, tenant, chosen["id"], exercise):
        key = (item["modelo"], item["periodo"])
        current = item["vigente"]
        debt = debts.get(key)
        periods.append(
            {
                "modelo": item["modelo"],
                "periodo": item["periodo"],
                "declaracion": None
                if current is None
                else {
                    "tipo": current["tipo"],
                    "fecha_presentacion": current["fecha_presentacion"],
                    "justificante": current["justificante"],
                    "versiones": len(item["historial"]),
                },
                "deuda": None
                if debt is None or debt["estado"] in ("sin_declarado",)
                else {
                    "estado": debt["estado"],
                    "declarado": debt["declarado"],
                    "saldo": debt["saldo"],
                    "pendiente_de_acreditar": debt["pendiente_de_acreditar"],
                },
            }
        )
    latest = audit.latest_run(db, tenant)
    results = {r["regla"]: r for r in (latest["resultados"] if latest else [])}
    open_findings = _open_findings(db, tenant, chosen["id"])
    controls = []
    for rule in CONTROLS:
        result = results.get(rule)
        controls.append(
            {
                "regla": rule,
                "nombre": result["nombre"] if result else None,
                "estado": result["estado"] if result else "sin_ejecutar",
                "motivo": result["motivo"] if result else None,
                "hallazgos_abiertos": open_findings.get(rule, {}).get("abiertos", 0),
                "importe_abierto": open_findings.get(rule, {}).get("importe", "0.00"),
            }
        )
    loaded = {p["modelo"] for p in periods if p["declaracion"] is not None}
    return {
        **base,
        "perfil": profile,
        "periodos": periods,
        "controles": controls,
        "revision": None if latest is None else {"id": latest["id"], "fecha": latest["iniciado"]},
        "faltan": _missing(db, tenant, chosen["id"], exercise, profile, loaded, latest is not None),
        "nota": (
            "Un control «no probado» no es un control aprobado. Esta vista no afirma cumplimiento"
            " ni vencimiento: no hay fechas límite verificadas, y no sustituye a la asesoría."
        ),
    }
