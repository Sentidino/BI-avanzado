"""Escenarios guardados del simulador (SIM-6b-a): guardar, listar, borrar y comparar.

Un escenario es una combinación de palancas y sucesos con un nombre, sobre un plan que ya tiene
contenido (el del asistente). Mismas reglas que el plan (`planes.py`): quien lo ve es quien ve el
plan, **solo su dueño guarda y borra**, y para quien no lo ve o desde otro cliente **no existe
(404)**. Guardar un escenario no cambia el plan: no sube su revisión.

- **Validación completa**: las palancas se validan enteras con el modelo del simulador (un decimal
  flotante, un porcentaje fuera de rango o un suceso incompleto se rechazan con su mensaje) y se
  simulan al guardar: nunca se guarda uno que no se pueda calcular.
- **Vigente o no**: al guardar se anota la huella de las entradas (plan, palancas y versión del
  modelo). Si el plan cambia después, el escenario sigue ahí pero se enseña como **no vigente**: sus
  cifras guardadas son las de entonces, no las de hoy.
- **Comparar** (de 2 a 3 del mismo plan) **recalcula siempre con el plan actual**, así que ninguna
  columna enseña cifras viejas como si fueran de hoy; las diferencias son frente al primero y las
  calcula el motor con `Decimal`.
- **Botones rápidos**: prudente, base y optimista a partir de un margen de volumen que elige el
  usuario.
- Un nombre no se repite dentro de un plan (sin distinguir mayúsculas) y hay un máximo por plan, el
  de los ajustes del módulo.
"""

import json
import uuid
from decimal import Decimal
from typing import Any

from pydantic import ValidationError
from sqlalchemy import text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from engine.simulador import contenido, planes
from engine.simulador.laboratorio import SIMULATION_LABEL, differences
from engine.simulador.modelo import Palancas, Plan, input_hash, simular
from engine.simulador.planes import Conflict, NotFound, SimError

MAX_NAME = 80
MIN_COMPARE, MAX_COMPARE = 2, 3
MIN_MARGIN, MAX_MARGIN = Decimal(1), Decimal(50)
QUICK_NAMES = ("Prudente", "Base", "Optimista")

_COLUMNS = "e.id, e.plan_id, e.nombre, e.palancas, e.huella, e.resultado, e.created_at, u.name"
_FROM = (
    "FROM sim_scenarios e JOIN sim_plans p ON p.tenant_id = e.tenant_id AND p.id = e.plan_id "
    "LEFT JOIN users u ON u.tenant_id = e.tenant_id AND u.id = e.created_by"
)


def _name(raw: str) -> str:
    name = " ".join(raw.split())
    if not name:
        raise SimError("Ponle un nombre al escenario.")
    if len(name) > MAX_NAME:
        raise SimError(f"El nombre es demasiado largo (máximo {MAX_NAME} letras).")
    return name


def _levers(raw: dict[str, Any]) -> Palancas:
    try:
        return Palancas.model_validate(raw)
    except ValidationError as error:
        first = error.errors()[0]
        where = ".".join(str(part) for part in first["loc"] if not str(part).isdigit())
        message = str(first["msg"]).removeprefix("Value error, ")
        raise SimError(f"Hay una palanca mal puesta ({where}): {message}") from error


def _simulate(plan: Plan, levers: Palancas) -> dict[str, Any]:
    try:
        return simular(plan, levers)
    except ValueError as error:
        raise SimError(str(error)) from error


def _row(row: Any, current: str | None) -> dict[str, Any]:
    return {
        "id": row[0],
        "plan_id": row[1],
        "nombre": row[2],
        "palancas": row[3],
        "resultado_guardado": row[5],
        "vigente": current is not None and row[4] == current,
        "creado": row[6].isoformat(),
        "creado_por": row[7],
    }


def _plan_of(db: Session, tenant: uuid.UUID, plan_id: int, user: uuid.UUID) -> Plan:
    """El plan guardado de un plan que el usuario ve. Sin contenido no hay escenarios que valgan."""
    return contenido.saved_plan(db, tenant, plan_id, user)[0]


def _fetch(db: Session, tenant: uuid.UUID, ids: list[int], user: uuid.UUID) -> list[Any]:
    """Los escenarios que el usuario ve, en el orden pedido. Si falta alguno, no existe."""
    planes._require_user(db, tenant, user)
    rows = db.execute(
        text(
            f"SELECT {_COLUMNS}, p.owner_id, p.compartido {_FROM} "
            "WHERE e.tenant_id = :t AND e.id = ANY(:ids) "
            "AND (p.owner_id = :u OR p.compartido)"
        ),
        {"t": tenant, "ids": ids, "u": user},
    ).all()
    by_id = {r[0]: r for r in rows}
    if any(i not in by_id for i in ids):
        raise NotFound(
            "Ese escenario no existe." if len(ids) == 1 else "Alguno de esos escenarios no existe."
        )
    return [by_id[i] for i in ids]


def _event(
    db: Session, tenant: uuid.UUID, plan_id: int, user: uuid.UUID, action: str, name: str
) -> None:
    planes._event(db, tenant, plan_id, user, action, {"escenario": name})


def _count(db: Session, tenant: uuid.UUID, plan_id: int) -> int:
    return int(
        db.execute(
            text("SELECT count(*) FROM sim_scenarios WHERE tenant_id = :t AND plan_id = :p"),
            {"t": tenant, "p": plan_id},
        ).scalar_one()
    )


def _insert(
    db: Session,
    tenant: uuid.UUID,
    plan_id: int,
    user: uuid.UUID,
    plan: Plan,
    name: str,
    levers: Palancas,
) -> int:
    result = _simulate(plan, levers)
    try:
        with db.begin_nested():
            created = db.execute(
                text(
                    "INSERT INTO sim_scenarios (tenant_id, plan_id, created_by, nombre, palancas, "
                    "huella, resultado) VALUES (:t, :p, :u, :n, CAST(:l AS jsonb), :h, "
                    "CAST(:r AS jsonb)) RETURNING id"
                ),
                {
                    "t": tenant,
                    "p": plan_id,
                    "u": user,
                    "n": name,
                    "l": json.dumps(levers.model_dump(mode="json")),
                    "h": input_hash(plan, levers),
                    "r": json.dumps(result["indicadores"]),
                },
            ).scalar_one()
    except IntegrityError as error:
        raise Conflict("Ya hay un escenario con ese nombre en este plan.") from error
    _event(db, tenant, plan_id, user, "escenario_creado", name)
    return int(created)


def _limit(db: Session, tenant: uuid.UUID, plan_id: int, adding: int) -> None:
    maximum = int(planes.get_settings(db, tenant)["max_escenarios"])
    if _count(db, tenant, plan_id) + adding > maximum:
        raise Conflict(
            f"Este plan puede tener hasta {maximum} escenarios guardados y no caben más. "
            "Borra alguno para guardar otro."
        )


def list_scenarios(db: Session, tenant: uuid.UUID, plan_id: int, user: uuid.UUID) -> dict[str, Any]:
    header = contenido._header(db, tenant, plan_id, user)
    maximum = int(planes.get_settings(db, tenant)["max_escenarios"])
    base = {"maximo": maximum, "es_mio": header["owner"] == user, "etiqueta": SIMULATION_LABEL}
    try:
        plan = _plan_of(db, tenant, plan_id, user)
    except SimError:
        return {**base, "escenarios": [], "con_contenido": False}
    rows = db.execute(
        text(f"SELECT {_COLUMNS} {_FROM} WHERE e.tenant_id = :t AND e.plan_id = :p ORDER BY e.id"),
        {"t": tenant, "p": plan_id},
    ).all()
    return {
        **base,
        "con_contenido": True,
        "escenarios": [_row(r, input_hash(plan, Palancas.model_validate(r[3]))) for r in rows],
    }


def get_scenario(
    db: Session, tenant: uuid.UUID, scenario_id: int, user: uuid.UUID
) -> dict[str, Any]:
    [row] = _fetch(db, tenant, [scenario_id], user)
    plan = _plan_of(db, tenant, int(row[1]), user)
    return {
        **_row(row, input_hash(plan, Palancas.model_validate(row[3]))),
        "etiqueta": SIMULATION_LABEL,
    }


def create_scenario(
    db: Session, tenant: uuid.UUID, plan_id: int, user: uuid.UUID, name: str, raw: dict[str, Any]
) -> dict[str, Any]:
    planes._owned(db, tenant, plan_id, user)
    plan = _plan_of(db, tenant, plan_id, user)
    clean, levers = _name(name), _levers(raw)
    _limit(db, tenant, plan_id, 1)
    return get_scenario(db, tenant, _insert(db, tenant, plan_id, user, plan, clean, levers), user)


def quick_scenarios(
    db: Session, tenant: uuid.UUID, plan_id: int, user: uuid.UUID, margin: Decimal
) -> dict[str, Any]:
    """Prudente (volumen menos el margen), base (sin tocar nada) y optimista (más el margen)."""
    planes._owned(db, tenant, plan_id, user)
    plan = _plan_of(db, tenant, plan_id, user)
    if not MIN_MARGIN <= margin <= MAX_MARGIN:
        raise SimError("El margen tiene que estar entre el 1 % y el 50 %.")
    taken = {
        r[0].lower()
        for r in db.execute(
            text("SELECT nombre FROM sim_scenarios WHERE tenant_id = :t AND plan_id = :p"),
            {"t": tenant, "p": plan_id},
        ).all()
    }
    clash = [name for name in QUICK_NAMES if name.lower() in taken]
    if clash:
        raise Conflict(
            f"Ya hay escenarios llamados {', '.join(f'«{n}»' for n in clash)}. Bórralos para "
            "crear los tres rápidos, o guarda los tuyos con otro nombre."
        )
    _limit(db, tenant, plan_id, len(QUICK_NAMES))
    volumes = (-margin, Decimal(0), margin)
    for name, volume in zip(QUICK_NAMES, volumes, strict=True):
        levers = (
            Palancas.model_validate({"volumen_pct": str(volume)}) if volume != 0 else Palancas()
        )
        _insert(db, tenant, plan_id, user, plan, name, levers)
    return list_scenarios(db, tenant, plan_id, user)


def delete_scenario(
    db: Session, tenant: uuid.UUID, scenario_id: int, user: uuid.UUID
) -> dict[str, Any]:
    [row] = _fetch(db, tenant, [scenario_id], user)
    plan_id = int(row[1])
    planes._owned(db, tenant, plan_id, user)  # solo el dueño del plan borra
    db.execute(
        text("DELETE FROM sim_scenarios WHERE tenant_id = :t AND id = :id"),
        {"t": tenant, "id": scenario_id},
    )
    _event(db, tenant, plan_id, user, "escenario_borrado", str(row[2]))
    return {"id": scenario_id, "borrado": True}


def compare(db: Session, tenant: uuid.UUID, ids: list[int], user: uuid.UUID) -> dict[str, Any]:
    """De 2 a 3 escenarios del mismo plan, recalculados con el plan actual, frente al primero."""
    if not MIN_COMPARE <= len(ids) <= MAX_COMPARE or len(set(ids)) != len(ids):
        raise SimError(
            f"Elige entre {MIN_COMPARE} y {MAX_COMPARE} escenarios distintos para compararlos."
        )
    rows = _fetch(db, tenant, ids, user)
    if len({int(r[1]) for r in rows}) != 1:
        raise SimError("Solo se pueden comparar escenarios del mismo plan.")
    plan_id = int(rows[0][1])
    plan = _plan_of(db, tenant, plan_id, user)
    runs = [_simulate(plan, Palancas.model_validate(r[3])) for r in rows]
    columns = []
    for index, (row, run) in enumerate(zip(rows, runs, strict=True)):
        levers = Palancas.model_validate(row[3])
        columns.append(
            {
                "id": row[0],
                "nombre": row[2],
                "palancas": row[3],
                "vigente": row[4] == input_hash(plan, levers),
                "indicadores": run["indicadores"],
                "diferencias": None if index == 0 else differences(runs[0], run),
            }
        )
    return {"plan_id": plan_id, "etiqueta": SIMULATION_LABEL, "columnas": columns}
