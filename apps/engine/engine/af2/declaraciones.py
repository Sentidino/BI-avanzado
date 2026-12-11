"""Declaraciones del usuario en la conversación de un análisis (AF2-07).

Lo que dice la persona («pagan el 20», «la póliza se renueva») se guarda aparte, con la fecha y la
magnitud que dio. Nunca sustituye al dato de Odoo: sirve para una simulación en copia (AF2-08). Solo
crece: una corrección es otra declaración, nunca una edición.
"""

import uuid
from datetime import date
from decimal import Decimal
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from engine.af2.ejecuciones import RunError
from engine.models import Af2Run, Af2Statement

AMOUNT = r"^\d{1,14}(\.\d{1,2})?$"
MAX_PER_RUN = 50

Unidad = Literal["moneda", "dias", "fecha"]
Alcance = Literal["conversacion", "propuesta_memoria"]


class StatementIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    user_id: uuid.UUID
    texto: str = Field(min_length=1, max_length=300)
    # Cantidad que dijo la persona, como texto decimal. Sin cantidad, la declaración es solo texto.
    magnitud: str | None = Field(default=None, pattern=AMOUNT)
    unidad: Unidad | None = None
    fecha_referida: date | None = None
    alcance: Alcance = "conversacion"

    def problem(self) -> str | None:
        """Qué falta para que la declaración sea coherente, o None."""
        if self.magnitud is not None and self.unidad is None:
            return "Una cantidad necesita su unidad."
        if self.magnitud is None and self.unidad in ("moneda", "dias"):
            return "Una unidad de cantidad necesita su cantidad."
        if self.unidad == "fecha" and self.fecha_referida is None:
            return "Una declaración de fecha necesita la fecha."
        return None


def store(
    db: Session, tenant: uuid.UUID, run_id: uuid.UUID, payload: StatementIn
) -> dict[str, Any]:
    run = db.execute(
        select(Af2Run.id).where(Af2Run.tenant_id == tenant, Af2Run.id == run_id)
    ).scalar_one_or_none()
    if run is None:
        raise RunError("Ejecución no encontrada.", 404)
    problem = payload.problem()
    if problem:
        raise RunError(problem, 422)
    count = db.execute(
        select(func.count())
        .select_from(Af2Statement)
        .where(Af2Statement.tenant_id == tenant, Af2Statement.run_id == run_id)
    ).scalar_one()
    if count >= MAX_PER_RUN:
        raise RunError(f"Este análisis ya tiene {MAX_PER_RUN} declaraciones.", 422)
    row = Af2Statement(
        tenant_id=tenant,
        run_id=run_id,
        user_id=payload.user_id,
        texto=payload.texto.strip(),
        magnitud=Decimal(payload.magnitud) if payload.magnitud is not None else None,
        unidad=payload.unidad,
        fecha_referida=payload.fecha_referida,
        alcance=payload.alcance,
    )
    db.add(row)
    db.flush()
    db.refresh(row)
    return _json(row)


def list_for_run(db: Session, tenant: uuid.UUID, run_id: uuid.UUID) -> list[dict[str, Any]]:
    run = db.execute(
        select(Af2Run.id).where(Af2Run.tenant_id == tenant, Af2Run.id == run_id)
    ).scalar_one_or_none()
    if run is None:
        raise RunError("Ejecución no encontrada.", 404)
    rows = (
        db.execute(
            select(Af2Statement)
            .where(Af2Statement.tenant_id == tenant, Af2Statement.run_id == run_id)
            .order_by(Af2Statement.created_at, Af2Statement.id)
        )
        .scalars()
        .all()
    )
    return [_json(row) for row in rows]


def _json(row: Af2Statement) -> dict[str, Any]:
    return {
        "id": str(row.id),
        "run_id": str(row.run_id),
        "texto": row.texto,
        "magnitud": None if row.magnitud is None else f"{row.magnitud:.2f}",
        "unidad": row.unidad,
        "fecha_referida": None if row.fecha_referida is None else row.fecha_referida.isoformat(),
        "alcance": row.alcance,
        "creado": row.created_at.isoformat(),
    }
