"""Plan de mejora de Sentidiño BI+ (fase 04b): acciones, cuantificación y cartera.

El motor calcula todas las cifras con `Decimal`; la interfaz y el asistente solo las muestran.

- **Cuantificación de una acción**: el beneficio bruto anual se prorratea por los meses de efecto
  del primer año (desde `mes_inicio_efecto` hasta diciembre); al coste inicial se suma el coste
  recurrente de esos meses. Beneficio anualizado = bruto anual - coste recurrente anual (sin el
  coste inicial, que es único). Ejemplo de la especificación: ahorro anual 60.000, coste inicial
  15.000 y efecto desde julio dan 30.000 brutos y 15.000 netos en el primer año.
- **Cartera sin doble conteo**: las acciones que comparten `grupo_solape` comparten base de
  ahorro. De cada grupo solo cuenta la de mayor beneficio neto del primer año; las demás se
  muestran como «no sumadas». Es una regla conservadora y visible, no una suma.
- **Previsto y realizado aparte**: lo verificado (estado `verificada`, con su resultado y su
  fecha) nunca se mezcla con lo previsto.
"""

import uuid
from collections import defaultdict
from datetime import date
from decimal import ROUND_HALF_EVEN, Decimal
from typing import Any

from sqlalchemy import CursorResult, text
from sqlalchemy.orm import Session

from engine.bi_plus.errors import AuditError, Conflict, NotFound

CENT = Decimal("0.01")
ZERO = Decimal(0)
OPEN_STATES = ("propuesta", "aprobada", "en_curso", "completada")
TRANSITIONS: dict[str, tuple[str, ...]] = {
    "propuesta": ("aprobada", "descartada"),
    "aprobada": ("en_curso", "descartada"),
    "en_curso": ("completada", "descartada"),
    "completada": ("verificada", "descartada"),
    "descartada": ("propuesta",),
    "verificada": (),
}
EDITABLE = ("propuesta", "aprobada", "en_curso")
COLUMNS = (
    "a.id, a.titulo, a.problema, a.hipotesis_causal, a.acciones, a.hallazgo_id, a.responsable_id, "
    "u.name, a.vence, a.prioridad, a.esfuerzo, a.confianza, a.beneficio_bruto_anual, "
    "a.coste_inicial, a.coste_recurrente_anual, a.mes_inicio_efecto, a.grupo_solape, "
    "a.metrica_validacion, a.limitaciones, a.estado, a.resultado_verificado, "
    "a.fecha_verificacion, a.revision, a.actualizado"
)
FIELDS = (
    "titulo",
    "problema",
    "hipotesis_causal",
    "acciones",
    "prioridad",
    "esfuerzo",
    "confianza",
    "beneficio_bruto_anual",
    "coste_inicial",
    "coste_recurrente_anual",
    "mes_inicio_efecto",
    "grupo_solape",
    "metrica_validacion",
    "limitaciones",
    "vence",
    "responsable_id",
    "hallazgo_id",
)


def _cents(value: Decimal) -> Decimal:
    return value.quantize(CENT, rounding=ROUND_HALF_EVEN)


def money(value: Decimal) -> str:
    return format(_cents(value), "f")


def quantify(
    gross_year: Decimal, initial: Decimal, recurring_year: Decimal, start_month: int
) -> dict[str, str]:
    """Efecto de una acción en el primer año y anualizado."""
    months = 13 - start_month
    gross_first = gross_year * months / 12
    cost_first = initial + recurring_year * months / 12
    return {
        "meses_efecto_primer_anio": str(months),
        "bruto_primer_anio": money(gross_first),
        "coste_primer_anio": money(cost_first),
        "neto_primer_anio": money(_cents(gross_first) - _cents(cost_first)),
        "neto_anualizado": money(gross_year - recurring_year),
    }


def _row(row: Any) -> dict[str, Any]:
    gross, initial, recurring = Decimal(row[12]), Decimal(row[13]), Decimal(row[14])
    return {
        "id": int(row[0]),
        "titulo": row[1],
        "problema": row[2],
        "hipotesis_causal": row[3],
        "acciones": row[4],
        "hallazgo_id": row[5],
        "responsable_id": str(row[6]) if row[6] else None,
        "responsable": row[7],
        "vence": row[8].isoformat() if row[8] else None,
        "prioridad": row[9],
        "esfuerzo": row[10],
        "confianza": row[11],
        "beneficio_bruto_anual": money(gross),
        "coste_inicial": money(initial),
        "coste_recurrente_anual": money(recurring),
        "mes_inicio_efecto": int(row[15]),
        "grupo_solape": row[16],
        "metrica_validacion": row[17],
        "limitaciones": row[18],
        "estado": row[19],
        "resultado_verificado": None if row[20] is None else money(Decimal(row[20])),
        "fecha_verificacion": row[21].isoformat() if row[21] else None,
        "revision": int(row[22]),
        "actualizado": row[23].isoformat(),
        "cuantificacion": quantify(gross, initial, recurring, int(row[15])),
        "transiciones": list(TRANSITIONS.get(row[19], ())),
    }


def portfolio(actions: list[dict[str, Any]]) -> dict[str, Any]:
    """Cartera de medidas: previsto y realizado aparte, y sin sumar las que comparten base."""
    expected = [a for a in actions if a["estado"] in OPEN_STATES]
    realized = [a for a in actions if a["estado"] == "verificada"]

    def pick(
        group: list[dict[str, Any]], value: Any
    ) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
        counted: list[dict[str, Any]] = []
        shared: dict[str, list[dict[str, Any]]] = defaultdict(list)
        for action in group:
            key = action["grupo_solape"]
            if key:
                shared[key].append(action)
            else:
                counted.append(action)
        skipped: list[dict[str, Any]] = []
        for members in shared.values():
            ordered = sorted(members, key=lambda a: (-value(a), a["id"]))
            counted.append(ordered[0])
            skipped.extend(ordered[1:])
        return counted, skipped

    def net_first(a: dict[str, Any]) -> Decimal:
        return Decimal(a["cuantificacion"]["neto_primer_anio"])

    counted, skipped = pick(expected, net_first)
    verified, verified_skipped = pick(realized, lambda a: Decimal(a["resultado_verificado"] or 0))
    return {
        "previsto": {
            "acciones": len(expected),
            "sumadas": len(counted),
            "no_sumadas_por_solape": [
                {"id": a["id"], "titulo": a["titulo"], "grupo": a["grupo_solape"]} for a in skipped
            ],
            "bruto_primer_anio": money(
                sum((Decimal(a["cuantificacion"]["bruto_primer_anio"]) for a in counted), ZERO)
            ),
            "neto_primer_anio": money(sum((net_first(a) for a in counted), ZERO)),
            "neto_anualizado": money(
                sum((Decimal(a["cuantificacion"]["neto_anualizado"]) for a in counted), ZERO)
            ),
            "coste_inicial": money(sum((Decimal(a["coste_inicial"]) for a in counted), ZERO)),
        },
        "realizado": {
            "acciones": len(realized),
            "sumadas": len(verified),
            "no_sumadas_por_solape": [
                {"id": a["id"], "titulo": a["titulo"], "grupo": a["grupo_solape"]}
                for a in verified_skipped
            ],
            "resultado_verificado": money(
                sum((Decimal(a["resultado_verificado"] or 0) for a in verified), ZERO)
            ),
        },
        "politica": (
            "Las acciones con el mismo grupo de solape comparten base de ahorro: de cada grupo solo"
            " cuenta la de mayor beneficio neto del primer año. Lo previsto y lo verificado no se"
            " mezclan."
        ),
    }


def list_plan(db: Session, tenant: uuid.UUID, states: list[str] | None = None) -> dict[str, Any]:
    rows = db.execute(
        text(
            f"SELECT {COLUMNS} FROM improvement_actions a "  # noqa: S608
            "LEFT JOIN users u ON u.id = a.responsable_id WHERE a.tenant_id = :t "
            "ORDER BY CASE a.prioridad WHEN 'alta' THEN 0 WHEN 'media' THEN 1 ELSE 2 END, "
            "a.vence NULLS LAST, a.id"
        ),
        {"t": tenant},
    ).all()
    actions = [_row(r) for r in rows]
    shown = [a for a in actions if not states or a["estado"] in states]
    return {"acciones": shown, "cartera": portfolio(actions)}


def get_action(db: Session, tenant: uuid.UUID, action_id: int) -> dict[str, Any]:
    row = db.execute(
        text(
            f"SELECT {COLUMNS} FROM improvement_actions a "  # noqa: S608
            "LEFT JOIN users u ON u.id = a.responsable_id WHERE a.tenant_id = :t AND a.id = :i"
        ),
        {"t": tenant, "i": action_id},
    ).one_or_none()
    if row is None:
        raise NotFound("Esa acción no existe.")
    return _row(row)


def _check_owner(db: Session, tenant: uuid.UUID, owner: uuid.UUID | None) -> None:
    if (
        owner is not None
        and not db.execute(
            text("SELECT 1 FROM users WHERE id = :u AND tenant_id = :t AND active"),
            {"u": owner, "t": tenant},
        ).scalar_one_or_none()
    ):
        raise AuditError("Ese responsable no es un usuario activo de este cliente.")


def _check_finding(db: Session, tenant: uuid.UUID, finding: int | None) -> None:
    if (
        finding is not None
        and not db.execute(
            text("SELECT 1 FROM audit_findings WHERE id = :i AND tenant_id = :t"),
            {"i": finding, "t": tenant},
        ).scalar_one_or_none()
    ):
        raise AuditError("Ese hallazgo no existe.")


def create_action(db: Session, tenant: uuid.UUID, values: dict[str, Any]) -> dict[str, Any]:
    _check_owner(db, tenant, values.get("responsable_id"))
    _check_finding(db, tenant, values.get("hallazgo_id"))
    columns = [f for f in FIELDS if f in values]
    new_id = db.execute(
        text(
            f"INSERT INTO improvement_actions (tenant_id, {', '.join(columns)}) "  # noqa: S608
            f"VALUES (:tenant, {', '.join(':' + c for c in columns)}) RETURNING id"
        ),
        {"tenant": tenant, **{c: values[c] for c in columns}},
    ).scalar_one()
    return get_action(db, tenant, int(new_id))


def update_action(
    db: Session, tenant: uuid.UUID, action_id: int, values: dict[str, Any], revision: int
) -> dict[str, Any]:
    current = get_action(db, tenant, action_id)
    if current["revision"] != revision:
        raise Conflict("La acción ha cambiado desde que la abriste: vuelve a cargarla.")
    if current["estado"] not in EDITABLE:
        raise AuditError("Solo se edita una acción propuesta, aprobada o en curso.")
    _check_owner(db, tenant, values.get("responsable_id"))
    _check_finding(db, tenant, values.get("hallazgo_id"))
    columns = [f for f in FIELDS if f in values]
    updated = db.execute(
        text(
            f"UPDATE improvement_actions SET {', '.join(c + ' = :' + c for c in columns)}, "  # noqa: S608
            "revision = revision + 1, actualizado = now() "
            "WHERE tenant_id = :tenant AND id = :id AND revision = :rev"
        ),
        {"tenant": tenant, "id": action_id, "rev": revision, **{c: values[c] for c in columns}},
    )
    if not isinstance(updated, CursorResult) or updated.rowcount != 1:
        raise Conflict("La acción ha cambiado desde que la abriste: vuelve a cargarla.")
    return get_action(db, tenant, action_id)


def change_state(
    db: Session,
    tenant: uuid.UUID,
    action_id: int,
    state: str,
    revision: int,
    verified_result: Decimal | None,
    verified_on: date | None,
) -> dict[str, Any]:
    current = get_action(db, tenant, action_id)
    if current["revision"] != revision:
        raise Conflict("La acción ha cambiado desde que la abriste: vuelve a cargarla.")
    if state not in current["transiciones"]:
        raise AuditError(f"Desde «{current['estado']}» no se puede pasar a «{state}».")
    if state == "verificada" and (verified_result is None or verified_on is None):
        raise AuditError(
            "Verificar una acción exige el resultado medido y la fecha de verificación."
        )
    updated = db.execute(
        text(
            "UPDATE improvement_actions SET estado = :s, revision = revision + 1, "
            "actualizado = now(), resultado_verificado = :r, fecha_verificacion = :d "
            "WHERE tenant_id = :t AND id = :i AND revision = :rev"
        ),
        {
            "s": state,
            "t": tenant,
            "i": action_id,
            "rev": revision,
            "r": verified_result if state == "verificada" else None,
            "d": verified_on if state == "verificada" else None,
        },
    )
    if not isinstance(updated, CursorResult) or updated.rowcount != 1:
        raise Conflict("La acción ha cambiado desde que la abriste: vuelve a cargarla.")
    return get_action(db, tenant, action_id)
