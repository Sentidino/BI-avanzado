"""Contenido de un plan del simulador (SIM-4a): lo que rellena el asistente y su origen.

Mismas reglas que la cabecera del plan (`planes.py`): es de quien lo crea, los demás solo lo leen si
está compartido y, para quien no lo ve o desde otro cliente, **no existe (404)**. Editar exige la
revisión que se vio (409 si alguien lo cambió) y un plan aprobado como presupuesto no se toca.

El contenido es el `Plan` del simulador (SIM-2). Se **valida entero en cada escritura** con ese
mismo modelo, así que un importe que no sea texto decimal, un porcentaje fuera de rango o una línea
repetida se rechazan con el mensaje del propio modelo. El periodo del contenido tiene que ser el de
la cabecera del plan.

El **origen de cada valor** (`odoo`, `usuario` o `sugerido`) se guarda aparte, por clave
(«ventas.v_equipos», «caja_inicial»…), para que el asistente enseñe «de Odoo» / «tuya» y deje volver
al dato real.
"""

import json
import uuid
from datetime import date
from decimal import Decimal
from typing import Any

from pydantic import ValidationError
from sqlalchemy import text
from sqlalchemy.orm import Session

from engine.bi_plus.errors import AuditError
from engine.bi_plus.escenarios_modelo import cents, money
from engine.simulador import planes
from engine.simulador.coherencia import _annual, coherencia
from engine.simulador.modelo import ZERO, Plan, _sales_plan
from engine.simulador.planes import Conflict, NotFound, SimError
from engine.simulador.punto_partida import punto_de_partida

ORIGINS = ("odoo", "usuario", "sugerido")
STEPS = range(1, 8)
MAX_ORIGINS = 500


def _validate_plan(raw: dict[str, Any]) -> Plan:
    try:
        return Plan.model_validate(raw)
    except ValidationError as error:
        first = error.errors()[0]
        message = str(first["msg"]).removeprefix("Value error, ")
        raise SimError(message) from error


def _validate_origins(origins: dict[str, str]) -> dict[str, str]:
    if len(origins) > MAX_ORIGINS:
        raise SimError("Demasiados valores con origen anotado.")
    for key, value in origins.items():
        if not 0 < len(key) <= 120 or value not in ORIGINS:
            raise SimError("El origen de un valor no es válido (de Odoo, tuyo o sugerido).")
    return origins


def _validate_steps(steps: list[int]) -> list[int]:
    if any(step not in STEPS for step in steps):
        raise SimError("Un paso del asistente no existe (hay siete).")
    return sorted(set(steps))


def _header(db: Session, tenant: uuid.UUID, plan_id: int, user: uuid.UUID) -> dict[str, Any]:
    """Cabecera de un plan que el usuario ve. Si no lo ve, no existe."""
    planes._require_user(db, tenant, user)
    row = db.execute(
        text(
            "SELECT owner_id, compartido, revision, estado, anio, mes_inicio, horizonte, origen, "
            "empresa FROM sim_plans WHERE tenant_id = :t AND id = :id"
        ),
        {"t": tenant, "id": plan_id},
    ).one_or_none()
    if row is None or (row[0] != user and not row[1]):
        raise NotFound("Ese plan no existe.")
    return {
        "owner": row[0],
        "revision": int(row[2]),
        "estado": row[3],
        "anio": row[4],
        "mes_inicio": row[5],
        "horizonte": row[6],
        "origen": row[7],
        "empresa": row[8],
    }


def summary(plan: Plan) -> dict[str, Any]:
    """Totales de los primeros 12 meses por elemento, para que la pantalla no sume importes.

    Ventas por línea, gastos fijos por concepto y coste anual de cada puesto (con su coste de
    empresa). Todo con `Decimal`."""
    months = range(1, min(12, plan.horizonte) + 1)
    sales = {
        line.id: money(sum((_sales_plan(line, t)[0] for t in months), ZERO)) for line in plan.ventas
    }
    return {
        "meses": len(months),
        "ventas": sales,
        "ventas_total": money(sum((Decimal(v) for v in sales.values()), ZERO)),
        "gastos_fijos": {cost.id: money(_annual(cost)) for cost in plan.gastos_fijos},
        "puestos": {
            p.id: money(cents(p.personas * p.sueldo_bruto_anual * (1 + p.coste_empresa_pct / 100)))
            for p in plan.puestos
        },
    }


def get_content(db: Session, tenant: uuid.UUID, plan_id: int, user: uuid.UUID) -> dict[str, Any]:
    header = _header(db, tenant, plan_id, user)
    row = db.execute(
        text(
            "SELECT contenido, origenes, pasos, updated_at FROM sim_plan_contents "
            "WHERE tenant_id = :t AND plan_id = :id"
        ),
        {"t": tenant, "id": plan_id},
    ).one_or_none()
    base = {"plan_id": plan_id, "revision": header["revision"], "es_mio": header["owner"] == user}
    if row is None:
        return {**base, "contenido": None, "origenes": {}, "pasos": [], "coherencia": None}
    plan = Plan.model_validate(row[0])
    return {
        **base,
        "contenido": plan.model_dump(mode="json", exclude_none=True),
        "origenes": row[1],
        "pasos": row[2],
        "actualizado": row[3].isoformat(),
        "coherencia": coherencia(plan),
        "resumen": summary(plan),
    }


def _same_period(plan: Plan, header: dict[str, Any]) -> None:
    if (plan.anio, plan.mes_inicio, plan.horizonte) != (
        header["anio"],
        header["mes_inicio"],
        header["horizonte"],
    ):
        raise SimError(
            "El periodo del contenido no coincide con el del plan "
            f"({header['mes_inicio']:02d}/{header['anio']}, {header['horizonte']} meses). "
            "Cambia el periodo en los datos del plan, no en el contenido."
        )


def _write(
    db: Session,
    tenant: uuid.UUID,
    plan_id: int,
    user: uuid.UUID,
    plan: Plan,
    origins: dict[str, str],
    steps: list[int],
    action: str,
) -> None:
    db.execute(
        text(
            "INSERT INTO sim_plan_contents (plan_id, tenant_id, contenido, origenes, pasos, "
            "updated_by) VALUES (:p, :t, CAST(:c AS jsonb), CAST(:o AS jsonb), CAST(:s AS jsonb), "
            ":u) ON CONFLICT (plan_id) DO UPDATE SET contenido = EXCLUDED.contenido, "
            "origenes = EXCLUDED.origenes, pasos = EXCLUDED.pasos, updated_at = now(), "
            "updated_by = EXCLUDED.updated_by WHERE sim_plan_contents.tenant_id = :t"
        ),
        {
            "p": plan_id,
            "t": tenant,
            "u": user,
            "c": json.dumps(plan.model_dump(mode="json", exclude_none=True)),
            "o": json.dumps(origins, ensure_ascii=False),
            "s": json.dumps(steps),
        },
    )
    db.execute(
        text(
            "UPDATE sim_plans SET revision = revision + 1, updated_at = now() "
            "WHERE tenant_id = :t AND id = :id"
        ),
        {"t": tenant, "id": plan_id},
    )
    planes._event(db, tenant, plan_id, user, action, {"pasos": steps})


def save_content(
    db: Session,
    tenant: uuid.UUID,
    plan_id: int,
    user: uuid.UUID,
    raw_plan: dict[str, Any],
    origins: dict[str, str],
    steps: list[int],
    revision: int,
) -> dict[str, Any]:
    current, estado = planes._owned(db, tenant, plan_id, user)
    if current != revision:
        raise Conflict("Alguien ha cambiado este plan mientras lo editabas. Vuelve a abrirlo.")
    if estado == "presupuesto":
        raise SimError("Este plan ya está aprobado como presupuesto y no se puede cambiar.")
    plan = _validate_plan(raw_plan)
    _same_period(plan, _header(db, tenant, plan_id, user))
    _write(
        db,
        tenant,
        plan_id,
        user,
        plan,
        _validate_origins(origins),
        _validate_steps(steps),
        "contenido",
    )
    return get_content(db, tenant, plan_id, user)


def content_from_odoo(
    db: Session,
    tenant: uuid.UUID,
    plan_id: int,
    user: uuid.UUID,
    revision: int,
    replace: bool,
    today: date,
) -> dict[str, Any]:
    """Rellena el contenido con los últimos 12 meses reales de la empresa del plan (SIM-3).

    No pisa lo que el usuario ya haya rellenado salvo que lo pida (`replace`)."""
    current, estado = planes._owned(db, tenant, plan_id, user)
    if current != revision:
        raise Conflict("Alguien ha cambiado este plan mientras lo editabas. Vuelve a abrirlo.")
    if estado == "presupuesto":
        raise SimError("Este plan ya está aprobado como presupuesto y no se puede cambiar.")
    header = _header(db, tenant, plan_id, user)
    if header["origen"] != "odoo" or header["empresa"] is None:
        raise SimError(
            "Este plan se creó desde cero: no tiene una empresa de Odoo de la que partir."
        )
    exists = db.execute(
        text("SELECT 1 FROM sim_plan_contents WHERE tenant_id = :t AND plan_id = :id"),
        {"t": tenant, "id": plan_id},
    ).one_or_none()
    if exists is not None and not replace:
        raise Conflict(
            "Este plan ya tiene contenido. Si quieres volver a partir de los datos reales, "
            "confirma que quieres reemplazarlo."
        )
    try:
        start = punto_de_partida(
            db,
            tenant,
            int(header["empresa"]),
            None,
            int(header["horizonte"]),
            today,
            (int(header["anio"]), int(header["mes_inicio"])),
        )
    except AuditError as error:
        raise SimError(str(error)) from error
    origins = {k: v for k, v in start["origen"].items() if v in ORIGINS}
    _write(
        db,
        tenant,
        plan_id,
        user,
        Plan.model_validate(start["plan"]),
        origins,
        [],
        "contenido_desde_odoo",
    )
    result = get_content(db, tenant, plan_id, user)
    result["avisos_de_odoo"] = start["avisos"]
    result["fiable"] = start["fiable"]
    return result


def reference(
    db: Session, tenant: uuid.UUID, plan_id: int, user: uuid.UUID, today: date
) -> dict[str, Any]:
    """Los últimos 12 meses reales de la empresa del plan, alineados con su periodo.

    Sirve al asistente para «volver al dato real» y «no lo sé», y para comparar. No guarda nada."""
    header = _header(db, tenant, plan_id, user)
    if header["origen"] != "odoo" or header["empresa"] is None:
        raise SimError("Este plan se creó desde cero: no tiene datos de Odoo con los que comparar.")
    try:
        start = punto_de_partida(
            db,
            tenant,
            int(header["empresa"]),
            None,
            int(header["horizonte"]),
            today,
            (int(header["anio"]), int(header["mes_inicio"])),
        )
    except AuditError as error:
        raise SimError(str(error)) from error
    return {
        "plan": start["plan"],
        "origen": start["origen"],
        "avisos": start["avisos"],
        "fiable": start["fiable"],
        "corte": start["corte"],
        "resumen": summary(Plan.model_validate(start["plan"])),
        "proveedores_principales": start["proveedores_principales"],
    }


def saved_plan(
    db: Session, tenant: uuid.UUID, plan_id: int, user: uuid.UUID
) -> tuple[Plan, int | None, int]:
    """El plan guardado de un plan visible, con su empresa de Odoo (si tiene) y su duración."""
    header = _header(db, tenant, plan_id, user)
    row = db.execute(
        text("SELECT contenido FROM sim_plan_contents WHERE tenant_id = :t AND plan_id = :id"),
        {"t": tenant, "id": plan_id},
    ).one_or_none()
    if row is None:
        raise SimError("Este plan todavía no tiene contenido: rellénalo con el asistente.")
    company = None if header["empresa"] is None else int(header["empresa"])
    return Plan.model_validate(row[0]), company, int(header["horizonte"])
