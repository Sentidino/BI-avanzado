"""Paquete de resultados de una ejecución de «Análisis financiero II».

Es lo único que ve quien redacta (la IA) y quien dibuja (la interfaz): hechos con identificador,
series con sus puntos, gráficas, evidencias y limitaciones. Todo lo calcula el motor.

- Un importe desconocido es `None` (en JSON, `null`), nunca cero.
- Los decimales viajan como cadenas, con los decimales de su unidad.
- Cada referencia (evidencia de un hecho, serie de una gráfica, lo que afecta una limitación)
  tiene que existir en el mismo paquete: se comprueba al construirlo.
"""

import hashlib
import json
from dataclasses import dataclass, field
from datetime import date
from decimal import Decimal
from typing import Any, Literal, get_args

Unit = Literal[
    "moneda", "porcentaje", "puntos", "dias", "semanas", "meses", "veces", "unidades"
]  # fmt: skip
Nature = Literal["observado", "estimado", "declarado"]
PointState = Literal["real", "previsto"]
Grain = Literal["dia", "semana", "mes", "anio", "categoria"]
ChartKind = Literal["lineas", "barras", "cascada", "mapa_de_calor", "tabla"]
EvidenceKind = Literal["documento", "consulta", "supuesto", "ajuste", "configuracion"]
Status = Literal["ok", "partial", "missing"]
Reconciliation = Literal["no_medida", "parcial", "conciliada"]

# Decimales con los que se publica cada unidad. Se redondea solo aquí, al presentar.
DECIMALS: dict[str, Decimal] = {
    "moneda": Decimal("0.01"),
    "porcentaje": Decimal("0.01"),
    "puntos": Decimal("0.01"),
    "veces": Decimal("0.01"),
    "dias": Decimal("1"),
    "semanas": Decimal("1"),
    "meses": Decimal("1"),
    "unidades": Decimal("1"),
}

# Códigos de salida parcial: por qué falta algo o por qué una cifra es provisional, dicho en
# lenguaje llano. Una plantilla solo puede usar los de esta lista.
LIMIT_CODES: dict[str, str] = {
    "sin_datos": "No hay datos de esta empresa para lo que se pide.",
    "sin_saldo_inicial": "Falta el saldo de caja y bancos a la fecha de corte.",
    "definicion_provisional": (
        "La definición de esta cifra no está cerrada (intereses e impuestos): es provisional."
    ),
    "datos_desactualizados": (
        "La última sincronización correcta es anterior a la fecha de corte: puede faltar "
        "información reciente."
    ),
    "cuadre_pendiente": (
        "El cuadre con Odoo de algún periodo no ha salido: las cifras son provisionales."
    ),
    "balance_no_cuadra": (
        "El balance no cuadra a la fecha de corte: no se dan conclusiones de solvencia."
    ),
    "periodo_incompleto": "El último periodo no está cerrado: su cifra es provisional.",
    "historia_insuficiente": "No hay historia suficiente para calcularlo con garantías.",
    "sin_coste_fiable": "Falta un coste fiable: se dan las ventas y el margen queda pendiente.",
    "sin_tipo_de_cambio": (
        "Falta el tipo de cambio de alguna operación: el total convertido no está disponible."
    ),
    "conciliacion_no_medida": (
        "La caja es el saldo contable: no se ha medido cuánto está conciliado con el banco."
    ),
    "pendiente_a_hoy": (
        "Lo pendiente de cobro o de pago es el de hoy, no el que había en la fecha de corte."
    ),
    "inversion_no_pagada": (
        "La inversión es la contabilizada en el periodo, no la pagada: aún no se copian los "
        "pagos de Odoo."
    ),
    "sin_reserva_operativa": (
        "Falta la reserva operativa: se da la caja y el colchón sobre la reserva queda pendiente."
    ),
    "sin_lineas_de_credito": ("Faltan las líneas de crédito: se da la caja antes de financiación."),
    "sin_calendario_de_deuda": (
        "Faltan los préstamos con sus vencimientos: no se puede dar el calendario de deuda."
    ),
    "sin_presupuesto": "No hay un presupuesto aprobado para esta empresa y este periodo.",
    "sin_previsiones_guardadas": (
        "Todavía no hay previsiones guardadas con las que medir el acierto: precisión histórica "
        "pendiente."
    ),
    "supuesto_caducado": (
        "Un supuesto del escenario ya no se puede aplicar: escenario pendiente de revisión."
    ),
    "ebitda_no_positivo": "El EBITDA no es positivo: el múltiplo no es significativo.",
    "sin_tasa_de_descuento": (
        "Falta la tasa de descuento: se dan los flujos y el valor actual queda pendiente."
    ),
    "sin_precio": "Falta el precio pedido: no se puede concluir sobre la oferta.",
    "perimetro_parcial": (
        "Falta alguna empresa del perímetro pedido: no se publica un total incompleto."
    ),
}

_UNITS = frozenset(get_args(Unit))
_ID_FIRST = "abcdefghijklmnopqrstuvwxyz"
_ID_REST = _ID_FIRST + "0123456789_"


class PackageError(ValueError):
    """El resultado de una plantilla no cumple el contrato: es un error de programación."""


def _check_id(value: str, what: str) -> None:
    if not (0 < len(value) <= 60 and value[0] in _ID_FIRST and set(value) <= set(_ID_REST)):
        raise PackageError(f"Identificador de {what} no válido: «{value}».")


def decimal_text(value: Decimal | None, unit: str) -> str | None:
    """Decimal a cadena con los decimales de su unidad. Lo desconocido sigue siendo `None`."""
    if value is None:
        return None
    if not isinstance(value, Decimal):
        raise PackageError("Los valores de un paquete son Decimal, nunca coma flotante.")
    if not value.is_finite():
        raise PackageError("Un valor no es un número finito.")
    quantized = value.quantize(DECIMALS[unit])
    # Sin «-0.00»: un cero es un cero.
    return format(quantized if quantized != 0 else abs(quantized), "f")


@dataclass(frozen=True)
class Evidence:
    """De dónde sale una cifra: un documento de Odoo, una consulta, un supuesto o un ajuste."""

    id: str
    tipo: EvidenceKind
    etiqueta: str
    # Lo que la interfaz necesita para abrir el detalle (modelo e id de Odoo, métrica, etc.).
    referencia: dict[str, Any] = field(default_factory=dict)

    def to_json(self) -> dict[str, Any]:
        return {
            "id": self.id,
            "tipo": self.tipo,
            "etiqueta": self.etiqueta,
            "referencia": self.referencia,
        }


@dataclass(frozen=True)
class Comparison:
    """Comparación ya calculada de un hecho con su periodo equivalente."""

    etiqueta: str
    valor: Decimal | None
    diferencia: Decimal | None
    # En tanto por ciento. `None` si la base es nula o negativa: el cambio se explica en euros.
    diferencia_pct: Decimal | None = None

    def to_json(self, unit: str) -> dict[str, Any]:
        return {
            "etiqueta": self.etiqueta,
            "valor": decimal_text(self.valor, unit),
            "diferencia": decimal_text(self.diferencia, unit),
            "diferencia_pct": decimal_text(self.diferencia_pct, "porcentaje"),
        }


@dataclass(frozen=True)
class Fact:
    """Una cifra con nombre: lo único que la narración puede citar."""

    id: str
    etiqueta: str
    valor: Decimal | None
    unidad: Unit
    naturaleza: Nature = "observado"
    # Fecha a la que se refiere el hecho (un saldo, la semana del mínimo). No es la de cálculo.
    fecha: date | None = None
    comparacion: Comparison | None = None
    cobertura: str | None = None
    evidencias: tuple[str, ...] = ()

    def to_json(self) -> dict[str, Any]:
        return {
            "id": self.id,
            "etiqueta": self.etiqueta,
            "valor": decimal_text(self.valor, self.unidad),
            "unidad": self.unidad,
            "naturaleza": self.naturaleza,
            "fecha": self.fecha.isoformat() if self.fecha else None,
            "comparacion": self.comparacion.to_json(self.unidad) if self.comparacion else None,
            "cobertura": self.cobertura,
            "evidencias": list(self.evidencias),
        }


@dataclass(frozen=True)
class Point:
    """Un punto de una serie: una fecha (ISO) o una categoría, con su valor o sin él."""

    x: str
    valor: Decimal | None
    estado: PointState = "real"
    etiqueta: str | None = None


@dataclass(frozen=True)
class Series:
    id: str
    etiqueta: str
    grano: Grain
    eje: str
    unidad: Unit
    puntos: tuple[Point, ...]
    # Nombre del escenario si la serie es una simulación («base», «adverso»); `None` si es real.
    escenario: str | None = None

    def to_json(self) -> dict[str, Any]:
        return {
            "id": self.id,
            "etiqueta": self.etiqueta,
            "grano": self.grano,
            "eje": self.eje,
            "unidad": self.unidad,
            "escenario": self.escenario,
            "puntos": [
                {
                    "x": point.x,
                    "etiqueta": point.etiqueta,
                    "valor": decimal_text(point.valor, self.unidad),
                    "estado": point.estado,
                }
                for point in self.puntos
            ],
        }


@dataclass(frozen=True)
class Chart:
    """Qué series se dibujan juntas y con qué umbral. La gráfica la pinta la interfaz."""

    id: str
    tipo: ChartKind
    titulo: str
    series: tuple[str, ...]
    umbral: Decimal | None = None
    umbral_etiqueta: str | None = None

    def to_json(self, unit: str) -> dict[str, Any]:
        return {
            "id": self.id,
            "tipo": self.tipo,
            "titulo": self.titulo,
            "series": list(self.series),
            "umbral": decimal_text(self.umbral, unit),
            "umbral_etiqueta": self.umbral_etiqueta,
        }


@dataclass(frozen=True)
class Limit:
    """Una limitación con su código. `afecta` lista los hechos, series o gráficas que toca."""

    codigo: str
    afecta: tuple[str, ...] = ()
    # El dato concreto que falta o la fecha a la que se refiere, si ayuda a explicarlo.
    detalle: str | None = None

    def to_json(self) -> dict[str, Any]:
        return {
            "codigo": self.codigo,
            "mensaje": LIMIT_CODES[self.codigo],
            "afecta": list(self.afecta),
            "detalle": self.detalle,
        }


@dataclass(frozen=True)
class Result:
    """Lo que devuelve una plantilla. El motor le añade el contexto y lo convierte en paquete."""

    hechos: tuple[Fact, ...] = ()
    series: tuple[Series, ...] = ()
    graficas: tuple[Chart, ...] = ()
    evidencias: tuple[Evidence, ...] = ()
    limitaciones: tuple[Limit, ...] = ()
    fuentes: tuple[str, ...] = ()
    periodo_comparable: tuple[date, date] | None = None
    supuestos_version: str | None = None
    conciliacion: Reconciliation = "no_medida"


def _unique(ids: list[str], what: str) -> set[str]:
    for value in ids:
        _check_id(value, what)
    if len(set(ids)) != len(ids):
        repeated = sorted({value for value in ids if ids.count(value) > 1})
        raise PackageError(f"Identificadores de {what} repetidos: {', '.join(repeated)}.")
    return set(ids)


def check(result: Result) -> None:
    """Comprueba el contrato: identificadores únicos, unidades y referencias que existen."""
    evidence = _unique([item.id for item in result.evidencias], "evidencia")
    facts = _unique([item.id for item in result.hechos], "hecho")
    series = _unique([item.id for item in result.series], "serie")
    charts = _unique([item.id for item in result.graficas], "gráfica")
    for fact in result.hechos:
        if fact.unidad not in _UNITS:
            raise PackageError(f"Unidad desconocida en el hecho «{fact.id}»: {fact.unidad}.")
        missing = [ref for ref in fact.evidencias if ref not in evidence]
        if missing:
            raise PackageError(f"El hecho «{fact.id}» cita evidencias que no existen: {missing}.")
    by_id = {item.id: item for item in result.series}
    for item in result.series:
        if item.unidad not in _UNITS:
            raise PackageError(f"Unidad desconocida en la serie «{item.id}»: {item.unidad}.")
    for chart in result.graficas:
        missing = [ref for ref in chart.series if ref not in series]
        if missing or not chart.series:
            raise PackageError(f"La gráfica «{chart.id}» cita series que no existen: {missing}.")
        # Una gráfica no mezcla unidades: evita los dobles ejes.
        if len({by_id[ref].unidad for ref in chart.series}) > 1:
            raise PackageError(f"La gráfica «{chart.id}» mezcla series de unidades distintas.")
    known = facts | series | charts
    for limit in result.limitaciones:
        if limit.codigo not in LIMIT_CODES:
            raise PackageError(f"Código de limitación desconocido: «{limit.codigo}».")
        missing = [ref for ref in limit.afecta if ref not in known]
        if missing:
            raise PackageError(
                f"La limitación «{limit.codigo}» afecta a algo que no existe: {missing}."
            )


def status_of(result: Result) -> Status:
    """`missing` si no hay ninguna cifra que enseñar; `partial` si hay alguna limitación."""
    has_fact = any(fact.valor is not None for fact in result.hechos)
    has_point = any(point.valor is not None for item in result.series for point in item.puntos)
    if not has_fact and not has_point:
        return "missing"
    return "partial" if result.limitaciones else "ok"


def body(result: Result) -> dict[str, Any]:
    """Parte del paquete que sale de la plantilla, ya en JSON."""
    check(result)
    by_id = {item.id: item for item in result.series}
    comparable = result.periodo_comparable
    return {
        "periodo_comparable": (
            {"desde": comparable[0].isoformat(), "hasta": comparable[1].isoformat()}
            if comparable
            else None
        ),
        "fuentes": list(result.fuentes),
        "conciliacion": result.conciliacion,
        "supuestos_version": result.supuestos_version,
        "hechos": [fact.to_json() for fact in result.hechos],
        "series": [item.to_json() for item in result.series],
        "graficas": [chart.to_json(by_id[chart.series[0]].unidad) for chart in result.graficas],
        "evidencias": [item.to_json() for item in result.evidencias],
        "limitaciones": [limit.to_json() for limit in result.limitaciones],
    }


def fingerprint(package: dict[str, Any]) -> str:
    """Huella del contenido: igual huella, mismo resultado. No depende de cuándo se ejecutó."""
    stable = {key: value for key, value in package.items() if key not in {"run_id", "creado"}}
    canonical = json.dumps(stable, sort_keys=True, separators=(",", ":"), ensure_ascii=False)
    return hashlib.sha256(canonical.encode()).hexdigest()
