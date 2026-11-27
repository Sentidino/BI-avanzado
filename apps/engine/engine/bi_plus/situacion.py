"""Tablero «Situación de la empresa» (Sentidiño BI+).

Compone lo que el motor ya calcula para una persona con conocimientos medios de finanzas: no
define métricas nuevas ni umbrales propios. Las cifras salen del catálogo de métricas (los
últimos doce meses naturales frente a los doce anteriores), de la última revisión de controles,
de los hallazgos y del marco fiscal. Siempre de una sola empresa: nunca se suman empresas.

Si una cifra mejora o empeora lo decide el campo `sentido` del catálogo (que suba el periodo
medio de cobro es peor; que suba el EBITDA es mejor), nunca el signo. No hay semáforos con
umbrales inventados ni medias sectoriales.
"""

import uuid
from datetime import date
from decimal import Decimal
from typing import Any

from sqlalchemy import text
from sqlalchemy.orm import Session

from engine.bi_plus import audit, fiscal, resumen_fiscal
from engine.bi_plus.controls import data_cut
from engine.bi_plus.errors import NotFound
from engine.metrics.catalog import get_catalog
from engine.metrics.periods import add_months, month_end
from engine.metrics.query import PeriodIn, QueryIn, run_query

ZERO = Decimal(0)

# Indicadores del tablero, por bloque. Todos existen en el catálogo de métricas.
INDICATORS: tuple[tuple[str, str, tuple[str, ...]], ...] = (
    (
        "resultados",
        "Resultados de los últimos doce meses",
        ("ingresos", "margen_bruto_pct", "ebitda", "resultado_neto"),
    ),
    (
        "liquidez",
        "Caja y circulante",
        ("tesoreria", "fondo_maniobra", "periodo_medio_cobro", "periodo_medio_pago"),
    ),
)
TOP_FINDINGS = 3


def reading(sense: str, value: str | None, previous: str | None) -> str:
    """Qué significa la variación: mejora, empeora, igual, neutro o no evaluable."""
    if value is None or previous is None:
        return "no_evaluable"
    difference = Decimal(value) - Decimal(previous)
    if difference == 0:
        return "igual"
    if sense == "neutro":
        return "neutro"
    return "mejora" if (difference > 0) == (sense == "sube_bueno") else "empeora"


def window(today: date) -> tuple[date, date]:
    """Doce meses naturales, como en los paneles: del día 1 de hace once meses al fin de este."""
    return add_months(today.replace(day=1), -11), month_end(today)


def _companies(db: Session, tenant: uuid.UUID) -> list[dict[str, Any]]:
    rows = db.execute(
        text(
            "SELECT empresa_id, nombre, moneda FROM mart.dim_empresa "
            "WHERE tenant_id = :t ORDER BY nombre, empresa_id"
        ),
        {"t": tenant},
    ).all()
    return [{"id": int(r[0]), "nombre": r[1], "moneda": r[2]} for r in rows]


def _indicators(db: Session, tenant: uuid.UUID, company: int, today: date) -> dict[str, Any]:
    catalog = get_catalog()
    start, end = window(today)
    ids = [metric for _, _, metrics in INDICATORS for metric in metrics]
    result = run_query(
        db,
        tenant,
        catalog,
        QueryIn(
            metricas=ids,
            periodo=PeriodIn(desde=start, hasta=end),
            filtros={"empresa": [company]},
            comparacion="anio_anterior",
        ),
    )
    row = result["filas"][0] if result["filas"] else {"valores": {}, "comparacion": {}}
    meta = result["metadatos"]
    # Comparar doce meses con un año del que solo hay contabilidad parcial (o ninguna) daría
    # una «mejora» falsa: sin el periodo anterior completo, no hay comparación.
    # Vale que el primer apunte caiga dentro del primer mes del periodo anterior.
    first = db.execute(
        text("SELECT min(fecha) FROM mart.fact_asientos WHERE tenant_id = :t AND empresa_id = :c"),
        {"t": tenant, "c": company},
    ).scalar_one()
    previous_period = meta["periodo_comparacion"]
    complete = bool(
        first
        and previous_period
        and first.replace(day=1) <= date.fromisoformat(previous_period["desde"])
    )

    def one(metric: str) -> dict[str, Any]:
        info = meta["metricas"][metric]
        value = row["valores"].get(metric)
        previous = (row.get("comparacion") or {}).get(metric) if complete else None
        variation = ((row.get("variacion") or {}).get(metric) or {}) if complete else {}
        return {
            "id": metric,
            "nombre": info["nombre"],
            "descripcion": catalog.metric(metric).descripcion,
            "formula": info["formula"],
            "unidad": info["unidad"],
            "sentido": info["sentido"],
            "foto_actual": info["foto_actual"],
            "valor": value,
            "anterior": previous,
            "variacion": variation.get("absoluta"),
            "variacion_pct": variation.get("porcentaje"),
            "lectura": reading(info["sentido"], value, previous),
        }

    return {
        "periodo": meta["periodo"],
        "periodo_comparacion": previous_period,
        "comparacion_completa": complete,
        "primer_apunte": first.isoformat() if first else None,
        "bloques": [
            {"id": block, "titulo": title, "indicadores": [one(m) for m in metrics]}
            for block, title, metrics in INDICATORS
        ],
    }


def _tax_summary(
    db: Session, tenant: uuid.UUID, today: date, company: int | None
) -> dict[str, Any]:
    """Marco fiscal de la empresa del tablero (cada empresa tiene su perfil)."""
    try:
        tax = fiscal.matrix(db, tenant, today, company)
    except NotFound:
        # La empresa está en el modelo analítico pero no en la copia de Odoo: sin perfil.
        tax = fiscal.matrix(db, tenant, today, None) | {"perfil": dict(fiscal.EMPTY_PROFILE)}
    by_state: dict[str, int] = {}
    for obligation in tax["obligaciones"]:
        by_state[obligation["estado"]] = by_state.get(obligation["estado"], 0) + 1
    return {
        "territorio": tax["perfil"]["territorio"],
        "obligaciones": len(tax["obligaciones"]),
        "por_estado": by_state,
        # Sin declaraciones cargadas no se concilia lo declarado con la contabilidad.
        "declaraciones_cargadas": sum(o["declaraciones"] for o in tax["obligaciones"]),
        **_tax_reconciliations(db, tenant, today, company),
    }


def _tax_reconciliations(
    db: Session, tenant: uuid.UUID, today: date, company: int | None
) -> dict[str, Any]:
    """Conciliaciones fiscales, deuda y documentación pendiente del ejercicio en curso.

    No calcula nada nuevo: resume lo que ya da `resumen_fiscal` para la pantalla de Fiscalidad.
    Un control «no probado» o «sin ejecutar» no cuenta como conforme, y una deuda con lo declarado
    desconocido no cuenta como cero: se dice cuántas hay de cada clase.
    """
    empty: dict[str, Any] = {
        "ejercicio": today.year,
        "conciliaciones": [],
        "conciliaciones_resumen": {"conformes": 0, "con_hallazgos": 0, "sin_concluir": 0},
        "deuda": {
            "ejercicios": [today.year - 1, today.year],
            "periodos": 0,
            "con_saldo": 0,
            "saldo_pendiente": "0.00",
            "sin_declarado": 0,
        },
        "documentacion_pendiente": [],
    }
    if company is None:
        return empty
    try:
        summary = resumen_fiscal.resumen(db, tenant, today, company, None)
    except NotFound:
        return empty
    controls = summary["controles"]
    conforming = sum(1 for c in controls if c["estado"] == "conforme")
    with_findings = sum(1 for c in controls if c["hallazgos_abiertos"] > 0)
    # La deuda mira también el ejercicio anterior: lo declarado entonces puede seguir sin pagar.
    previous = resumen_fiscal.resumen(db, tenant, today, company, today.year - 1)
    pending = ZERO
    periods = with_balance = unknown = 0
    for period in (*previous["periodos"], *summary["periodos"]):
        periods += 1
        debt = period["deuda"]
        if debt is None:
            unknown += 1
        elif debt["estado"] == "pendiente" and debt["saldo"] is not None:
            with_balance += 1
            pending += Decimal(debt["saldo"])
    return {
        "ejercicio": summary["ejercicio"],
        "conciliaciones": controls,
        "conciliaciones_resumen": {
            "conformes": conforming,
            "con_hallazgos": with_findings,
            "sin_concluir": len(controls) - conforming - with_findings,
        },
        "deuda": {
            "ejercicios": [today.year - 1, today.year],
            "periodos": periods,
            "con_saldo": with_balance,
            "saldo_pendiente": format(pending.quantize(Decimal("0.01")), "f"),
            "sin_declarado": unknown,
        },
        "documentacion_pendiente": summary["faltan"],
    }


def situacion(db: Session, tenant: uuid.UUID, today: date, company: int | None) -> dict[str, Any]:
    companies = _companies(db, tenant)
    cut = data_cut(db, tenant)
    latest = audit.latest_run(db, tenant)
    reliability = {
        "ultima_sincronizacion": cut["fin"],
        "cuadre_correcto": cut["cuadre_correcto"],
        "revision": (
            {
                "fecha": latest["finalizado"] or latest["iniciado"],
                "cobertura": latest["cobertura"],
            }
            if latest
            else None
        ),
    }
    if not companies:
        return {
            "empresas": [],
            "empresa": None,
            "motivo": "Todavía no hay datos: sincroniza con Odoo para ver la situación.",
            "indicadores": None,
            "fiabilidad": reliability,
            "atencion": {"resumen": audit.findings_summary(db, tenant, today), "principales": []},
            "fiscal": _tax_summary(db, tenant, today, None),
        }
    chosen = next((c for c in companies if c["id"] == company), None) if company else companies[0]
    if chosen is None:
        raise NotFound("Esa empresa no existe.")
    top = audit.list_findings(
        db,
        tenant,
        states=list(audit.PENDING_STATES),
        severities=[],
        rules=[],
        order="severidad",
        page=1,
        per_page=TOP_FINDINGS,
        company=chosen["id"],
    )
    return {
        "empresas": companies,
        "empresa": chosen,
        "motivo": None,
        "indicadores": _indicators(db, tenant, chosen["id"], today),
        "fiabilidad": reliability,
        "atencion": {
            "resumen": audit.findings_summary(db, tenant, today, chosen["id"]),
            "total": top["total"],
            "principales": top["hallazgos"],
        },
        "fiscal": _tax_summary(db, tenant, today, chosen["id"]),
    }
