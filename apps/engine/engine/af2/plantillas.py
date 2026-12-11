"""Registro de plantillas de cálculo de «Análisis financiero II».

Una plantilla es un cálculo con nombre, versión y parámetros admitidos. La IA propone una
plantilla y sus parámetros; nunca escribe SQL ni fórmulas. El refresco de una consulta fijada
vuelve a ejecutar la misma plantilla con la misma versión.

Las diez plantillas de los informes I01 a I10 están registradas. Una plantilla está desactivada
hasta que se le da su cálculo, implementado y verificado: no se ejecuta ni devuelve cifras de
ejemplo. Activa: `weekly_liquidity` (I05, AF2-03).
"""

import uuid
from collections.abc import Callable, Mapping
from dataclasses import dataclass, replace
from datetime import date
from typing import Any

from pydantic import BaseModel, ConfigDict
from sqlalchemy.orm import Session

from engine.af2.paquete import Result


class NoParams(BaseModel):
    """Plantilla sin parámetros: cualquier parámetro que llegue se rechaza."""

    model_config = ConfigDict(extra="forbid")


@dataclass(frozen=True)
class Context:
    """Lo que el motor ya ha resuelto antes de calcular: cliente, empresa, moneda y corte."""

    db: Session
    tenant: uuid.UUID
    empresa_id: int
    moneda: str
    corte: date
    parametros: BaseModel


Runner = Callable[[Context], Result]


@dataclass(frozen=True)
class Template:
    id: str
    informe: str
    titulo: str
    pregunta: str
    # Alias de la métrica en el esquema de consulta fija (paquete/consulta_fija.schema.json).
    metrica: str
    grano: str
    series: tuple[str, ...]
    graficas: tuple[str, ...]
    version: str = "1"
    parametros: type[BaseModel] = NoParams
    # Sin cálculo, la plantilla está desactivada.
    calculo: Runner | None = None

    @property
    def disponible(self) -> bool:
        return self.calculo is not None

    def to_json(self) -> dict[str, Any]:
        return {
            "id": self.id,
            "informe": self.informe,
            "titulo": self.titulo,
            "pregunta": self.pregunta,
            "metrica": self.metrica,
            "grano": self.grano,
            "series": list(self.series),
            "graficas": list(self.graficas),
            "version": self.version,
            "disponible": self.disponible,
            "parametros": self.parametros.model_json_schema(),
        }


_ALL = (
    Template(
        "monthly_net_result",
        "I01",
        "Salud de mi empresa",
        "¿Cómo estoy hoy?",
        "F013.net_result",
        "mes",
        ("actual",),
        ("lineas", "tabla"),
    ),
    Template(
        "monthly_margin",
        "I02",
        "Ventas, gastos y beneficio",
        "¿Crece mi beneficio al ritmo de las ventas?",
        "R03.gross_margin",
        "mes",
        ("actual",),
        ("lineas", "tabla"),
    ),
    Template(
        "profit_to_cash",
        "I03",
        "Del beneficio al dinero",
        "¿Por qué gano dinero pero baja el banco?",
        "profit_to_cash_bridge",
        "mes",
        ("actual",),
        ("cascada", "tabla"),
    ),
    Template(
        "overdue_by_bucket",
        "I04",
        "Cobros, pagos y existencias",
        "¿Dónde está inmovilizado mi dinero?",
        "open_overdue_amount",
        "dia",
        ("actual",),
        ("barras", "tabla"),
    ),
    Template(
        "weekly_liquidity",
        "I05",
        "Tesorería a 13 semanas",
        "¿Cuándo podría faltar dinero?",
        "D08.weekly_headroom",
        "semana",
        ("base", "downside", "upside"),
        ("lineas", "tabla"),
    ),
    Template(
        "debt_maturities",
        "I06",
        "Balance, solvencia y deuda",
        "¿Puedo sostener la deuda?",
        "D11.principal_due",
        "mes",
        ("contracted",),
        ("barras", "tabla"),
    ),
    Template(
        "sales_vs_budget",
        "I07",
        "Presupuesto, previsión y acierto",
        "¿Cómo cerraré el año y cuánto acertamos antes?",
        "F001.net_sales",
        "mes",
        ("actual", "budget"),
        ("lineas", "barras", "tabla"),
    ),
    Template(
        "segment_margin",
        "I08",
        "Rentabilidad por cliente, producto o proyecto",
        "¿Qué parte del negocio deja margen?",
        "attributable_margin_amount",
        "mes",
        ("actual",),
        ("barras", "tabla"),
    ),
    Template(
        "cash_with_decision",
        "I09",
        "Inversiones y contrataciones",
        "¿Puedo asumir esta decisión?",
        "scenario_cash_balance",
        "semana",
        ("without_decision", "with_decision"),
        ("lineas", "tabla"),
    ),
    Template(
        "investment_sensitivity",
        "I10",
        "Valoración de la empresa",
        "¿Qué rango de valor se justifica y a qué retorno?",
        "equity_value",
        "anio",
        ("base",),
        ("mapa_de_calor", "tabla"),
    ),
)

TEMPLATES: Mapping[str, Template] = {template.id: template for template in _ALL}


def _active() -> dict[str, Template]:
    """Plantillas con su cálculo ya activado. Se importan aquí para no cruzar dependencias."""
    from engine.af2 import resultados, tesoreria

    return {
        "monthly_net_result": replace(
            TEMPLATES["monthly_net_result"],
            calculo=resultados.monthly_net_result,
        ),
        "weekly_liquidity": replace(
            TEMPLATES["weekly_liquidity"],
            series=("base", "downside"),
            parametros=tesoreria.Params,
            calculo=tesoreria.weekly_liquidity,
        ),
    }


def registry() -> Mapping[str, Template]:
    """Plantillas registradas, con las activas en su sitio."""
    return {**TEMPLATES, **{key: value for key, value in _active().items() if key in TEMPLATES}}
