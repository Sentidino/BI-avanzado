"""Previsiones emitidas: se guarda cada previsión tal como salió, con su fecha.

Las previsiones se recalculan en cada sincronización y la anterior se pierde. Sin la previsión
que había un día no se puede saber después cuánto se acertó. Aquí se guarda una copia mínima
(periodo y valor) cada vez que una previsión cambia, como mucho una al día por serie y escenario.
No se calcula nada: se copia lo que ya ha calculado `engine.forecast`.
"""

import hashlib
import json
import uuid
from datetime import date
from typing import Any

from sqlalchemy import text
from sqlalchemy.orm import Session

from engine.models import Af2ForecastIssue

Issue = dict[str, Any]


def _series_issues(payload: dict[str, Any]) -> list[Issue]:
    if not payload.get("disponible") or not payload.get("puntos"):
        return []
    return [
        {
            "escenario": None,
            "corte": date.fromisoformat(payload["mes_en_curso"]["hasta"]),
            "grano": "mes",
            "metodo": payload.get("modelo"),
            "puntos": [
                {"periodo": point["mes"], "valor": point["valor"]} for point in payload["puntos"]
            ],
            "detalle": {
                "wape": payload.get("wape"),
                "wape_referencia": payload.get("wape_referencia"),
                "meses_validacion": payload.get("meses_validacion"),
                "meses_historia": payload.get("meses_historia"),
            },
        }
    ]


def _treasury_issues(payload: dict[str, Any]) -> list[Issue]:
    weeks = {week["semana"]: week["hasta"] for week in payload.get("semanas", [])}
    issues: list[Issue] = []
    for scenario in payload.get("escenarios", []):
        points = [
            {"periodo": weeks[week["semana"]], "valor": week["saldo"]}
            for week in scenario.get("semanas", [])
            if week.get("semana") in weeks and week.get("saldo") is not None
        ]
        if not points:
            continue
        issues.append(
            {
                "escenario": scenario["id"],
                "corte": date.fromisoformat(payload["fecha"]),
                "grano": "semana",
                "metodo": "calendario_de_vencimientos",
                "puntos": points,
                "detalle": {"saldo_inicial": payload.get("saldo_inicial")},
            }
        )
    return issues


def _fingerprint(issue: Issue) -> str:
    canonical = json.dumps(
        {"metodo": issue["metodo"], "puntos": issue["puntos"]},
        sort_keys=True,
        separators=(",", ":"),
    )
    return hashlib.sha256(canonical.encode()).hexdigest()


def record(
    db: Session,
    tenant: uuid.UUID,
    kind: str,
    key: str,
    payload: dict[str, Any],
    empresa: int | None = None,
) -> int:
    """Guarda la emisión de una previsión recién calculada. Devuelve cuántas filas añade.

    No añade nada si la última emisión de esa serie y escenario es del mismo día o tiene los
    mismos puntos: una previsión que no cambia no es una emisión nueva. No hace commit.
    """
    issues = _treasury_issues(payload) if kind == "tesoreria" else _series_issues(payload)
    added = 0
    for issue in issues:
        digest = _fingerprint(issue)
        last = db.execute(
            text(
                "SELECT corte, huella FROM af2_forecast_issues"
                " WHERE tenant_id = :t AND kind = :k AND key = :c"
                "   AND empresa_id IS NOT DISTINCT FROM CAST(:e AS bigint)"
                "   AND escenario IS NOT DISTINCT FROM CAST(:s AS text)"
                " ORDER BY corte DESC, id DESC LIMIT 1"
            ),
            {"t": tenant, "k": kind, "c": key, "e": empresa, "s": issue["escenario"]},
        ).one_or_none()
        if last is not None and (last[0] >= issue["corte"] or last[1] == digest):
            continue
        db.add(
            Af2ForecastIssue(
                tenant_id=tenant,
                empresa_id=empresa,
                kind=kind,
                key=key,
                escenario=issue["escenario"],
                corte=issue["corte"],
                grano=issue["grano"],
                horizonte=len(issue["puntos"]),
                metodo=issue["metodo"],
                puntos=issue["puntos"],
                detalle=issue["detalle"],
                huella=digest,
            )
        )
        added += 1
    if added:
        db.flush()
    return added
