"""Tablero «Mejoras y recomendaciones» (Sentidiño BI+).

Las recomendaciones viven en `packages/catalog/bi-plus/recomendaciones.yaml` como datos. Aquí se
calculan los hechos de una empresa (con lo que ya da el motor: indicadores, hallazgos, corte de
datos, marco fiscal y diagnóstico) y se evalúan las condiciones del catálogo.

Tres resultados posibles por recomendación: aplica (con los hechos que la disparan como
evidencia), no aplica, o no evaluable (falta algún hecho; se dice cuál, no se supone nada).
Los textos del catálogo no llevan cifras: las cifras son siempre hechos calculados.
"""

import uuid
from datetime import date
from decimal import Decimal
from functools import lru_cache
from typing import Any, Literal

import yaml
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import text
from sqlalchemy.orm import Session

from engine.bi_plus import plan
from engine.bi_plus.diagnostico import diagnostico
from engine.bi_plus.errors import AuditError, Conflict, NotFound
from engine.bi_plus.situacion import situacion
from engine.metrics.catalog import catalog_dir

Operator = Literal[
    "negativo", "positivo", "verdadero", "falso", "empeora", "mayor_que", "menor_que"
]
PRIORITY = {"alta": 0, "media": 1, "baja": 2}
# Hechos que el motor sabe calcular: nombre que ve el usuario y unidad con la que se muestra.
FACTS: dict[str, tuple[str, str]] = {
    "ingresos": ("Ingresos, últimos 12 meses", "moneda"),
    "margen_bruto_pct": ("Margen bruto (%)", "porcentaje"),
    "ebitda": ("EBITDA, últimos 12 meses", "moneda"),
    "resultado_neto": ("Resultado neto, últimos 12 meses", "moneda"),
    "tesoreria": ("Caja y bancos", "moneda"),
    "fondo_maniobra": ("Fondo de maniobra", "moneda"),
    "periodo_medio_cobro": ("Periodo medio de cobro", "dias"),
    "periodo_medio_pago": ("Periodo medio de pago", "dias"),
    "ventas": ("Ventas, últimos 12 meses", "moneda"),
    "punto_equilibrio": ("Punto de equilibrio", "moneda"),
    "ventas_sin_coste": ("Ventas sin coste vinculado", "moneda"),
    "hallazgos_vencidos": ("Hallazgos fuera de plazo", "unidades"),
    "hallazgos_sin_responsable": ("Hallazgos sin responsable", "unidades"),
    "cuadre_correcto": ("Cuadre con Odoo correcto", "booleano"),
    "hay_revision": ("Hay una revisión contable completada", "booleano"),
    "territorio_indicado": ("Territorio fiscal indicado", "booleano"),
}


class Condition(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)
    hecho: str
    es: Operator
    otro: str | None = None


class Recommendation(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)
    id: str = Field(pattern=r"^REC-[A-Z]{3}-\d{2}$")
    rol: Literal["consultor", "auditor"]
    area: Literal["resultados", "liquidez", "fiabilidad", "control", "fiscal"]
    prioridad: Literal["alta", "media", "baja"]
    titulo: str = Field(min_length=3, max_length=200)
    condiciones: list[Condition] = Field(min_length=1)
    por_que: str
    acciones: list[str] = Field(min_length=1)
    como_medir: str
    limitaciones: str
    enlace: str = Field(pattern=r"^/[a-z0-9/-]*$")


class RecommendationCatalog(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)
    version: int
    recomendaciones: list[Recommendation]


@lru_cache(maxsize=1)
def load_recommendations() -> RecommendationCatalog:
    path = catalog_dir() / "bi-plus" / "recomendaciones.yaml"
    catalog = RecommendationCatalog.model_validate(yaml.safe_load(path.read_text(encoding="utf-8")))
    ids = [r.id for r in catalog.recomendaciones]
    if len(ids) != len(set(ids)):
        raise ValueError("Hay recomendaciones repetidas en el catálogo de Sentidiño BI+.")
    for recommendation in catalog.recomendaciones:
        for condition in recommendation.condiciones:
            binary = condition.es in ("mayor_que", "menor_que")
            names = [condition.hecho, *([condition.otro] if condition.otro else [])]
            if any(name not in FACTS for name in names) or binary != bool(condition.otro):
                raise ValueError(f"Condición no válida en la recomendación {recommendation.id}.")
    return catalog


def facts(db: Session, tenant: uuid.UUID, today: date, board: dict[str, Any]) -> dict[str, Any]:
    """Hechos de la empresa del tablero. Cada uno: valor (o None), lectura y por qué falta."""
    out: dict[str, Any] = {}

    def put(name: str, value: Any, reading: str | None = None, missing: str | None = None) -> None:
        label, unit = FACTS[name]
        out[name] = {
            "hecho": name,
            "nombre": label,
            "unidad": unit,
            "valor": value,
            "lectura": reading,
            "motivo": missing if value is None else None,
        }

    indicators = board["indicadores"]
    for block in indicators["bloques"]:
        for item in block["indicadores"]:
            put(
                item["id"],
                item["valor"],
                item["lectura"],
                "El motor no ha podido calcular este indicador.",
            )
    summary = board["atencion"]["resumen"]
    reviewed = board["fiabilidad"]["revision"] is not None
    for name, key in (
        ("hallazgos_vencidos", "vencidos"),
        ("hallazgos_sin_responsable", "sin_responsable"),
    ):
        put(name, str(summary[key]) if reviewed else None, None, "Todavía no hay ninguna revisión.")
    put("cuadre_correcto", board["fiabilidad"]["cuadre_correcto"])
    put("hay_revision", reviewed)
    put("territorio_indicado", board["fiscal"]["territorio"] is not None)

    company = board["empresa"]["id"]
    diagnostic = diagnostico(db, tenant, today, company, {"cobro": 0, "inventario": 0, "pago": 0})
    row = next((c for c in diagnostic["empresas"] if c["empresa_id"] == company), None)
    no_sales = "No hay ventas publicadas en los últimos doce meses."
    if row is None:
        for name in ("ventas", "punto_equilibrio", "ventas_sin_coste"):
            put(name, None, None, no_sales)
    else:
        coverage = row["rentabilidad"]["cobertura"]
        put("ventas", coverage["ventas_empresa"])
        put(
            "punto_equilibrio",
            row["equilibrio"]["punto_equilibrio"],
            None,
            row["equilibrio"].get("motivo") or no_sales,
        )
        put(
            "ventas_sin_coste",
            format(Decimal(coverage["ventas_empresa"]) - Decimal(coverage["ventas_con_coste"]), "f")
            if coverage["porcentaje"] is not None
            else None,
            None,
            no_sales,
        )
    return out


def _holds(condition: Condition, known: dict[str, Any]) -> bool | None:
    """True o False si se puede decidir; None si falta algún hecho."""
    fact = known[condition.hecho]
    value = fact["valor"]
    if condition.es == "empeora":
        if fact["lectura"] in (None, "no_evaluable"):
            return None
        return bool(fact["lectura"] == "empeora")
    if value is None:
        return None
    if condition.es in ("verdadero", "falso"):
        return bool(value) == (condition.es == "verdadero")
    number = Decimal(value)
    if condition.es == "negativo":
        return number < 0
    if condition.es == "positivo":
        return number > 0
    other = known[condition.otro or ""]["valor"]
    if other is None:
        return None
    return number > Decimal(other) if condition.es == "mayor_que" else number < Decimal(other)


def origin(recommendation: str, company: int) -> str:
    return f"{recommendation}:{company}"


def recomendaciones(
    db: Session, tenant: uuid.UUID, today: date, company: int | None
) -> dict[str, Any]:
    board = situacion(db, tenant, today, company)
    base = {"empresas": board["empresas"], "empresa": board["empresa"], "motivo": board["motivo"]}
    if board["empresa"] is None:
        return {**base, "recomendaciones": [], "no_evaluables": [], "evaluadas": 0}
    chosen = int(board["empresa"]["id"])
    known = facts(db, tenant, today, board)
    in_plan = {
        row[0]: int(row[1])
        for row in db.execute(
            text(
                "SELECT origen, max(id) FROM improvement_actions WHERE tenant_id = :t "
                "AND origen IS NOT NULL AND estado <> 'descartada' GROUP BY origen"
            ),
            {"t": tenant},
        )
    }
    active: list[dict[str, Any]] = []
    unknown: list[dict[str, Any]] = []
    catalog = load_recommendations().recomendaciones
    for item in catalog:
        results = [_holds(condition, known) for condition in item.condiciones]
        names = list(
            dict.fromkeys(n for c in item.condiciones for n in (c.hecho, c.otro) if n is not None)
        )
        if any(result is False for result in results):
            continue
        if any(result is None for result in results):
            missing = [known[n] for n in names if known[n]["valor"] is None]
            unknown.append(
                {
                    "id": item.id,
                    "titulo": item.titulo,
                    "motivo": (
                        " ".join(dict.fromkeys(m["motivo"] for m in missing))
                        if missing
                        else "No hay doce meses anteriores completos con los que comparar."
                    ),
                }
            )
            continue
        active.append(
            {
                **item.model_dump(exclude={"condiciones"}),
                "evidencias": [known[n] for n in names],
                "accion_id": in_plan.get(origin(item.id, chosen)),
            }
        )
    active.sort(key=lambda r: (PRIORITY[r["prioridad"]], r["id"]))
    return {
        **base,
        "periodo": board["indicadores"]["periodo"],
        "recomendaciones": active,
        "no_evaluables": unknown,
        "evaluadas": len(catalog),
    }


def _evidence_text(evidence: dict[str, Any]) -> str:
    value = evidence["valor"]
    if evidence["unidad"] == "booleano":
        shown = "sí" if value else "no"
    else:
        suffix = {"moneda": " €", "porcentaje": " %", "dias": " días"}.get(evidence["unidad"], "")
        shown = f"{value}{suffix}"
    return f"{evidence['nombre']}: {shown}"


def to_action(
    db: Session, tenant: uuid.UUID, today: date, company: int, recommendation: str
) -> dict[str, Any]:
    """Lleva una recomendación vigente al plan de mejora, sin importes: los pone quien la asume."""
    current = recomendaciones(db, tenant, today, company)
    if current["empresa"] is None:
        raise NotFound("Esa empresa no existe.")
    item = next((r for r in current["recomendaciones"] if r["id"] == recommendation), None)
    if item is None:
        raise AuditError("Esa recomendación no aplica ahora a esta empresa.")
    if item["accion_id"] is not None:
        raise Conflict("Esa recomendación ya está en el plan de mejora.")
    evidence = "; ".join(_evidence_text(e) for e in item["evidencias"])
    created = plan.create_action(
        db,
        tenant,
        {
            "titulo": f"{item['titulo']} ({current['empresa']['nombre']})"[:200],
            "problema": f"{item['por_que']}\n\nDatos a {today.isoformat()}: {evidence}.",
            "acciones": "\n".join(f"- {step}" for step in item["acciones"]),
            "prioridad": item["prioridad"],
            "metrica_validacion": item["como_medir"],
            "limitaciones": item["limitaciones"],
        },
    )
    db.execute(
        text("UPDATE improvement_actions SET origen = :o WHERE id = :i AND tenant_id = :t"),
        {"o": origin(recommendation, company), "i": created["id"], "t": tenant},
    )
    return plan.get_action(db, tenant, int(created["id"]))
