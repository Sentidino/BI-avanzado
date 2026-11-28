"""Planes del simulador (cabecera) y ajustes del módulo.

Visibilidad: un plan es de quien lo crea. Los demás usuarios del cliente solo lo ven si está
compartido, y entonces solo para leerlo. Para cualquier otro usuario, o desde otro cliente, el plan
no existe (404): no se confirma que exista. Quien llama (la interfaz) ya ha comprobado sesión,
módulo y capacidad; aquí se aplica lo que depende de los datos: cliente, dueño y revisión.
"""

import json
import uuid
from datetime import date
from typing import Any

from sqlalchemy import text
from sqlalchemy.orm import Session

SECTORS = ("comercio", "distribucion", "fabricacion", "servicios")
DEFAULT_SETTINGS: dict[str, Any] = {
    "horizonte": 12,
    "mes_inicio": None,
    "sector": None,
    "compartir_por_defecto": False,
    "ayuda_claude": True,
    "max_escenarios": 20,
    "actualizado": None,
}
MAX_PLANS_PER_TENANT = 500


class SimError(Exception):
    """Error con un mensaje para el usuario y su código HTTP."""

    status = 400

    def __init__(self, message: str) -> None:
        super().__init__(message)
        self.message = message


class NotFound(SimError):
    status = 404


class Forbidden(SimError):
    status = 403


class Conflict(SimError):
    status = 409


# ---------------------------------------------------------------------------------------- ajustes


def get_settings(db: Session, tenant: uuid.UUID) -> dict[str, Any]:
    row = db.execute(
        text(
            "SELECT horizonte, mes_inicio, sector, compartir_por_defecto, ayuda_claude, "
            "max_escenarios, actualizado FROM sim_settings WHERE tenant_id = :t"
        ),
        {"t": tenant},
    ).one_or_none()
    if row is None:
        return dict(DEFAULT_SETTINGS)
    return {
        "horizonte": row[0],
        "mes_inicio": row[1],
        "sector": row[2],
        "compartir_por_defecto": row[3],
        "ayuda_claude": row[4],
        "max_escenarios": row[5],
        "actualizado": row[6].isoformat(),
    }


def save_settings(
    db: Session, tenant: uuid.UUID, values: dict[str, Any], actor: uuid.UUID | None
) -> dict[str, Any]:
    db.execute(
        text(
            "INSERT INTO sim_settings (tenant_id, horizonte, mes_inicio, sector, "
            " compartir_por_defecto, ayuda_claude, max_escenarios, actualizado_por) "
            "VALUES (:t, :h, :m, :s, :c, :a, :x, :u) ON CONFLICT (tenant_id) DO UPDATE SET "
            " horizonte = EXCLUDED.horizonte, mes_inicio = EXCLUDED.mes_inicio, "
            " sector = EXCLUDED.sector, compartir_por_defecto = EXCLUDED.compartir_por_defecto, "
            " ayuda_claude = EXCLUDED.ayuda_claude, max_escenarios = EXCLUDED.max_escenarios, "
            " actualizado = now(), actualizado_por = EXCLUDED.actualizado_por"
        ),
        {
            "t": tenant,
            "h": values["horizonte"],
            "m": values["mes_inicio"],
            "s": values["sector"],
            "c": values["compartir_por_defecto"],
            "a": values["ayuda_claude"],
            "x": values["max_escenarios"],
            "u": _known_user(db, tenant, actor),
        },
    )
    return get_settings(db, tenant)


# ----------------------------------------------------------------------------------------- planes

_COLUMNS = (
    "p.id, p.nombre, p.empresa, c.name, p.anio, p.mes_inicio, p.horizonte, p.origen, p.estado, "
    "p.compartido, p.revision, p.owner_id, u.name, p.created_at, p.updated_at"
)
_FROM = (
    "FROM sim_plans p "
    "LEFT JOIN users u ON u.tenant_id = p.tenant_id AND u.id = p.owner_id "
    "LEFT JOIN raw.res_company c ON c.tenant_id = p.tenant_id AND c.odoo_id = p.empresa"
)
# Lo que ve un usuario: lo suyo y lo compartido de su cliente.
_VISIBLE = "p.tenant_id = :t AND (p.owner_id = :u OR p.compartido)"


def _plan(row: Any, viewer: uuid.UUID) -> dict[str, Any]:
    owner = row[11]
    return {
        "id": row[0],
        "nombre": row[1],
        "empresa": None if row[2] is None else {"id": row[2], "nombre": row[3]},
        "anio": row[4],
        "mes_inicio": row[5],
        "horizonte": row[6],
        "origen": row[7],
        "estado": row[8],
        "compartido": row[9],
        "revision": row[10],
        "propietario": row[12],
        "es_mio": owner is not None and owner == viewer,
        "creado": row[13].isoformat(),
        "actualizado": row[14].isoformat(),
    }


def _known_user(db: Session, tenant: uuid.UUID, user: uuid.UUID | None) -> uuid.UUID | None:
    """Un usuario de otro cliente o inexistente no queda registrado como autor de nada."""
    if user is None:
        return None
    found = db.execute(
        text("SELECT 1 FROM users WHERE tenant_id = :t AND id = :u"), {"t": tenant, "u": user}
    ).first()
    return user if found else None


def _require_user(db: Session, tenant: uuid.UUID, user: uuid.UUID) -> uuid.UUID:
    if _known_user(db, tenant, user) is None:
        # Sin usuario del cliente no hay «mis planes»: es lo mismo que un plan que no existe.
        raise NotFound("Ese usuario no existe en este cliente.")
    return user


def _check_company(db: Session, tenant: uuid.UUID, empresa: int | None, origen: str) -> None:
    if empresa is None:
        if origen == "odoo":
            raise SimError("Para partir de los datos de Odoo hay que elegir una empresa.")
        return
    found = db.execute(
        text("SELECT 1 FROM raw.res_company WHERE tenant_id = :t AND odoo_id = :c"),
        {"t": tenant, "c": empresa},
    ).first()
    if not found:
        raise NotFound("Esa empresa no existe.")


def _event(
    db: Session,
    tenant: uuid.UUID,
    plan_id: int,
    user: uuid.UUID,
    accion: str,
    detalle: dict[str, Any],
) -> None:
    db.execute(
        text(
            "INSERT INTO sim_plan_events (tenant_id, plan_id, user_id, accion, detalle) "
            "VALUES (:t, :p, :u, :a, CAST(:d AS jsonb))"
        ),
        {"t": tenant, "p": plan_id, "u": user, "a": accion, "d": _json(detalle)},
    )


def _json(value: dict[str, Any]) -> str:
    return json.dumps(value, ensure_ascii=False, default=str)


def list_plans(db: Session, tenant: uuid.UUID, user: uuid.UUID) -> dict[str, Any]:
    _require_user(db, tenant, user)
    rows = db.execute(
        text(f"SELECT {_COLUMNS} {_FROM} WHERE {_VISIBLE} ORDER BY p.updated_at DESC, p.id DESC"),
        {"t": tenant, "u": user},
    ).all()
    return {"planes": [_plan(row, user) for row in rows]}


def get_plan(db: Session, tenant: uuid.UUID, plan_id: int, user: uuid.UUID) -> dict[str, Any]:
    _require_user(db, tenant, user)
    row = db.execute(
        text(f"SELECT {_COLUMNS} {_FROM} WHERE {_VISIBLE} AND p.id = :id"),
        {"t": tenant, "u": user, "id": plan_id},
    ).one_or_none()
    if row is None:
        raise NotFound("Ese plan no existe.")
    plan = _plan(row, user)
    events = db.execute(
        text(
            "SELECT e.accion, e.created_at, u.name FROM sim_plan_events e "
            "LEFT JOIN users u ON u.tenant_id = e.tenant_id AND u.id = e.user_id "
            "WHERE e.tenant_id = :t AND e.plan_id = :p ORDER BY e.id DESC LIMIT 20"
        ),
        {"t": tenant, "p": plan_id},
    ).all()
    plan["historial"] = [
        {"accion": e[0], "cuando": e[1].isoformat(), "quien": e[2]} for e in events
    ]
    return plan


def create_plan(
    db: Session, tenant: uuid.UUID, values: dict[str, Any], user: uuid.UUID
) -> dict[str, Any]:
    _require_user(db, tenant, user)
    _check_company(db, tenant, values["empresa"], values["origen"])
    count = db.execute(
        text("SELECT count(*) FROM sim_plans WHERE tenant_id = :t"), {"t": tenant}
    ).scalar_one()
    if count >= MAX_PLANS_PER_TENANT:
        raise SimError(f"Este cliente ya tiene {MAX_PLANS_PER_TENANT} planes: borra alguno antes.")
    plan_id = db.execute(
        text(
            "INSERT INTO sim_plans (tenant_id, owner_id, nombre, empresa, anio, mes_inicio, "
            " horizonte, origen, compartido) "
            "VALUES (:t, :u, :n, :e, :a, :m, :h, :o, :c) RETURNING id"
        ),
        {
            "t": tenant,
            "u": user,
            "n": values["nombre"],
            "e": values["empresa"],
            "a": values["anio"],
            "m": values["mes_inicio"],
            "h": values["horizonte"],
            "o": values["origen"],
            "c": values["compartido"],
        },
    ).scalar_one()
    _event(db, tenant, plan_id, user, "creado", {"origen": values["origen"]})
    return get_plan(db, tenant, plan_id, user)


def _owned(db: Session, tenant: uuid.UUID, plan_id: int, user: uuid.UUID) -> tuple[int, str]:
    """Revisión y estado de un plan que el usuario puede modificar. Si no lo ve, no existe; si lo ve
    porque está compartido, no puede cambiarlo."""
    _require_user(db, tenant, user)
    row = db.execute(
        text(
            "SELECT owner_id, compartido, revision, estado FROM sim_plans "
            "WHERE tenant_id = :t AND id = :id FOR UPDATE"
        ),
        {"t": tenant, "id": plan_id},
    ).one_or_none()
    if row is None or (row[0] != user and not row[1]):
        raise NotFound("Ese plan no existe.")
    if row[0] != user:
        raise Forbidden("Este plan es de otra persona: puedes verlo, pero no cambiarlo.")
    return int(row[2]), str(row[3])


def update_plan(
    db: Session,
    tenant: uuid.UUID,
    plan_id: int,
    values: dict[str, Any],
    revision: int,
    user: uuid.UUID,
) -> dict[str, Any]:
    current, estado = _owned(db, tenant, plan_id, user)
    if current != revision:
        raise Conflict("Alguien ha cambiado este plan mientras lo editabas. Vuelve a abrirlo.")
    if estado == "presupuesto":
        raise SimError("Este plan ya está aprobado como presupuesto y no se puede cambiar.")
    db.execute(
        text(
            "UPDATE sim_plans SET nombre = :n, anio = :a, mes_inicio = :m, horizonte = :h, "
            " compartido = :c, revision = revision + 1, updated_at = now() "
            "WHERE tenant_id = :t AND id = :id"
        ),
        {
            "t": tenant,
            "id": plan_id,
            "n": values["nombre"],
            "a": values["anio"],
            "m": values["mes_inicio"],
            "h": values["horizonte"],
            "c": values["compartido"],
        },
    )
    _event(db, tenant, plan_id, user, "editado", {k: values[k] for k in sorted(values)})
    return get_plan(db, tenant, plan_id, user)


def delete_plan(db: Session, tenant: uuid.UUID, plan_id: int, user: uuid.UUID) -> dict[str, Any]:
    _owned(db, tenant, plan_id, user)
    db.execute(
        text("DELETE FROM sim_plans WHERE tenant_id = :t AND id = :id"),
        {"t": tenant, "id": plan_id},
    )
    return {"borrado": True}


def default_start(settings: dict[str, Any], today: date) -> dict[str, int]:
    """Año y mes con que arranca un plan nuevo: el mes de los ajustes o enero del año siguiente."""
    month = settings["mes_inicio"]
    if month is None:
        return {"anio": today.year + 1, "mes_inicio": 1}
    year = today.year if month > today.month else today.year + 1
    return {"anio": year, "mes_inicio": int(month)}
