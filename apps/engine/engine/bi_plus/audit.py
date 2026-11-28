"""Ejecución de los controles, hallazgos y su ciclo de vida (Sentidiño BI+, auditoría contable).

- Una ejecución trabaja sobre la última sincronización completada (el «corte» de datos) y no se
  repite si nada cambia: la clave junta sincronización, versión del catálogo, versión de las
  reglas y día de corte. Repetirla devuelve la misma ejecución, con las mismas cifras.
- Cada regla deja su resultado con la población elegible, la evaluada y las excepciones. Sin
  ejecutar no hay «conforme».
- Un hallazgo se reconoce por una huella estable (regla, empresa y tipo). Si un hallazgo cerrado
  reaparece, se reabre; si desaparece, no se da por resuelto: la pantalla dice que no ha vuelto a
  salir y quien lo revisa lo cierra con evidencia.
- La historia de cada hallazgo son eventos que solo se añaden.
"""

import hashlib
import uuid
from datetime import date
from typing import Any, cast

from sqlalchemy import CursorResult, text
from sqlalchemy.orm import Session

from engine.bi_plus.controls import data_cut, load_controls
from engine.bi_plus.errors import AuditError as AuditError
from engine.bi_plus.errors import Conflict as Conflict
from engine.bi_plus.errors import NoSnapshot as NoSnapshot
from engine.bi_plus.errors import NotFound as NotFound
from engine.bi_plus.rules import (
    MAX_CASES,
    RULES,
    RULES_VERSION,
    Group,
    Outcome,
    Rule,
    evidence_hash,
)
from engine.db import limit_statement_time

RESULT_LABELS = {
    "PASS": "conforme",
    "FAIL": "incidencia",
    "REVIEW": "revision",
    "NOT_TESTED": "no_probado",
    "NOT_APPLICABLE": "no_aplica",
}
MIN_REASON = 10  # letras mínimas del motivo de un descarte o de un cierre sin reejecución

# Estado de un hallazgo → a cuáles puede pasar. Reabrir es siempre a «abierto».
TRANSITIONS: dict[str, tuple[str, ...]] = {
    "abierto": ("en_revision",),
    "en_revision": ("confirmado", "descartado"),
    "confirmado": ("accion_pendiente",),
    "accion_pendiente": ("pendiente_verificacion",),
    "pendiente_verificacion": ("cerrado", "accion_pendiente"),
    "descartado": ("abierto",),
    "cerrado": ("abierto",),
}
SEVERITY_ORDER = (
    "CASE f.severidad WHEN 'critica' THEN 0 WHEN 'alta' THEN 1 WHEN 'media' THEN 2 ELSE 3 END"
)
ORDERS = {
    "severidad": f"{SEVERITY_ORDER}, f.importe_observado DESC NULLS LAST, f.id",
    "importe": "f.importe_observado DESC NULLS LAST, f.id",
    "actualizado": "f.actualizado DESC, f.id",
}


# Todo lo que cambia el resultado de un control sin venir de la sincronización. Cada consulta
# devuelve una sola cadena estable para el cliente; juntas forman la huella de configuración.
# Al añadir una tabla que un control lea (parámetros, declaraciones…), se añade aquí su consulta.
CONFIG_SOURCES: tuple[tuple[str, str], ...] = (
    (
        "ajustes_auditoria",
        "SELECT COALESCE(string_agg(materialidad::text || '/' || marco, ''), '') "
        "FROM audit_settings WHERE tenant_id = :t",
    ),
    (
        "plan_de_cuentas",
        "SELECT COALESCE(md5(string_agg(cuenta_id::text || ':' || COALESCE(linea, ''), ',' "
        "ORDER BY cuenta_id)), '') FROM account_lines WHERE tenant_id = :t",
    ),
    (
        "ajustes_fiscales",
        "SELECT COALESCE(md5(string_agg(concat_ws('/', empresa_id::text, vigente_desde::text, "
        "territorio, criterio_caja::text, sii::text, prorrata::text), ',' "
        "ORDER BY empresa_id, vigente_desde)), '') FROM tax_profiles WHERE tenant_id = :t",
    ),
    (
        "ajustes_de_parametros",
        "SELECT COALESCE(md5(string_agg(concat_ws(':', id::text, parametro, empresa_id::text, "
        "valor::text, vigente_desde::text, vigente_hasta::text, (anulado IS NOT NULL)::text), "
        "',' ORDER BY id)), '') FROM tax_parameter_overrides WHERE tenant_id = :t",
    ),
    (
        "casillas_de_declaraciones",
        "SELECT COALESCE(md5(string_agg(concat_ws(':', id::text, modelo, concepto, "
        "casillas::text, cuentas::text, vigente_desde::text), ',' ORDER BY id)), '') "
        "FROM tax_box_map WHERE tenant_id = :t",
    ),
    (
        "ajustes_de_sociedades",
        "SELECT COALESCE(md5(string_agg(concat_ws(':', id::text, empresa_id::text, "
        "ejercicio::text, tipo, importe::text, (anulado IS NOT NULL)::text), ',' "
        "ORDER BY id)), '') "
        "FROM tax_adjustments WHERE tenant_id = :t",
    ),
    (
        "declaraciones",
        "SELECT COALESCE(md5(string_agg(concat_ws(':', d.id::text, (d.anulado IS NOT NULL)::text, "
        "(SELECT md5(string_agg(b.casilla || '=' || b.importe::text, ',' ORDER BY b.casilla)) "
        "FROM tax_declaration_boxes b WHERE b.declaracion_id = d.id)), ',' ORDER BY d.id)), '') "
        "FROM tax_declarations d WHERE d.tenant_id = :t",
    ),
    (
        "reglas_fiscales",
        "SELECT COALESCE(md5(string_agg(concat_ws(':', rule_id, version::text, status, "
        "jurisdiction, effective_from::text, effective_to::text), ',' ORDER BY rule_id, version)), "
        "'') FROM tax_rules WHERE tenant_id = :t",
    ),
)


def config_fingerprint(db: Session, tenant: uuid.UUID) -> str:
    """Huella de la configuración y la evidencia externa que usan los controles.

    Entra en la clave de la ejecución: si hoy cambia la materialidad, el plan de cuentas, el
    territorio o una regla, la siguiente revisión es una ejecución nueva y no la de antes.
    """
    parts = [
        f"{name}={db.execute(text(sql), {'t': tenant}).scalar_one()}"
        for name, sql in CONFIG_SOURCES
    ]
    return hashlib.sha256("\n".join(parts).encode()).hexdigest()[:16]


def run_key(db: Session, tenant: uuid.UUID, sync_id: int | None, today: date) -> str:
    """Clave de idempotencia: mismos datos, reglas, día y configuración, misma ejecución."""
    return "|".join(
        (
            str(sync_id),
            str(load_controls().version),
            RULES_VERSION,
            today.isoformat(),
            config_fingerprint(db, tenant),
        )
    )


def _result_state(outcome: Outcome) -> str:
    if outcome.forzado:
        return outcome.forzado
    if outcome.grupos:
        return "FAIL" if any(g.estado_regla == "FAIL" for g in outcome.grupos) else "REVIEW"
    # Conforme solo si se evaluó toda la población.
    return (
        "PASS" if outcome.poblacion > 0 and outcome.evaluados == outcome.poblacion else "NOT_TESTED"
    )


def _unreconciled(db: Session, tenant: uuid.UUID) -> bool:
    return bool(
        db.execute(
            text(
                "SELECT count(*) FROM reconciliations WHERE tenant_id = :t AND NOT ok "
                "AND run_id = (SELECT max(run_id) FROM reconciliations WHERE tenant_id = :t)"
            ),
            {"t": tenant},
        ).scalar_one()
    )


def _store_group(db: Session, tenant: uuid.UUID, run_id: int, rule: Rule, group: Group) -> None:
    group.regla = rule.id
    new_hash = evidence_hash(group.casos)
    existing = db.execute(
        text(
            "SELECT id, estado, huella_evidencia FROM audit_findings "
            "WHERE tenant_id = :t AND huella = :h"
        ),
        {"t": tenant, "h": group.huella},
    ).one_or_none()
    values = {
        "t": tenant,
        "run": run_id,
        "huella": group.huella,
        "regla": rule.id,
        "version": rule.version,
        "empresa": group.empresa_id,
        "titulo": group.titulo,
        "naturaleza": group.naturaleza,
        "severidad": group.severidad,
        "confianza": group.confianza,
        "importe": group.importe_observado,
        "hechos": _json(group.hechos),
        "hipotesis": _json(group.hipotesis),
        "falta": _json(group.falta_evidencia),
        "impacto": _json(group.impacto),
        "propuesta": group.propuesta,
        "prueba": group.prueba_cierre,
        "evidencia": new_hash,
    }
    if existing is None:
        finding_id = int(
            db.execute(
                text(
                    "INSERT INTO audit_findings (tenant_id, huella, regla, regla_version,"
                    " empresa_id, "
                    " titulo, naturaleza, severidad, confianza, importe_observado, "
                    "hechos, hipotesis, "
                    " falta_evidencia, impacto, propuesta, prueba_cierre, huella_evidencia, "
                    " primera_ejecucion_id, ultima_ejecucion_id) "
                    "VALUES (:t, :huella, :regla, :version, :empresa, :titulo, :naturaleza, "
                    " :severidad, :confianza, :importe, CAST(:hechos AS jsonb), "
                    " CAST(:hipotesis AS jsonb), CAST(:falta AS jsonb), CAST(:impacto AS jsonb), "
                    " :propuesta, :prueba, :evidencia, :run, :run) RETURNING id"
                ),
                values,
            ).scalar_one()
        )
        _event(db, tenant, finding_id, "detectado", None, "abierto", None, run_id)
    else:
        finding_id, state, old_hash = int(existing[0]), existing[1], existing[2]
        reopen = state == "cerrado" or (state == "descartado" and old_hash != new_hash)
        db.execute(
            text(
                "UPDATE audit_findings SET regla_version = :version, titulo = :titulo, "
                " naturaleza = :naturaleza, severidad = :severidad, confianza = :confianza, "
                " importe_observado = :importe, hechos = CAST(:hechos AS jsonb), "
                " hipotesis = CAST(:hipotesis AS jsonb), falta_evidencia = CAST(:falta AS jsonb), "
                " impacto = CAST(:impacto AS jsonb), propuesta = :propuesta, "
                " prueba_cierre = :prueba, huella_evidencia = :evidencia, "
                " ultima_ejecucion_id = :run, actualizado = now() "
                "WHERE tenant_id = :t AND id = :id"
            ),
            {**values, "id": finding_id},
        )
        if reopen:
            reason = (
                f"Volvió a aparecer en la ejecución {run_id}."
                if state == "cerrado"
                else f"En la ejecución {run_id} aparecen casos distintos de los descartados."
            )
            db.execute(
                text(
                    "UPDATE audit_findings SET estado = 'abierto', revision = revision + 1 "
                    "WHERE tenant_id = :t AND id = :id"
                ),
                {"t": tenant, "id": finding_id},
            )
            _event(db, tenant, finding_id, "reaparece", state, "abierto", reason, run_id)
    db.execute(
        text("DELETE FROM audit_evidence WHERE tenant_id = :t AND finding_id = :f"),
        {"t": tenant, "f": finding_id},
    )
    for case in group.casos[:MAX_CASES]:
        db.execute(
            text(
                "INSERT INTO audit_evidence (tenant_id, finding_id, modelo, registro_id, "
                "referencia, "
                " fecha, importe) VALUES (:t, :f, :m, :r, :ref, :d, :i) "
                "ON CONFLICT DO NOTHING"
            ),
            {
                "t": tenant,
                "f": finding_id,
                "m": case.modelo,
                "r": case.registro_id,
                "ref": case.referencia,
                "d": case.fecha,
                "i": case.importe,
            },
        )


def _json(value: Any) -> str:
    import json

    return json.dumps(value, ensure_ascii=False)


def _event(
    db: Session,
    tenant: uuid.UUID,
    finding_id: int,
    kind: str,
    before: str | None,
    after: str | None,
    reason: str | None,
    run_id: int | None = None,
    actor: uuid.UUID | None = None,
) -> None:
    db.execute(
        text(
            "INSERT INTO audit_finding_events (tenant_id, finding_id, actor_id, tipo, "
            " estado_anterior, estado_nuevo, motivo, run_id) "
            "VALUES (:t, :f, :a, :k, :b, :n, :m, :r)"
        ),
        {
            "t": tenant,
            "f": finding_id,
            "a": actor,
            "k": kind,
            "b": before,
            "n": after,
            "m": reason,
            "r": run_id,
        },
    )


def run_audit(
    db: Session,
    tenant: uuid.UUID,
    today: date,
    user_id: uuid.UUID | None = None,
    rules: dict[str, Rule] | None = None,
) -> dict[str, Any]:
    limit_statement_time(db)
    chosen = rules if rules is not None else RULES
    cut = data_cut(db, tenant)
    if cut["sincronizacion_id"] is None:
        raise NoSnapshot("Todavía no hay una sincronización completada: no hay datos que revisar.")
    catalog = load_controls().version
    key = run_key(db, tenant, cut["sincronizacion_id"], today)
    created = db.execute(
        text(
            "INSERT INTO audit_runs (tenant_id, sync_run_id, clave, corte, version_catalogo, "
            " version_reglas, iniciado_por) VALUES (:t, :s, :k, :c, :v, :r, :u) "
            "ON CONFLICT (tenant_id, clave) DO NOTHING RETURNING id"
        ),
        {
            "t": tenant,
            "s": cut["sincronizacion_id"],
            "k": key,
            "c": today,
            "v": catalog,
            "r": RULES_VERSION,
            "u": user_id,
        },
    ).one_or_none()
    if created is None:
        existing = db.execute(
            text("SELECT id, estado FROM audit_runs WHERE tenant_id = :t AND clave = :k"),
            {"t": tenant, "k": key},
        ).one()
        if existing[1] != "error":
            return {**run_summary(db, tenant, int(existing[0])), "reutilizada": True}
        db.execute(
            text(
                "UPDATE audit_runs SET estado = 'en_curso', error = NULL, iniciado = now() "
                "WHERE tenant_id = :t AND id = :i"
            ),
            {"t": tenant, "i": existing[0]},
        )
        run_id = int(existing[0])
        db.execute(
            text("DELETE FROM audit_rule_results WHERE tenant_id = :t AND run_id = :i"),
            {"t": tenant, "i": run_id},
        )
    else:
        run_id = int(created[0])

    blocked = _unreconciled(db, tenant)
    for rule in chosen.values():
        if rule.needs_reconciled and blocked:
            outcome = Outcome(
                0,
                0,
                motivo=(
                    "El último cuadre con Odoo tiene diferencias: no se concluye hasta resolverlas."
                ),
                forzado="NOT_TESTED",
            )
        else:
            outcome = rule.run(db, tenant, today)
        db.execute(
            text(
                "INSERT INTO audit_rule_results (tenant_id, run_id, regla, version, "
                "estado, poblacion, "
                " evaluados, excepciones, motivo) VALUES (:t, :r, :id, :v, :e, :p, :ev, :x, :m)"
            ),
            {
                "t": tenant,
                "r": run_id,
                "id": rule.id,
                "v": rule.version,
                "e": _result_state(outcome),
                "p": outcome.poblacion,
                "ev": outcome.evaluados,
                "x": sum(g.total_casos or len(g.casos) for g in outcome.grupos),
                "m": outcome.motivo,
            },
        )
        for group in outcome.grupos:
            _store_group(db, tenant, run_id, rule, group)
    db.execute(
        text(
            "UPDATE audit_runs SET estado = 'completa', finalizado = now() "
            "WHERE tenant_id = :t AND id = :i"
        ),
        {"t": tenant, "i": run_id},
    )
    return {**run_summary(db, tenant, run_id), "reutilizada": False}


def record_failure(db: Session, tenant: uuid.UUID, today: date, error: Exception) -> None:
    """Deja constancia de una ejecución que falló, sin el detalle técnico del error."""
    cut = data_cut(db, tenant)
    key = run_key(db, tenant, cut["sincronizacion_id"], today)
    db.execute(
        text(
            "INSERT INTO audit_runs (tenant_id, sync_run_id, clave, corte, version_catalogo, "
            " version_reglas, estado, finalizado, error) "
            "VALUES (:t, :s, :k, :c, :v, :r, 'error', now(), :e) "
            "ON CONFLICT (tenant_id, clave) DO UPDATE SET estado = 'error', finalizado = now(), "
            " error = EXCLUDED.error"
        ),
        {
            "t": tenant,
            "s": cut["sincronizacion_id"],
            "k": key,
            "c": today,
            "v": load_controls().version,
            "r": RULES_VERSION,
            "e": type(error).__name__,
        },
    )


def run_summary(db: Session, tenant: uuid.UUID, run_id: int) -> dict[str, Any]:
    run = db.execute(
        text(
            "SELECT id, estado, corte, sync_run_id, version_catalogo, version_reglas, iniciado, "
            "       finalizado FROM audit_runs WHERE tenant_id = :t AND id = :i"
        ),
        {"t": tenant, "i": run_id},
    ).one()
    names = {c.id: c.nombre for c in load_controls().controles}
    results = [
        {
            "regla": r[0],
            "nombre": names.get(r[0], r[0]),
            "estado": RESULT_LABELS[r[1]],
            "poblacion": int(r[2]),
            "evaluados": int(r[3]),
            "excepciones": int(r[4]),
            "motivo": r[5],
        }
        for r in db.execute(
            text(
                "SELECT regla, estado, poblacion, evaluados, excepciones, motivo "
                "FROM audit_rule_results WHERE tenant_id = :t AND run_id = :i ORDER BY regla"
            ),
            {"t": tenant, "i": run_id},
        )
    ]
    states = [r["estado"] for r in results]
    executed = sum(1 for s in states if s in ("conforme", "incidencia", "revision"))
    total = len(load_controls().controles)
    return {
        "id": int(run[0]),
        "estado": run[1],
        "corte": run[2].isoformat(),
        "sincronizacion_id": run[3],
        "version_catalogo": int(run[4]),
        "version_reglas": run[5],
        "iniciado": run[6].isoformat(),
        "finalizado": run[7].isoformat() if run[7] else None,
        "resultados": results,
        "cobertura": {
            "total": total,
            "ejecutados": executed,
            "conformes": states.count("conforme"),
            "incidencias": states.count("incidencia"),
            "revision": states.count("revision"),
            "sin_resultado": total - executed,
        },
    }


def latest_run(db: Session, tenant: uuid.UUID) -> dict[str, Any] | None:
    row = db.execute(
        text(
            "SELECT id FROM audit_runs WHERE tenant_id = :t AND estado = 'completa' "
            "ORDER BY id DESC LIMIT 1"
        ),
        {"t": tenant},
    ).one_or_none()
    return run_summary(db, tenant, int(row[0])) if row else None


def _latest_id(db: Session, tenant: uuid.UUID) -> int | None:
    value = db.execute(
        text("SELECT max(id) FROM audit_runs WHERE tenant_id = :t AND estado = 'completa'"),
        {"t": tenant},
    ).scalar_one()
    return int(value) if value is not None else None


def list_findings(
    db: Session,
    tenant: uuid.UUID,
    *,
    states: list[str],
    severities: list[str],
    rules: list[str],
    order: str,
    page: int,
    per_page: int,
    company: int | None = None,
) -> dict[str, Any]:
    limit_statement_time(db)
    where = ["f.tenant_id = :t"]
    if company is not None:
        where.append("(f.empresa_id = :company OR f.empresa_id IS NULL)")
    params: dict[str, Any] = {
        "t": tenant,
        "last": _latest_id(db, tenant),
        "pending": list(PENDING_STATES),
    }
    if company is not None:
        params["company"] = company
    for column, values, name in (
        ("f.estado", states, "e"),
        ("f.severidad", severities, "s"),
        ("f.regla", rules, "r"),
    ):
        if values:
            where.append(f"{column} = ANY(:{name})")
            params[name] = values
    clause = " AND ".join(where)
    total = int(
        db.execute(
            text(f"SELECT count(*) FROM audit_findings f WHERE {clause}"),  # noqa: S608
            params,
        ).scalar_one()
    )
    params |= {"limit": per_page, "offset": (page - 1) * per_page}
    rows = db.execute(
        text(
            "SELECT f.id, f.regla, f.titulo, f.empresa_id, c.name, f.naturaleza, f.severidad, "  # noqa: S608
            "       f.confianza, f.estado, f.importe_observado, f.impacto_confirmado, "
            "       u.name, f.vence, f.actualizado, "
            "       (r.estado IN ('PASS', 'FAIL', 'REVIEW') "
            "        AND f.ultima_ejecucion_id IS DISTINCT FROM CAST(:last AS bigint)), "
            "       (f.vence < CURRENT_DATE AND f.estado = ANY(:pending)) "
            "  FROM audit_findings f "
            "  LEFT JOIN raw.res_company c ON c.tenant_id = f.tenant_id "
            "AND c.odoo_id = f.empresa_id "
            "  LEFT JOIN users u ON u.id = f.responsable_id "
            "  LEFT JOIN audit_rule_results r ON r.tenant_id = f.tenant_id "
            "AND r.run_id = CAST(:last AS bigint) AND r.regla = f.regla "
            f" WHERE {clause} ORDER BY {ORDERS[order]} LIMIT :limit OFFSET :offset"
        ),
        params,
    ).all()
    return {
        "total": total,
        "pagina": page,
        "por_pagina": per_page,
        "hallazgos": [
            {
                "id": int(r[0]),
                "regla": r[1],
                "titulo": r[2],
                "empresa_id": r[3],
                "empresa": r[4],
                "naturaleza": r[5],
                "severidad": r[6],
                "confianza": r[7],
                "estado": r[8],
                "importe_observado": None if r[9] is None else format(r[9], "f"),
                "impacto_confirmado": None if r[10] is None else format(r[10], "f"),
                "responsable": r[11],
                "vence": r[12].isoformat() if r[12] else None,
                "actualizado": r[13].isoformat(),
                "no_reaparece": bool(r[14]),
                "vencido": bool(r[15]),
            }
            for r in rows
        ],
    }


def get_finding(db: Session, tenant: uuid.UUID, finding_id: int) -> dict[str, Any]:
    row = db.execute(
        text(
            "SELECT f.id, f.regla, f.titulo, c.name, f.naturaleza, f.severidad, "
            "f.confianza, f.estado, "
            "       f.importe_observado, f.impacto_confirmado, u.name, f.vence, f.hechos, "
            "       f.hipotesis, f.falta_evidencia, f.impacto, f.propuesta, f.prueba_cierre, "
            "       f.revision, f.ultima_ejecucion_id, f.responsable_id "
            "  FROM audit_findings f "
            "  LEFT JOIN raw.res_company c ON c.tenant_id = f.tenant_id "
            "AND c.odoo_id = f.empresa_id "
            "  LEFT JOIN users u ON u.id = f.responsable_id "
            " WHERE f.tenant_id = :t AND f.id = :i"
        ),
        {"t": tenant, "i": finding_id},
    ).one_or_none()
    if row is None:
        raise NotFound("Ese hallazgo no existe.")
    names = {c.id: c.nombre for c in load_controls().controles}
    evidence = db.execute(
        text(
            "SELECT modelo, registro_id, referencia, fecha, importe FROM audit_evidence "
            "WHERE tenant_id = :t AND finding_id = :i "
            "ORDER BY abs(importe) DESC NULLS LAST, registro_id"
        ),
        {"t": tenant, "i": finding_id},
    ).all()
    events = db.execute(
        text(
            "SELECT e.fecha, COALESCE(u.name, 'Motor de controles'), e.tipo, e.estado_anterior, "
            "       e.estado_nuevo, e.motivo FROM audit_finding_events e "
            "  LEFT JOIN users u ON u.id = e.actor_id "
            " WHERE e.tenant_id = :t AND e.finding_id = :i ORDER BY e.id"
        ),
        {"t": tenant, "i": finding_id},
    ).all()
    latest = _latest_id(db, tenant)
    tested = (
        db.execute(
            text(
                "SELECT estado IN ('PASS', 'FAIL', 'REVIEW') FROM audit_rule_results "
                "WHERE tenant_id = :t AND run_id = CAST(:l AS bigint) AND regla = :r"
            ),
            {"t": tenant, "l": latest, "r": row[1]},
        ).scalar_one_or_none()
        if latest
        else None
    )
    gone = bool(tested) and row[19] != latest
    return {
        "id": int(row[0]),
        "regla": row[1],
        "regla_nombre": names.get(row[1], row[1]),
        "titulo": row[2],
        "empresa": row[3],
        "naturaleza": row[4],
        "severidad": row[5],
        "confianza": row[6],
        "estado": row[7],
        "importe_observado": None if row[8] is None else format(row[8], "f"),
        "impacto_confirmado": None if row[9] is None else format(row[9], "f"),
        "responsable": row[10],
        "responsable_id": str(row[20]) if row[20] else None,
        "vence": row[11].isoformat() if row[11] else None,
        "hechos": row[12],
        "hipotesis": row[13],
        "falta_evidencia": row[14],
        "impacto": row[15],
        "propuesta": row[16],
        "prueba_cierre": row[17],
        "revision": int(row[18]),
        "no_reaparece": gone,
        "evidencia": [
            {
                "modelo": e[0],
                "registro_id": int(e[1]),
                "referencia": e[2],
                "fecha": e[3].isoformat() if e[3] else None,
                "importe": None if e[4] is None else format(e[4], "f"),
            }
            for e in evidence
        ],
        "cronologia": [
            {
                "fecha": e[0].isoformat(),
                "quien": e[1],
                "tipo": e[2],
                "estado_anterior": e[3],
                "estado_nuevo": e[4],
                "motivo": e[5],
            }
            for e in events
        ],
        "transiciones": list(TRANSITIONS.get(row[7], ())),
    }


def change_state(
    db: Session,
    tenant: uuid.UUID,
    finding_id: int,
    new_state: str,
    reason: str | None,
    revision: int,
    actor: uuid.UUID | None,
) -> dict[str, Any]:
    """Cambia el estado de un hallazgo. Exige la revisión que se leyó (409 si ha cambiado)."""
    current = get_finding(db, tenant, finding_id)
    if current["revision"] != revision:
        raise Conflict("El hallazgo ha cambiado desde que lo abriste: vuelve a cargarlo.")
    if new_state not in current["transiciones"]:
        raise AuditError(f"Desde «{current['estado']}» no se puede pasar a «{new_state}».")
    text_reason = (reason or "").strip()
    if new_state == "descartado" and len(text_reason) < MIN_REASON:
        raise AuditError("Descartar un hallazgo exige un motivo de al menos 10 letras.")
    if new_state == "cerrado" and not current["no_reaparece"] and len(text_reason) < MIN_REASON:
        raise AuditError(
            "Para cerrarlo hace falta que la última ejecución ya no lo encuentre, o una decisión"
            " documentada de al menos 10 letras."
        )
    updated = db.execute(
        text(
            "UPDATE audit_findings SET estado = :n, revision = revision + 1, actualizado = now() "
            "WHERE tenant_id = :t AND id = :i AND revision = :r"
        ),
        {"n": new_state, "t": tenant, "i": finding_id, "r": revision},
    )
    if cast(CursorResult[Any], updated).rowcount != 1:
        raise Conflict("El hallazgo ha cambiado desde que lo abriste: vuelve a cargarlo.")
    _event(
        db,
        tenant,
        finding_id,
        "estado",
        current["estado"],
        new_state,
        text_reason or None,
        None,
        actor,
    )
    return get_finding(db, tenant, finding_id)


def assign(
    db: Session,
    tenant: uuid.UUID,
    finding_id: int,
    owner: uuid.UUID | None,
    due: date | None,
    revision: int,
    actor: uuid.UUID | None,
) -> dict[str, Any]:
    """Asigna responsable y vencimiento. Queda en la cronología y respeta la revisión leída."""
    current = get_finding(db, tenant, finding_id)
    if current["revision"] != revision:
        raise Conflict("El hallazgo ha cambiado desde que lo abriste: vuelve a cargarlo.")
    if current["estado"] == "cerrado":
        raise AuditError("Un hallazgo cerrado no se reasigna: reábrelo antes.")
    name = None
    if owner is not None:
        name = db.execute(
            text("SELECT name FROM users WHERE id = :u AND tenant_id = :t AND active"),
            {"u": owner, "t": tenant},
        ).scalar_one_or_none()
        if name is None:
            raise AuditError("Ese responsable no es un usuario activo de este cliente.")
    updated = db.execute(
        text(
            "UPDATE audit_findings SET responsable_id = :o, vence = :d, revision = revision + 1, "
            "actualizado = now() WHERE tenant_id = :t AND id = :i AND revision = :r"
        ),
        {"o": owner, "d": due, "t": tenant, "i": finding_id, "r": revision},
    )
    if cast(CursorResult[Any], updated).rowcount != 1:
        raise Conflict("El hallazgo ha cambiado desde que lo abriste: vuelve a cargarlo.")
    detail = (
        f"Responsable: {name or 'sin asignar'}. Vence: {due.isoformat() if due else 'sin fecha'}."
    )
    _event(
        db,
        tenant,
        finding_id,
        "asignacion",
        current["estado"],
        current["estado"],
        detail,
        None,
        actor,
    )
    return get_finding(db, tenant, finding_id)


PENDING_STATES = (
    "abierto",
    "en_revision",
    "confirmado",
    "accion_pendiente",
    "pendiente_verificacion",
)


def findings_summary(
    db: Session, tenant: uuid.UUID, today: date, company: int | None = None
) -> dict[str, int]:
    """Hallazgos por resolver, los vencidos y los que no tienen responsable.

    Con `company`, los de esa empresa y los que no son de ninguna en concreto.
    """
    row = db.execute(
        text(
            "SELECT count(*), count(*) FILTER (WHERE vence < :today), "
            "       count(*) FILTER (WHERE responsable_id IS NULL) "
            "  FROM audit_findings WHERE tenant_id = :t AND estado = ANY(:states) "
            "   AND (CAST(:c AS bigint) IS NULL OR empresa_id = :c OR empresa_id IS NULL)"
        ),
        {"t": tenant, "today": today, "states": list(PENDING_STATES), "c": company},
    ).one()
    return {"pendientes": int(row[0]), "vencidos": int(row[1]), "sin_responsable": int(row[2])}
