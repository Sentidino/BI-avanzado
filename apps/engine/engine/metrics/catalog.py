"""Carga y valida el catálogo de métricas y las líneas de informe (packages/catalog)."""

import os
from functools import lru_cache
from pathlib import Path
from typing import Annotated, Literal

import yaml
from pydantic import BaseModel, ConfigDict, Field, model_validator

from engine.metrics import formula

ENGINE_ROOT = Path(__file__).resolve().parent.parent
# En desarrollo se lee del monorepo, que es la fuente. En Vercel la función solo contiene el
# directorio del motor, así que el build deja una copia dentro (`engine/build.py`).
CATALOG_DIRS = (ENGINE_ROOT.parent.parent.parent / "packages" / "catalog", ENGINE_ROOT / "_catalog")

Unit = Literal["moneda", "porcentaje", "dias", "unidades", "veces"]
Direction = Literal["sube_bueno", "sube_malo", "neutro"]
Category = Literal["resultados", "tesoreria", "circulante", "ventas", "compras", "comercial"]

# Nombres reservados de las fórmulas.
FORMULA_VARIABLES = {"dias"}


class _Strict(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)


class Line(_Strict):
    id: str
    nombre: str
    grupo: Literal["resultado", "activo", "pasivo", "patrimonio"]


class LinesCalc(_Strict):
    tipo: Literal["lineas"]
    naturaleza: Literal["flujo", "saldo", "variacion"]
    lineas: dict[str, Literal[1, -1]] = Field(min_length=1)


class FactFilter(_Strict):
    campo: str
    valor: str | bool


class FactCalc(_Strict):
    tipo: Literal["hecho"]
    fuente: str
    agregacion: Literal["suma", "contar", "contar_distintos"]
    campo: str | None = None
    fecha: str | None = None
    filtros: tuple[FactFilter, ...] = ()

    @model_validator(mode="after")
    def _check(self) -> "FactCalc":
        if self.agregacion != "contar" and not self.campo:
            raise ValueError(f"La agregación «{self.agregacion}» necesita un campo.")
        return self


class FormulaCalc(_Strict):
    tipo: Literal["formula"]
    expresion: str


class ConcentrationCalc(_Strict):
    tipo: Literal["concentracion"]
    metrica: str
    dimension: str
    n: int = Field(gt=0, le=1000)


class FilteredCalc(_Strict):
    """Otra métrica con filtros fijos: «gastos de las cuentas de marketing»."""

    tipo: Literal["filtrada"]
    metrica: str
    filtros: dict[str, tuple[int | str, ...]] = Field(min_length=1, max_length=4)

    @model_validator(mode="after")
    def _check(self) -> "FilteredCalc":
        for dimension, values in self.filtros.items():
            if not values or len(values) > 200:
                raise ValueError(f"El filtro «{dimension}» debe tener entre 1 y 200 valores.")
        return self


Calc = Annotated[
    LinesCalc | FactCalc | FormulaCalc | ConcentrationCalc | FilteredCalc,
    Field(discriminator="tipo"),
]


class Metric(_Strict):
    id: str = Field(pattern=r"^[a-z][a-z0-9_]*$")
    nombre: str
    descripcion: str
    categoria: Category
    unidad: Unit
    sentido: Direction
    calculo: Calc


class Catalog(_Strict):
    metricas: dict[str, Metric]
    lineas: dict[str, Line]
    pgc: dict[str, str]
    tipos_odoo: dict[str, str]

    def metric(self, metric_id: str) -> Metric:
        try:
            return self.metricas[metric_id]
        except KeyError as exc:
            raise KeyError(f"La métrica «{metric_id}» no existe en el catálogo.") from exc

    def components(self, metric_id: str) -> list[str]:
        """Métricas de las que depende directamente una métrica."""
        calc = self.metric(metric_id).calculo
        if isinstance(calc, FormulaCalc):
            return [n for n in formula.names(calc.expresion) if n not in FORMULA_VARIABLES]
        if isinstance(calc, ConcentrationCalc | FilteredCalc):
            return [calc.metrica]
        return []

    def formula_text(self, metric_id: str) -> str:
        """Fórmula legible, para el desplegable «Cómo se ha calculado»."""
        calc = self.metric(metric_id).calculo
        if isinstance(calc, FormulaCalc):
            return calc.expresion
        if isinstance(calc, LinesCalc):
            terms = [
                ("- " if sign < 0 else "+ ") + self.lineas[line].nombre
                for line, sign in calc.lineas.items()
            ]
            prefix = {"flujo": "Movimiento", "saldo": "Saldo", "variacion": "Variación del saldo"}
            return f"{prefix[calc.naturaleza]} de: " + " ".join(terms).removeprefix("+ ")
        if isinstance(calc, ConcentrationCalc):
            return f"{calc.metrica} de los {calc.n} mayores por {calc.dimension} / total * 100"
        if isinstance(calc, FilteredCalc):
            parts = [f"{dimension} ({len(values)})" for dimension, values in calc.filtros.items()]
            return f"{calc.metrica} solo de: " + ", ".join(parts)
        verb = {
            "suma": "Suma de",
            "contar": "Número de registros de",
            "contar_distintos": "Distintos de",
        }
        field = f" {calc.campo}" if calc.campo else ""
        return f"{verb[calc.agregacion]}{field} en {calc.fuente}".replace("de en", "en")


def catalog_dir() -> Path:
    override = os.environ.get("CATALOG_DIR")
    for candidate in ([Path(override)] if override else []) + list(CATALOG_DIRS):
        if (candidate / "metricas.yaml").is_file():
            return candidate
    raise FileNotFoundError("No se encuentra el catálogo de métricas (metricas.yaml).")


# Niveles de métricas que se apoyan en otras. El catálogo común no pasa de cinco.
MAX_DEPENDENCY_DEPTH = 8


def _validate(catalog: Catalog) -> None:
    for prefix, line in {**catalog.pgc, **catalog.tipos_odoo}.items():
        if line not in catalog.lineas:
            raise ValueError(f"La línea «{line}» ({prefix}) no existe en lineas.yaml.")
    for metric in catalog.metricas.values():
        calc = metric.calculo
        if isinstance(calc, LinesCalc):
            for line in calc.lineas:
                if line not in catalog.lineas:
                    raise ValueError(f"{metric.id}: la línea «{line}» no existe.")
        for component in catalog.components(metric.id):
            if component not in catalog.metricas:
                raise ValueError(f"{metric.id}: la métrica «{component}» no existe.")

    # Sin ciclos y sin cadenas interminables. Cada métrica se visita una sola vez: recorrer cada
    # camino de dependencias sería exponencial con métricas que se apoyan unas en otras.
    depth: dict[str, int] = {}
    visiting: list[str] = []

    def visit(metric_id: str) -> int:
        if metric_id in depth:
            return depth[metric_id]
        if metric_id in visiting:
            cycle = visiting[visiting.index(metric_id) :]
            raise ValueError("Dependencia circular: " + " -> ".join((*cycle, metric_id)))
        visiting.append(metric_id)
        level = 1 + max((visit(c) for c in catalog.components(metric_id)), default=0)
        visiting.pop()
        if level > MAX_DEPENDENCY_DEPTH:
            raise ValueError(
                f"{metric_id}: demasiados niveles de métricas que dependen de otras "
                f"(máximo {MAX_DEPENDENCY_DEPTH})."
            )
        depth[metric_id] = level
        return level

    for metric_id in catalog.metricas:
        visit(metric_id)


def extend_catalog(base: Catalog, custom: list[Metric]) -> Catalog:
    """Catálogo de un cliente: el común más sus métricas a medida. Valida que encajen."""
    for metric in custom:
        if metric.id in base.metricas:
            raise ValueError(f"Ya existe una métrica «{metric.id}» en el catálogo común.")
    extended = base.model_copy(
        update={"metricas": {**base.metricas, **{metric.id: metric for metric in custom}}}
    )
    _validate(extended)
    return extended


def load_catalog(directory: Path) -> Catalog:
    metrics = yaml.safe_load((directory / "metricas.yaml").read_text(encoding="utf-8"))
    lines = yaml.safe_load((directory / "lineas.yaml").read_text(encoding="utf-8"))
    ids = [m["id"] for m in metrics["metricas"]]
    duplicated = {i for i in ids if ids.count(i) > 1}
    if duplicated:
        raise ValueError(f"Métricas duplicadas en el catálogo: {sorted(duplicated)}")
    catalog = Catalog(
        metricas={m["id"]: Metric(**m) for m in metrics["metricas"]},
        lineas={line["id"]: Line(**line) for line in lines["lineas"]},
        pgc={str(k): v for k, v in lines["pgc"].items()},
        tipos_odoo=lines["tipos_odoo"],
    )
    _validate(catalog)
    return catalog


@lru_cache
def get_catalog() -> Catalog:
    return load_catalog(catalog_dir())
