"""Datos de liquidez que Odoo no tiene: reserva operativa, líneas de crédito y caja restringida.

Los introduce la administración del cliente, por empresa. Cada dato tiene vigencia: lo que se
calcula para una fecha usa lo vigente ese día. Nada se borra; se retira.

- **Reserva operativa**: caja mínima que la empresa quiere conservar. Vale la de vigencia más
  reciente; registrar una nueva sustituye a la anterior desde su fecha.
- **Línea de crédito**: límite y dispuesto. Solo cuenta como liquidez si es elegible
  (comprometida y desembolsable) y está vigente; lo disponible es el límite menos lo dispuesto.
- **Caja restringida**: parte del saldo de bancos que no se puede usar (pignorada, en garantía).

Sin dato no hay cero: sin reserva registrada, la reserva es `None`; sin líneas, el disponible es
`None`. La caja restringida sí vale cero si no hay ninguna: es lo habitual.
"""

import uuid
from dataclasses import dataclass
from datetime import date
from decimal import Decimal
from typing import Any, Literal

from sqlalchemy import select, text
from sqlalchemy.orm import Session

from engine.models import Af2LiquidityItem

ZERO = Decimal(0)
Kind = Literal["reserva", "linea", "restringida"]
KINDS: tuple[str, ...] = ("reserva", "linea", "restringida")
MAX_ITEMS = 200


class LiquidityError(ValueError):
    def __init__(self, message: str, status: int = 422) -> None:
        super().__init__(message)
        self.status = status


@dataclass(frozen=True)
class Liquidity:
    """Lo vigente en una fecha para una empresa."""

    fecha: date
    reserva: Decimal | None
    reserva_id: int | None
    # Límite menos dispuesto de las líneas elegibles y vigentes. `None` si no hay ninguna línea.
    lineas_disponible: Decimal | None
    lineas: tuple[Af2LiquidityItem, ...]
    restringida: Decimal
    restringidas: tuple[Af2LiquidityItem, ...]


def _money(value: Decimal | None) -> str | None:
    return None if value is None else format(value.quantize(Decimal("0.01")), "f")


def _in_force(item: Af2LiquidityItem, day: date) -> bool:
    return item.vigente_desde <= day and (item.vigente_hasta is None or item.vigente_hasta >= day)


def active_items(db: Session, tenant: uuid.UUID, empresa: int) -> list[Af2LiquidityItem]:
    """Datos no retirados de una empresa, de cualquier vigencia."""
    return list(
        db.execute(
            select(Af2LiquidityItem)
            .where(
                Af2LiquidityItem.tenant_id == tenant,
                Af2LiquidityItem.empresa_id == empresa,
                Af2LiquidityItem.retirado_at.is_(None),
            )
            .order_by(Af2LiquidityItem.vigente_desde, Af2LiquidityItem.id)
        ).scalars()
    )


def resolve(items: list[Af2LiquidityItem], day: date) -> Liquidity:
    """Qué vale en una fecha, a partir de los datos no retirados de una empresa."""
    current = [item for item in items if _in_force(item, day)]
    reserves = [item for item in current if item.tipo == "reserva"]
    # La reserva de vigencia más reciente manda; a igual fecha, la última registrada.
    reserve = max(reserves, key=lambda item: (item.vigente_desde, item.id), default=None)
    lines = tuple(item for item in current if item.tipo == "linea")
    restricted = tuple(item for item in current if item.tipo == "restringida")
    available = (
        sum(
            (item.importe - (item.dispuesto or ZERO) for item in lines if item.elegible),
            ZERO,
        )
        if lines
        else None
    )
    return Liquidity(
        fecha=day,
        reserva=reserve.importe if reserve else None,
        reserva_id=reserve.id if reserve else None,
        lineas_disponible=available,
        lineas=lines,
        restringida=sum((item.importe for item in restricted), ZERO),
        restringidas=restricted,
    )


def at(db: Session, tenant: uuid.UUID, empresa: int, day: date) -> Liquidity:
    """Reserva, líneas y caja restringida vigentes ese día para una empresa."""
    return resolve(active_items(db, tenant, empresa), day)


def _item_json(item: Af2LiquidityItem, day: date, reserve_id: int | None) -> dict[str, Any]:
    in_force = _in_force(item, day)
    if item.retirado_at is not None:
        state = "retirado"
    elif item.vigente_desde > day:
        state = "futuro"
    elif not in_force:
        state = "vencido"
    elif item.tipo == "reserva" and item.id != reserve_id:
        state = "sustituido"
    else:
        state = "vigente"
    return {
        "id": item.id,
        "tipo": item.tipo,
        "nombre": item.nombre,
        "importe": _money(item.importe),
        "dispuesto": _money(item.dispuesto),
        "disponible": (
            _money(item.importe - (item.dispuesto or ZERO)) if item.tipo == "linea" else None
        ),
        "elegible": item.elegible if item.tipo == "linea" else None,
        "vigente_desde": item.vigente_desde.isoformat(),
        "vigente_hasta": item.vigente_hasta.isoformat() if item.vigente_hasta else None,
        "nota": item.nota,
        "estado": state,
        "creado": item.created_at.isoformat(),
        "retirado": item.retirado_at.isoformat() if item.retirado_at else None,
    }


def _company_exists(db: Session, tenant: uuid.UUID, empresa: int) -> bool:
    return bool(
        db.execute(
            text(
                "SELECT EXISTS (SELECT 1 FROM mart.dim_empresa"
                " WHERE tenant_id = :t AND empresa_id = :e)"
            ),
            {"t": tenant, "e": empresa},
        ).scalar()
    )


def overview(db: Session, tenant: uuid.UUID, empresa: int, day: date) -> dict[str, Any]:
    """Lo vigente hoy y todos los datos de la empresa, también los retirados."""
    if not _company_exists(db, tenant, empresa):
        raise LiquidityError("Esa empresa no existe en la copia de Odoo de este cliente.", 404)
    rows = list(
        db.execute(
            select(Af2LiquidityItem)
            .where(Af2LiquidityItem.tenant_id == tenant, Af2LiquidityItem.empresa_id == empresa)
            .order_by(
                Af2LiquidityItem.retirado_at.is_not(None),
                Af2LiquidityItem.vigente_desde.desc(),
                Af2LiquidityItem.id.desc(),
            )
            .limit(MAX_ITEMS)
        ).scalars()
    )
    now = resolve([item for item in rows if item.retirado_at is None], day)
    return {
        "empresa_id": empresa,
        "fecha": day.isoformat(),
        "resumen": {
            "reserva": _money(now.reserva),
            "lineas_disponible": _money(now.lineas_disponible),
            "lineas": len(now.lineas),
            "restringida": _money(now.restringida),
        },
        "datos": [_item_json(item, day, now.reserva_id) for item in rows],
    }


def create(
    db: Session,
    tenant: uuid.UUID,
    empresa: int,
    *,
    kind: str,
    name: str,
    amount: Decimal,
    drawn: Decimal | None,
    eligible: bool,
    since: date,
    until: date | None,
    note: str | None,
    user: uuid.UUID | None,
) -> Af2LiquidityItem:
    """Registra un dato de liquidez. No hace commit."""
    if not _company_exists(db, tenant, empresa):
        raise LiquidityError("Esa empresa no existe en la copia de Odoo de este cliente.", 404)
    if kind not in KINDS:
        raise LiquidityError("Tipo de dato desconocido.")
    if amount < 0:
        raise LiquidityError("El importe no puede ser negativo.")
    if until is not None and until < since:
        raise LiquidityError("La fecha de fin no puede ser anterior a la de inicio.")
    if kind == "linea":
        drawn = drawn if drawn is not None else ZERO
        if drawn < 0 or drawn > amount:
            raise LiquidityError("Lo dispuesto debe estar entre cero y el límite de la línea.")
    elif drawn is not None:
        raise LiquidityError("Solo una línea de crédito tiene importe dispuesto.")
    item = Af2LiquidityItem(
        tenant_id=tenant,
        empresa_id=empresa,
        tipo=kind,
        nombre=name.strip(),
        importe=amount,
        dispuesto=drawn,
        elegible=eligible if kind == "linea" else True,
        vigente_desde=since,
        vigente_hasta=until,
        nota=(note or "").strip() or None,
        created_by=user,
    )
    db.add(item)
    db.flush()
    return item


def retire(db: Session, tenant: uuid.UUID, item_id: int, user: uuid.UUID | None) -> dict[str, Any]:
    """Retira un dato: deja de contar, pero no se borra. No hace commit."""
    item = db.execute(
        select(Af2LiquidityItem).where(
            Af2LiquidityItem.tenant_id == tenant, Af2LiquidityItem.id == item_id
        )
    ).scalar_one_or_none()
    if item is None:
        raise LiquidityError("Dato no encontrado.", 404)
    if item.retirado_at is not None:
        raise LiquidityError("Ese dato ya estaba retirado.", 409)
    db.execute(
        text(
            "UPDATE af2_liquidity_items SET retirado_at = now(), retirado_por = :u"
            " WHERE tenant_id = :t AND id = :i"
        ),
        {"t": tenant, "i": item_id, "u": user},
    )
    db.flush()
    db.refresh(item)
    return {"id": item.id, "tipo": item.tipo, "nombre": item.nombre, "empresa_id": item.empresa_id}
