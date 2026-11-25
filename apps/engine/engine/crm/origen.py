"""Origen: de dónde vienen las consultas y cuáles acaban en venta (panel 6 de la primera versión).

- Por origen, medio y campaña: lo creado en el periodo con su pipeline y, sobre la cohorte de los
  últimos 12 meses, la conversión a oportunidad, la tasa de cierre, lo ganado por consulta y el
  ciclo.
- Datos incompletos: sin origen, sin correo ni teléfono, sin cliente, sin comercial.
- Posibles duplicados: mismo correo (sin distinguir mayúsculas) o mismo teléfono (últimos 9
  dígitos). Se detectan aquí, pero el informe no enseña ni el correo ni el teléfono: solo qué
  consultas parecen la misma persona y por qué.
- Cuándo entran: día de la semana y franja horaria de creación, en hora de Madrid.
"""

import uuid
from collections import defaultdict
from datetime import date, datetime, timedelta
from decimal import Decimal
from typing import Any
from zoneinfo import ZoneInfo

from sqlalchemy import text
from sqlalchemy.orm import Session

from engine.crm.activity import _lead_url, _odoo_base, _person, _ratio, _text
from engine.crm.leads import NO_SOURCE, ZERO, cycle_days, med
from engine.crm.period_reports import _base, col, table
from engine.crm.snapshots import _STATE
from engine.db import limit_statement_time

MADRID = ZoneInfo("Europe/Madrid")
DAYS = ("Lunes", "Martes", "Miércoles", "Jueves", "Viernes", "Sábado", "Domingo")
SLOTS = (
    ("madrugada", "De 0 a 8 h", 0, 8),
    ("manana", "De 8 a 13 h", 8, 13),
    ("mediodia", "De 13 a 16 h", 13, 16),
    ("tarde", "De 16 a 20 h", 16, 20),
    ("noche", "De 20 a 24 h", 20, 24),
)
ROWS_SHOWN = 30
DUPLICATE_GROUPS = 100


def _normalize_email(value: str | None) -> str:
    return (value or "").strip().lower()


def _normalize_phone(value: str | None) -> str:
    digits = "".join(ch for ch in (value or "") if ch.isdigit())
    return digits[-9:] if len(digits) >= 9 else ""


def duplicate_groups(leads: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Grupos de consultas que comparten correo o teléfono (unión de los dos criterios)."""
    parent = {lead["id"]: lead["id"] for lead in leads}

    def find(x: int) -> int:
        while parent[x] != x:
            parent[x] = parent[parent[x]]
            x = parent[x]
        return x

    seen: dict[str, int] = {}
    reasons: dict[int, set[str]] = defaultdict(set)
    for lead in leads:
        for kind, key in (
            ("correo", _normalize_email(lead["email"])),
            ("teléfono", _normalize_phone(lead["phone"])),
        ):
            if not key:
                continue
            token = f"{kind}:{key}"
            if token in seen:
                root_a, root_b = find(seen[token]), find(lead["id"])
                if root_a != root_b:
                    parent[root_b] = root_a
                reasons[lead["id"]].add(kind)
                reasons[seen[token]].add(kind)
            else:
                seen[token] = lead["id"]
    groups: dict[int, list[dict[str, Any]]] = defaultdict(list)
    for lead in leads:
        groups[find(lead["id"])].append(lead)
    result: list[dict[str, Any]] = []
    for members in groups.values():
        if len(members) < 2:
            continue
        kinds = sorted({kind for m in members for kind in reasons[m["id"]]})
        result.append(
            {
                "leads": sorted(members, key=lambda m: m["creada"]),
                "motivo": "Mismo " + " y ".join(kinds),
            }
        )
    return sorted(result, key=lambda g: (-len(g["leads"]), g["leads"][0]["id"]))


def slot_of(moment: datetime) -> tuple[int, int]:
    """Día de la semana (0 = lunes) y hora en Madrid de un instante."""
    local = moment.astimezone(MADRID)
    return local.weekday(), local.hour


def _performance(
    cohort: list[dict[str, Any]], in_period: list[dict[str, Any]], key: str, label: str
) -> list[dict[str, Any]]:
    cohort_groups: dict[str, list[dict[str, Any]]] = defaultdict(list)
    period_groups: dict[str, list[dict[str, Any]]] = defaultdict(list)
    order: dict[str, tuple[Decimal, int]] = {}
    for lead in cohort:
        cohort_groups[lead[key]].append(lead)
    for lead in in_period:
        period_groups[lead[key]].append(lead)
    rows = []
    for name in {*cohort_groups, *period_groups}:
        group = cohort_groups.get(name, [])
        created = period_groups.get(name, [])
        opportunities = [x for x in group if x["tipo"] != "lead" or x["estado"] == "ganada"]
        closed = [x for x in group if x["estado"] != "abierta"]
        won = [x for x in group if x["estado"] == "ganada"]
        won_amount = sum((x["importe"] for x in won), ZERO)
        rows.append(
            {
                label: name,
                "creadas": len(created),
                "importe_pipeline": _text(
                    sum((x["importe"] for x in created if x["estado"] == "abierta"), ZERO)
                ),
                "cohorte": len(group),
                "a_oportunidad": _ratio(len(opportunities), len(group)),
                "tasa": _ratio(len(won), len(closed)),
                "ganadas": len(won),
                "importe_ganado": _text(won_amount),
                "importe_por_consulta": _text(won_amount / len(group)) if group else None,
                "ciclo_dias": med(
                    [d for x in won if (d := cycle_days(x["creada"], x["cerrada"])) is not None]
                ),
            }
        )
        order[name] = (won_amount, len(created))
    rows.sort(key=lambda r: (*order[str(r[label])], str(r[label])), reverse=True)
    return rows[:ROWS_SHOWN]


def origen(
    db: Session, tenant: uuid.UUID, today: date, start: date, end: date, comercial: int | None
) -> dict[str, Any]:
    limit_statement_time(db)
    cohort_from = today - timedelta(days=365)
    rows = db.execute(
        text(
            f"SELECT l.odoo_id, l.name, l.type, s.estado, l.user_id, l.user_id_name, l.partner_id, "
            f"       COALESCE(l.expected_revenue, 0), l.source_id, "
            f"       COALESCE(l.source_id_name, :sin), COALESCE(l.medium_id_name, :sin_medio), "
            f"       COALESCE(l.campaign_id_name, :sin_campana), l.create_date, "
            f"       (l.date_closed AT TIME ZONE 'UTC')::date, l.email_from, l.phone "
            f"  FROM raw.crm_lead l CROSS JOIN LATERAL (SELECT {_STATE} AS estado) s "
            f" WHERE l.tenant_id = :t "
            f"   AND ((l.create_date AT TIME ZONE 'UTC')::date >= :desde "
            f"        OR (s.estado = 'abierta' AND COALESCE(l.active, true)))"
            + _person("l.user_id", comercial)
        ),
        {
            "t": tenant,
            "c": comercial,
            "desde": cohort_from,
            "sin": NO_SOURCE,
            "sin_medio": "Sin medio registrado",
            "sin_campana": "Sin campaña registrada",
        },
    ).all()
    leads = [
        {
            "id": int(r[0]),
            "nombre": r[1] or f"Consulta {r[0]}",
            "tipo": r[2],
            "estado": r[3],
            "comercial_id": r[4],
            "comercial": r[5],
            "cliente_id": r[6],
            "importe": Decimal(r[7]),
            "origen_id": r[8],
            "origen": r[9],
            "medio": r[10],
            "campana": r[11],
            "creada": r[12].astimezone(MADRID).date() if r[12] else today,
            "momento": r[12],
            "cerrada": r[13],
            "email": r[14],
            "phone": r[15],
        }
        for r in rows
    ]
    cohort = [x for x in leads if x["creada"] >= cohort_from]
    in_period = [x for x in leads if start <= x["creada"] <= end]

    grid = [[0] * len(SLOTS) for _ in DAYS]
    for lead in cohort:
        if lead["momento"] is not None:
            weekday, hour = slot_of(lead["momento"])
            index = next(i for i, (_k, _l, low, high) in enumerate(SLOTS) if low <= hour < high)
            grid[weekday][index] += 1
    when_rows = [
        {
            "dia": DAYS[d],
            **{SLOTS[i][0]: grid[d][i] for i in range(len(SLOTS))},
            "total": sum(grid[d]),
        }
        for d in range(len(DAYS))
    ]

    base = len(cohort)
    checks = [
        ("Sin origen registrado", [x for x in cohort if not x["origen_id"]]),
        ("Sin correo ni teléfono", [x for x in cohort if not x["email"] and not x["phone"]]),
        ("Sin cliente asociado", [x for x in cohort if not x["cliente_id"]]),
        ("Sin comercial asignado", [x for x in cohort if not x["comercial_id"]]),
    ]
    incomplete = [
        {"control": name, "casos": len(items), "sobre": base, "peso": _ratio(len(items), base)}
        for name, items in checks
    ]

    groups = duplicate_groups(leads)
    odoo = _odoo_base(db, tenant)
    duplicate_rows = []
    for group in groups[:DUPLICATE_GROUPS]:
        first = group["leads"][0]
        duplicate_rows.append(
            {
                "oportunidad_id": first["id"],
                "oportunidad": first["nombre"],
                "consultas": len(group["leads"]),
                "motivo": group["motivo"],
                "nombres": "; ".join(m["nombre"] for m in group["leads"][:4]),
                "comercial": first["comercial"] or "Sin comercial",
                "odoo": {"text": "Abrir", "href": _lead_url(odoo, first["id"])} if odoo else None,
            }
        )

    report = _base(
        "origen",
        "Origen de las consultas",
        "¿De dónde vienen las consultas, cuáles acaban en venta y qué datos faltan para saberlo?",
        today,
        start,
        end,
        comercial,
        db,
        tenant,
    )
    performance_columns = [
        col("creadas", "Creadas (periodo)", "int"),
        col("importe_pipeline", "Pipeline abierto", "money"),
        col("cohorte", "Cohorte de 12 meses", "int"),
        col("a_oportunidad", "A oportunidad", "percent", "No evaluable"),
        col("tasa", "Tasa de cierre", "percent", "No evaluable"),
        col("ganadas", "Ganadas", "int"),
        col("importe_ganado", "Importe ganado", "money"),
        col("importe_por_consulta", "Importe ganado por consulta", "money", "No evaluable"),
        col("ciclo_dias", "Ciclo (días)", "days", "No evaluable"),
    ]
    report["evaluable"] = base > 0
    report["tablas"] = [
        table(
            "por_origen",
            "Rendimiento por origen",
            "Creadas y pipeline del periodo; conversión y ventas sobre la cohorte de los últimos 12"
            " meses.",
            [col("origen", "Origen", "text"), *performance_columns],
            _performance(cohort, in_period, "origen", "origen"),
        ),
        table(
            "por_medio",
            "Rendimiento por medio",
            "El medio es el campo de medio de Odoo (correo, redes, anuncio…).",
            [col("medio", "Medio", "text"), *performance_columns],
            _performance(cohort, in_period, "medio", "medio"),
        ),
        table(
            "por_campana",
            "Rendimiento por campaña",
            "La campaña es el campo de campaña de Odoo.",
            [col("campana", "Campaña", "text"), *performance_columns],
            _performance(cohort, in_period, "campana", "campana"),
        ),
        table(
            "incompletos",
            "Datos incompletos",
            "Sobre la cohorte de 12 meses: lo que falta impide medir el origen.",
            [
                col("control", "Control", "text"),
                col("casos", "Casos", "int"),
                col("sobre", "Sobre", "int"),
                col("peso", "Peso", "percent", "No evaluable"),
            ],
            incomplete,
        ),
        table(
            "duplicados",
            "Posibles duplicados",
            "Consultas con el mismo correo o teléfono: "
            f"{len(groups)} {'grupo' if len(groups) == 1 else 'grupos'}. No se enseñan el correo"
            " ni el teléfono; ábrelas en Odoo para comprobarlo.",
            [
                col("oportunidad", "Primera consulta del grupo", "text"),
                col("consultas", "Consultas", "int"),
                col("motivo", "Motivo", "text"),
                col("nombres", "Consultas del grupo", "text"),
                col("comercial", "Comercial", "text"),
                col("odoo", "Odoo", "link"),
            ],
            duplicate_rows,
        ),
        table(
            "cuando_entran",
            "Cuándo entran",
            "Consultas creadas en los últimos 12 meses por día de la semana y franja horaria"
            " (hora de"
            " Madrid).",
            [
                col("dia", "Día", "text"),
                *[col(key, label, "int") for key, label, _low, _high in SLOTS],
                col("total", "Total", "int"),
            ],
            when_rows,
        ),
    ]
    report["limitaciones"] = [
        "Origen, medio y campaña son los que se hayan registrado en Odoo. Sin ellos, la consulta"
        " figura como «Sin origen registrado».",
        "La cohorte son las consultas creadas en los últimos 12 meses; las recientes aún no han"
        " tenido tiempo de cerrarse y bajan la tasa de cierre.",
        "Posibles duplicados: coincidencia exacta de correo o de los últimos 9 dígitos del"
        " teléfono."
        " Pueden ser la misma persona en dos empresas.",
    ]
    if base < 30:
        report["limitaciones"].insert(
            0,
            f"Muestra pequeña: {base} consultas en 12 meses. Las tasas por origen no son"
            " concluyentes.",
        )
    return report
