"""Escenarios sobre datos reales (06a): base congelada, escenarios y sus versiones.

Una **base** congela, para una empresa y una fecha de corte, el histórico mensual de la cuenta de
resultados (12 meses) y el balance de apertura, calculados del libro **publicado** de PostgreSQL y
asignados a líneas con el plan de cuentas del cliente. Es inmutable: si los datos cambian, se
crea otra. Para congelarla tiene que **cuadrar al céntimo**: el libro balanceado y ninguna cuenta
con saldo sin línea asignada. Si no, se dice cuánto falta y dónde arreglarlo; nunca se completa.

Un **escenario** cuelga de una base y tiene versiones numeradas con sus supuestos, el hash de las
entradas (base, supuestos y versión del modelo) y los resultados. Nada de esto cambia los datos
reales ni escribe en Odoo. Los resultados llevan la etiqueta «SIMULACIÓN — NO REAL».
"""

import hashlib
import json
import uuid
from datetime import date, timedelta
from decimal import Decimal
from typing import Any

from pydantic import ValidationError
from sqlalchemy import text
from sqlalchemy.orm import Session

from engine.bi_plus import escenarios_modelo as modelo
from engine.bi_plus import escenarios_sensibilidad as sensibilidad
from engine.bi_plus.errors import AuditError, NotFound

LABEL = "SIMULACIÓN — NO REAL"
RESULT_LINES = [
    "ingresos",
    "otros_ingresos",
    "coste_ventas",
    "personal",
    "otros_gastos_explotacion",
    "amortizaciones",
    "financieros",
    "otros_resultados",
    "impuestos",
]
# Naturaleza de cada línea en la cuenta de resultados: +1 gasto (saldo deudor), -1 ingreso.
RESULT_SIGN = {
    "ingresos": -1, "otros_ingresos": -1, "coste_ventas": 1, "personal": 1,
    "otros_gastos_explotacion": 1, "amortizaciones": 1, "financieros": -1,
    "otros_resultados": -1, "impuestos": 1,
}  # fmt: skip
ASSETS = ("tesoreria", "clientes", "existencias", "otros_activo_corriente", "activo_no_corriente")
LIABILITIES = ("proveedores", "pasivo_corriente", "deuda_corto_plazo", "pasivo_no_corriente")
TOLERANCE = Decimal("0.005")
BASE_FORMAT = 1


def _month_end(day: date) -> bool:
    return (day + timedelta(days=1)).day == 1


def _digest(payload: Any) -> str:
    raw = json.dumps(payload, sort_keys=True, separators=(",", ":"), ensure_ascii=False)
    return hashlib.sha256(raw.encode()).hexdigest()


def _base_summary(row: Any) -> dict[str, Any]:
    return {
        "id": int(row[0]),
        "empresa_id": int(row[1]),
        "nombre": row[2],
        "corte": row[3].isoformat(),
        "moneda": row[4],
        "hash": row[5],
        "creado": row[6].isoformat(),
    }


BASE_COLUMNS = "id, empresa_id, nombre, corte, moneda, hash, creado"


def freeze(
    db: Session,
    tenant: uuid.UUID,
    company: int,
    name: str,
    cut: date | None,
    today: date,
    actor: uuid.UUID | None,
) -> dict[str, Any]:
    """Congela la base de una empresa. Falla, diciendo por qué, si no cuadra."""
    if cut is None:
        cut = today.replace(day=1) - timedelta(days=1)
    if not _month_end(cut):
        raise AuditError("La fecha de corte tiene que ser el último día de un mes.")
    if cut > today:
        raise AuditError("La fecha de corte no puede ser futura.")
    company_row = db.execute(
        text(
            "SELECT name, currency_id_name FROM raw.res_company "
            "WHERE tenant_id = :t AND odoo_id = :c"
        ),
        {"t": tenant, "c": company},
    ).first()
    if company_row is None:
        raise NotFound("Esa empresa no existe.")
    months = [modelo.add_months(f"{cut.year:04d}-{cut.month:02d}", -i) for i in range(11, -1, -1)]
    start = date(int(months[0][:4]), int(months[0][5:]), 1)
    params = {"t": tenant, "c": company, "cut": cut, "start": start}
    monthly = db.execute(
        text(
            "SELECT to_char(l.date, 'YYYY-MM'), al.linea, sum(l.balance) "
            "  FROM raw.account_move_line l "
            "  JOIN account_lines al ON al.tenant_id = l.tenant_id AND al.cuenta_id = l.account_id "
            " WHERE l.tenant_id = :t AND l.company_id = :c AND l.parent_state = 'posted' "
            "   AND l.date >= :start AND l.date <= :cut AND al.linea = ANY(:lines) "
            " GROUP BY 1, 2"
        ),
        {**params, "lines": RESULT_LINES},
    ).all()
    cumulative = db.execute(
        text(
            "SELECT al.linea, sum(l.balance), count(*) "
            "  FROM raw.account_move_line l "
            "  LEFT JOIN account_lines al "
            "    ON al.tenant_id = l.tenant_id AND al.cuenta_id = l.account_id "
            " WHERE l.tenant_id = :t AND l.company_id = :c AND l.parent_state = 'posted' "
            "   AND l.date <= :cut GROUP BY al.linea"
        ),
        params,
    ).all()
    if not cumulative:
        raise AuditError("No hay apuntes publicados hasta esa fecha: no hay nada que congelar.")
    balances = {line: Decimal(total) for line, total, _ in cumulative}
    ledger_total = sum(balances.values(), Decimal(0))
    unassigned = balances.get(None, Decimal(0))
    if abs(ledger_total) >= TOLERANCE:
        raise AuditError(
            f"El libro publicado no está balanceado a {cut.isoformat()}: el debe y el haber"
            f" difieren {modelo.money(ledger_total)}. Hay que corregirlo antes de congelar."
        )
    if abs(unassigned) >= TOLERANCE:
        raise AuditError(
            f"Hay cuentas con saldo sin línea de informe por {modelo.money(unassigned)}: asígnalas"
            " en el Plan de cuentas antes de congelar la base."
        )
    series: dict[str, list[str]] = {}
    index = {m: i for i, m in enumerate(months)}
    for line in RESULT_LINES:
        values = [Decimal(0)] * 12
        for month, found, total in monthly:
            if found == line and month in index:
                values[index[month]] = Decimal(total) * RESULT_SIGN[line]
        series[line] = [modelo.money(v) for v in values]
    assets = {line: balances.get(line, Decimal(0)) for line in ASSETS}
    liabilities = {line: -balances.get(line, Decimal(0)) for line in LIABILITIES}
    opening = {k: modelo.money(v) for k, v in {**assets, **liabilities}.items()}
    opening["patrimonio_neto"] = modelo.money(
        sum(assets.values(), Decimal(0)) - sum(liabilities.values(), Decimal(0))
    )
    data = {
        "formato": BASE_FORMAT,
        "empresa": {"id": company, "nombre": company_row[0]},
        "moneda": company_row[1],
        "corte": cut.isoformat(),
        "meses": months,
        "resultado": series,
        "apertura": opening,
        "cuadre": {"libro": modelo.money(ledger_total), "sin_linea": modelo.money(unassigned)},
    }
    digest = _digest(data)
    row = db.execute(
        text(
            "INSERT INTO scenario_bases (tenant_id, empresa_id, nombre, corte, moneda, datos, "  # noqa: S608
            "hash, creado_por) VALUES (:t, :c, :n, :cut, :cur, CAST(:d AS jsonb), :h, :a) "
            f"RETURNING {BASE_COLUMNS}"
        ),
        {
            "t": tenant, "c": company, "n": name.strip(), "cut": cut, "cur": company_row[1],
            "d": json.dumps(data), "h": digest, "a": actor,
        },
    ).one()  # fmt: skip
    return {**_base_summary(row), "etiqueta": LABEL}


def list_bases(db: Session, tenant: uuid.UUID, company: int | None = None) -> list[dict[str, Any]]:
    rows = db.execute(
        text(
            f"SELECT {BASE_COLUMNS} FROM scenario_bases "  # noqa: S608
            "WHERE tenant_id = :t AND (CAST(:c AS bigint) IS NULL OR empresa_id = :c) "
            "ORDER BY creado DESC, id DESC"
        ),
        {"t": tenant, "c": company},
    ).all()
    return [_base_summary(r) for r in rows]


def get_base(db: Session, tenant: uuid.UUID, base_id: int) -> dict[str, Any]:
    row = db.execute(
        text(f"SELECT {BASE_COLUMNS}, datos FROM scenario_bases WHERE tenant_id = :t AND id = :i"),  # noqa: S608
        {"t": tenant, "i": base_id},
    ).first()
    if row is None:
        raise NotFound("Esa base no existe.")
    return {**_base_summary(row), "datos": row[7], "etiqueta": LABEL}


def _validated(raw: dict[str, Any]) -> modelo.Assumptions:
    try:
        return modelo.Assumptions.model_validate(raw)
    except ValidationError as error:
        first = error.errors()[0]
        field = ".".join(str(part) for part in first["loc"]) or "supuestos"
        message = str(first["msg"]).removeprefix("Value error, ")
        raise AuditError(f"Supuesto «{field}»: {message}") from error


def _compute(
    base: dict[str, Any], raw_assumptions: dict[str, Any]
) -> tuple[modelo.Assumptions, dict[str, Any], dict[str, Any], str]:
    """Valida y calcula: (supuestos, normalizados, resultados, hash de las entradas)."""
    assumptions = _validated(raw_assumptions)
    try:
        results = modelo.run(base["datos"], assumptions)
    except modelo.FieldError as error:
        raise AuditError(str(error)) from error
    normalized = assumptions.model_dump(mode="json")
    inputs_hash = _digest(
        {"base": base["hash"], "supuestos": normalized, "modelo": modelo.MODEL_VERSION}
    )
    return assumptions, normalized, results, inputs_hash


def _insert_version(
    db: Session,
    tenant: uuid.UUID,
    scenario_id: int,
    number: int,
    computed: tuple[modelo.Assumptions, dict[str, Any], dict[str, Any], str],
    reason: str | None,
    actor: uuid.UUID | None,
) -> None:
    assumptions, normalized, results, inputs_hash = computed
    db.execute(
        text(
            "INSERT INTO scenario_versions (tenant_id, scenario_id, version, supuestos, "
            "hash_inputs, modelo_version, horizonte, resultados, motivo, creado_por) "
            "VALUES (:t, :s, :n, CAST(:a AS jsonb), :h, :m, :hz, CAST(:r AS jsonb), :mo, :u)"
        ),
        {
            "t": tenant, "s": scenario_id, "n": number, "a": json.dumps(normalized),
            "h": inputs_hash, "m": modelo.MODEL_VERSION, "hz": assumptions.horizonte,
            "r": json.dumps(results), "mo": reason, "u": actor,
        },
    )  # fmt: skip


def create_scenario(
    db: Session,
    tenant: uuid.UUID,
    base_id: int,
    name: str,
    raw_assumptions: dict[str, Any],
    actor: uuid.UUID | None,
) -> dict[str, Any]:
    """Crea un escenario con su versión 1, calculada con el modelo determinista."""
    base = get_base(db, tenant, base_id)
    computed = _compute(base, raw_assumptions)
    scenario_id = db.execute(
        text(
            "INSERT INTO scenarios (tenant_id, base_id, nombre, creado_por) "
            "VALUES (:t, :b, :n, :a) RETURNING id"
        ),
        {"t": tenant, "b": base_id, "n": name.strip(), "a": actor},
    ).scalar_one()
    _insert_version(db, tenant, int(scenario_id), 1, computed, None, actor)
    return get_scenario(db, tenant, int(scenario_id))


def _latest(
    db: Session, tenant: uuid.UUID, scenario_id: int
) -> tuple[int, int, str, dict[str, Any]]:
    """(base, última versión, su hash, sus supuestos). NotFound si el escenario no existe."""
    row = db.execute(
        text(
            "SELECT s.base_id, v.version, v.hash_inputs, v.supuestos FROM scenarios s "
            "JOIN scenario_versions v ON v.scenario_id = s.id "
            "WHERE s.tenant_id = :t AND s.id = :i ORDER BY v.version DESC LIMIT 1"
        ),
        {"t": tenant, "i": scenario_id},
    ).first()
    if row is None:
        raise NotFound("Ese escenario no existe.")
    return int(row[0]), int(row[1]), row[2], row[3]


def add_version(
    db: Session,
    tenant: uuid.UUID,
    scenario_id: int,
    raw_assumptions: dict[str, Any],
    reason: str,
    actor: uuid.UUID | None,
) -> dict[str, Any]:
    """Revisión nueva con otros supuestos. Una versión publicada nunca se modifica.

    Si las entradas son idénticas a las de la última versión (mismo hash) no se crea nada: los
    resultados serían los mismos.
    """
    if len(reason.strip()) < 3:
        raise AuditError("Indica el motivo de la revisión (al menos 3 caracteres).")
    base_id, number, latest_hash, _ = _latest(db, tenant, scenario_id)
    computed = _compute(get_base(db, tenant, base_id), raw_assumptions)
    if computed[3] == latest_hash:
        return {**get_scenario(db, tenant, scenario_id), "sin_cambios": True}
    _insert_version(db, tenant, scenario_id, number + 1, computed, reason.strip(), actor)
    return {**get_scenario(db, tenant, scenario_id), "sin_cambios": False}


def clone(
    db: Session,
    tenant: uuid.UUID,
    scenario_id: int,
    name: str,
    version: int | None,
    actor: uuid.UUID | None,
) -> dict[str, Any]:
    """Escenario nuevo, sobre la misma base, con los supuestos de una versión del original."""
    source = get_scenario(db, tenant, scenario_id, version)
    return create_scenario(db, tenant, source["base"]["id"], name, source["supuestos"], actor)


def list_versions(db: Session, tenant: uuid.UUID, scenario_id: int) -> list[dict[str, Any]]:
    _latest(db, tenant, scenario_id)
    rows = db.execute(
        text(
            "SELECT version, hash_inputs, modelo_version, horizonte, motivo, calculado "
            "FROM scenario_versions WHERE tenant_id = :t AND scenario_id = :i ORDER BY version DESC"
        ),
        {"t": tenant, "i": scenario_id},
    ).all()
    return [
        {
            "numero": int(r[0]),
            "hash_inputs": r[1],
            "modelo_version": r[2],
            "horizonte": int(r[3]),
            "motivo": r[4],
            "calculado": r[5].isoformat(),
        }
        for r in rows
    ]


def list_scenarios(db: Session, tenant: uuid.UUID) -> list[dict[str, Any]]:
    rows = db.execute(
        text(
            "SELECT s.id, s.nombre, s.creado, b.id, b.nombre, b.corte, b.empresa_id, "
            "       (SELECT max(version) FROM scenario_versions v WHERE v.scenario_id = s.id) "
            "  FROM scenarios s JOIN scenario_bases b ON b.id = s.base_id "
            " WHERE s.tenant_id = :t ORDER BY s.creado DESC, s.id DESC"
        ),
        {"t": tenant},
    ).all()
    return [
        {
            "id": int(r[0]),
            "nombre": r[1],
            "creado": r[2].isoformat(),
            "base": {"id": int(r[3]), "nombre": r[4], "corte": r[5].isoformat()},
            "empresa_id": int(r[6]),
            "version": int(r[7]),
            "etiqueta": LABEL,
        }
        for r in rows
    ]


def get_scenario(
    db: Session, tenant: uuid.UUID, scenario_id: int, version: int | None = None
) -> dict[str, Any]:
    """Un escenario con una de sus versiones (por defecto, la última)."""
    row = db.execute(
        text(
            "SELECT s.id, s.nombre, s.creado, s.base_id, v.version, v.supuestos, v.hash_inputs, "
            "       v.modelo_version, v.horizonte, v.resultados, v.calculado, v.motivo, "
            "       (SELECT max(version) FROM scenario_versions m WHERE m.scenario_id = s.id) "
            "  FROM scenarios s JOIN scenario_versions v ON v.scenario_id = s.id "
            " WHERE s.tenant_id = :t AND s.id = :i "
            "   AND (CAST(:v AS int) IS NULL OR v.version = :v) "
            " ORDER BY v.version DESC LIMIT 1"
        ),
        {"t": tenant, "i": scenario_id, "v": version},
    ).first()
    if row is None:
        raise NotFound(
            "Ese escenario no existe." if version is None else "Ese escenario no tiene esa versión."
        )
    base = get_base(db, tenant, int(row[3]))
    later = db.execute(
        text(
            "SELECT EXISTS (SELECT 1 FROM raw.account_move_line WHERE tenant_id = :t "
            "AND company_id = :c AND parent_state = 'posted' AND date > :cut)"
        ),
        {"t": tenant, "c": base["empresa_id"], "cut": date.fromisoformat(base["corte"])},
    ).scalar_one()
    base.pop("datos")
    return {
        "id": int(row[0]),
        "nombre": row[1],
        "creado": row[2].isoformat(),
        "etiqueta": LABEL,
        "base": base,
        "datos_posteriores": bool(later),
        "version": {
            "numero": int(row[4]),
            "hash_inputs": row[6],
            "modelo_version": row[7],
            "horizonte": int(row[8]),
            "calculado": row[10].isoformat(),
            "motivo": row[11],
            "es_ultima": int(row[4]) == int(row[12]),
            "total": int(row[12]),
        },
        "supuestos": row[5],
        "resultados": row[9],
        "limitaciones": [
            "Simulación sobre datos reales congelados a la fecha de corte de la base: no es un"
            " dato real ni una previsión estadística.",
            "Sin IVA, CAPEX, financiación nueva, curvas de cobro por cohortes ni restricciones:"
            " llegan en las fases siguientes.",
            "Las cifras salen del motor; ningún supuesto cambia datos reales ni Odoo.",
        ],
    }


MAX_COMPARE = 3
COMPARE_METRICS = [
    ("ebitda", "EBITDA acumulado"),
    ("resultado", "Resultado acumulado"),
    ("flujo", "Flujo de caja acumulado"),
    ("caja_final", "Caja al final"),
    ("caja_minima", "Caja mínima"),
]


def compare(db: Session, tenant: uuid.UUID, refs: list[tuple[int, int | None]]) -> dict[str, Any]:
    """Compara de 2 a 3 versiones de escenarios sobre la misma base, a un horizonte común.

    Las cifras salen de los resultados guardados de cada versión, sin recalcular; las diferencias
    son contra la primera. No hay probabilidades: son escenarios, no pronósticos.
    """
    if not 2 <= len(refs) <= MAX_COMPARE:
        raise AuditError(f"Se comparan de 2 a {MAX_COMPARE} versiones.")
    scenarios = [get_scenario(db, tenant, sid, version) for sid, version in refs]
    resolved = {(s["id"], s["version"]["numero"]) for s in scenarios}
    if len(resolved) != len(scenarios):
        raise AuditError("No se puede comparar una versión consigo misma.")
    if len({s["base"]["id"] for s in scenarios}) != 1:
        raise AuditError("Solo se comparan escenarios que parten de la misma base.")
    horizon = min(int(s["version"]["horizonte"]) for s in scenarios)
    months = scenarios[0]["resultados"]["meses"][:horizon]
    columns: list[dict[str, Any]] = []
    for s in scenarios:
        r = s["resultados"]
        cash = [Decimal(v) for v in r["balance"]["tesoreria"][:horizon]]
        lowest = min(range(horizon), key=lambda i: cash[i])
        values = {
            "ebitda": sum((Decimal(v) for v in r["pyg"]["ebitda"][:horizon]), Decimal(0)),
            "resultado": sum((Decimal(v) for v in r["pyg"]["resultado"][:horizon]), Decimal(0)),
            "flujo": sum((Decimal(v) for v in r["caja"]["flujo"][:horizon]), Decimal(0)),
            "caja_final": cash[-1],
            "caja_minima": cash[lowest],
        }
        deficit = next((months[i] for i, v in enumerate(cash) if v < 0), None)
        columns.append(
            {
                "id": s["id"],
                "nombre": s["nombre"],
                "version": s["version"]["numero"],
                "hash_inputs": s["version"]["hash_inputs"],
                "horizonte": s["version"]["horizonte"],
                "supuestos": s["supuestos"],
                "metricas": {k: modelo.money(v) for k, v in values.items()},
                "mes_caja_minima": months[lowest],
                "primer_deficit": deficit,
                "serie_caja": [modelo.money(v) for v in cash],
                "serie_resultado": r["pyg"]["resultado"][:horizon],
                "_values": values,
            }
        )
    reference = columns[0]["_values"]
    for column in columns:
        column["diferencia"] = {
            k: modelo.money(column["_values"][k] - reference[k]) for k in reference
        }
        del column["_values"]
    fields = sorted({k for c in columns for k in c["supuestos"]})
    differing = [k for k in fields if len({json.dumps(c["supuestos"].get(k)) for c in columns}) > 1]
    return {
        "etiqueta": LABEL,
        "base": scenarios[0]["base"],
        "horizonte_comun": horizon,
        "meses": months,
        "metricas": [{"id": k, "nombre": n} for k, n in COMPARE_METRICS],
        "columnas": columns,
        "supuestos_que_difieren": differing,
        "nota": "Los escenarios no son probabilidades: base, optimista y pesimista no se ponderan."
        " Las diferencias son contra la primera columna y a un horizonte común.",
    }


def sensitivity(
    db: Session,
    tenant: uuid.UUID,
    scenario_id: int,
    version: int | None,
    x: str,
    y: str | None,
    metric: str,
) -> dict[str, Any]:
    """Matriz y tornado de una versión de un escenario; se calculan al pedirlos, no se guardan."""
    scenario = get_scenario(db, tenant, scenario_id, version)
    base = get_base(db, tenant, scenario["base"]["id"])
    try:
        analysis = sensibilidad.analyse(
            base["datos"], scenario["supuestos"], scenario["resultados"], x, y, metric
        )
    except sensibilidad.SensitivityError as error:
        raise AuditError(str(error)) from error
    return {
        "etiqueta": LABEL,
        "escenario": {"id": scenario["id"], "nombre": scenario["nombre"]},
        "version": scenario["version"]["numero"],
        "hash_inputs": scenario["version"]["hash_inputs"],
        **analysis,
    }
