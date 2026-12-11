"""Narración verificada de una ejecución de «Análisis financiero II» (AF2-05).

La explicación la redacta Claude en la interfaz; aquí se guarda cada frase material como una
**afirmación** con las referencias que la respaldan. Antes de guardarla, el servidor comprueba que
cada referencia existe en el paquete de *esa* ejecución y que el estado coincide con el del
paquete: lo que no cuadra se rechaza, nunca se guarda a medias.

Solo crece (un trigger impide modificar una fila), igual que las ejecuciones: una explicación
antigua no puede cambiar después de que cambien los datos.
"""

import uuid
from datetime import datetime
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from engine.af2.ejecuciones import RunError, get_run
from engine.models import Af2Claim, Af2Run

SECCIONES = ("answer", "fact", "hypothesis", "action", "limit", "chart", "follow_up")
TIPOS = ("observado", "declarado", "estimado", "hipotesis")
VEREDICTOS = ("pass", "revise", "insufficient")

Seccion = Literal["answer", "fact", "hypothesis", "action", "limit", "chart", "follow_up"]
Tipo = Literal["observado", "declarado", "estimado", "hipotesis"]
Veredicto = Literal["pass", "revise", "insufficient"]


class ClaimIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    seccion: Seccion
    tipo: Tipo
    # El texto ya trae sus cifras resueltas por el servidor: aquí no hay marcadores.
    texto: str = Field(min_length=1, max_length=800)
    fact_ids: list[str] = Field(default_factory=list, max_length=8)
    evidence_ids: list[str] = Field(default_factory=list, max_length=8)
    veredicto: Veredicto
    motivo: str | None = Field(default=None, max_length=300)


class NarrationIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    user_id: uuid.UUID | None = None
    estado: Literal["ok", "partial", "missing"]
    fuente: Literal["ia", "plantilla"]
    aviso: str | None = Field(default=None, max_length=400)
    # Gráfica que acompaña a la explicación: debe existir en el paquete de la ejecución.
    grafica: str | None = Field(default=None, max_length=60)
    afirmaciones: list[ClaimIn] = Field(min_length=1, max_length=60)


def _references(package: dict[str, Any]) -> tuple[set[str], set[str], set[str]]:
    facts = {item["id"] for item in package.get("hechos", [])}
    evidences = {item["id"] for item in package.get("evidencias", [])}
    charts = {item["id"] for item in package.get("graficas", [])}
    return facts, evidences, charts


def _problems(run: Af2Run, payload: NarrationIn) -> list[str]:
    """Lo que impide guardar la narración. Vacío = puede guardarse."""
    package = run.paquete
    facts, evidences, charts = _references(package)
    problems: list[str] = []
    if payload.estado != package.get("estado"):
        problems.append(
            f"El estado de la explicación ({payload.estado}) no coincide con el del análisis "
            f"({package.get('estado')})."
        )
    if payload.grafica is not None and payload.grafica not in charts:
        problems.append(f"La gráfica «{payload.grafica}» no es de este análisis.")
    for number, claim in enumerate(payload.afirmaciones, start=1):
        unknown_facts = sorted(set(claim.fact_ids) - facts)
        unknown_evidence = sorted(set(claim.evidence_ids) - evidences)
        if unknown_facts:
            problems.append(
                f"Afirmación {number}: hechos que no están en el análisis: "
                f"{', '.join(unknown_facts)}."
            )
        if unknown_evidence:
            problems.append(
                f"Afirmación {number}: evidencias que no están en el análisis: "
                f"{', '.join(unknown_evidence)}."
            )
        if claim.veredicto != "pass" and not claim.motivo:
            problems.append(f"Afirmación {number}: una afirmación no válida necesita su motivo.")
    return problems


def store(
    db: Session, tenant: uuid.UUID, run_id: uuid.UUID, payload: NarrationIn
) -> dict[str, Any]:
    """Guarda la narración de una ejecución. Rechaza lo que cite algo que el análisis no tiene."""
    run = db.execute(
        select(Af2Run).where(Af2Run.tenant_id == tenant, Af2Run.id == run_id)
    ).scalar_one_or_none()
    if run is None:
        raise RunError("Ejecución no encontrada.", 404)
    problems = _problems(run, payload)
    if problems:
        raise RunError("La explicación no cuadra con el análisis: " + " ".join(problems), 422)
    narracion = uuid.uuid4()
    for order, claim in enumerate(payload.afirmaciones):
        db.add(
            Af2Claim(
                tenant_id=tenant,
                run_id=run_id,
                narracion=narracion,
                orden=order,
                seccion=claim.seccion,
                tipo=claim.tipo,
                texto=claim.texto,
                fact_ids=claim.fact_ids,
                evidence_ids=claim.evidence_ids,
                veredicto=claim.veredicto,
                motivo=claim.motivo,
                estado=run.estado,
                grafica=payload.grafica,
                fuente=payload.fuente,
                aviso=payload.aviso,
                user_id=payload.user_id,
            )
        )
    db.flush()
    return _read(db, tenant, run_id, narracion)


def latest(db: Session, tenant: uuid.UUID, run_id: uuid.UUID) -> dict[str, Any] | None:
    """La última explicación guardada de una ejecución, o None si nunca se ha pedido."""
    get_run(db, tenant, run_id)  # 404 si no es de este cliente
    row = db.execute(
        select(Af2Claim.narracion)
        .where(Af2Claim.tenant_id == tenant, Af2Claim.run_id == run_id)
        .order_by(Af2Claim.created_at.desc(), Af2Claim.orden)
        .limit(1)
    ).first()
    return None if row is None else _read(db, tenant, run_id, row[0])


def _read(
    db: Session, tenant: uuid.UUID, run_id: uuid.UUID, narracion: uuid.UUID
) -> dict[str, Any]:
    rows = (
        db.execute(
            select(Af2Claim)
            .where(
                Af2Claim.tenant_id == tenant,
                Af2Claim.run_id == run_id,
                Af2Claim.narracion == narracion,
            )
            .order_by(Af2Claim.orden)
        )
        .scalars()
        .all()
    )
    first = rows[0]
    return {
        "narracion_id": str(narracion),
        "run_id": str(run_id),
        "estado": first.estado,
        "grafica": first.grafica,
        "fuente": first.fuente,
        "aviso": first.aviso,
        "creado": _iso(first.created_at),
        "afirmaciones": [
            {
                "seccion": row.seccion,
                "tipo": row.tipo,
                "texto": row.texto,
                "fact_ids": list(row.fact_ids),
                "evidence_ids": list(row.evidence_ids),
                "veredicto": row.veredicto,
                "motivo": row.motivo,
            }
            for row in rows
        ],
    }


def _iso(value: datetime) -> str:
    return value.isoformat()
