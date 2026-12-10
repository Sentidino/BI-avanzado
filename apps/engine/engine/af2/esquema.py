"""Validación de una consulta fija contra `consulta_fija.schema.json`.

El esquema del paquete (JSON Schema 2020-12) es el contrato de lo que se guarda al fijar una
consulta. Solo usa un puñado de palabras clave, así que se valida aquí con un validador pequeño de
ese subconjunto en vez de añadir una dependencia al motor. Si el esquema empezara a usar una
palabra clave que este validador no conoce, se rechaza al cargarlo: no se valida a medias. Una
prueba compara este validador con una implementación completa de JSON Schema.
"""

import json
import re
from datetime import date
from functools import lru_cache
from typing import Any

from engine.metrics.catalog import catalog_dir

SCHEMA_FILE = "af2/consulta_fija.schema.json"
# Palabras clave que el validador entiende. `title` y `$schema` no validan nada.
KEYWORDS = frozenset(
    {
        "$schema", "title", "type", "properties", "required", "additionalProperties", "const",
        "enum", "minLength", "maxLength", "pattern", "items", "minItems", "maxItems",
        "uniqueItems", "oneOf", "format", "minimum", "maximum",
    }
)  # fmt: skip
FORMATS = frozenset({"date"})


class SchemaError(ValueError):
    """El esquema usa algo que este validador no sabe comprobar."""


def _check_schema(node: Any, path: str = "#") -> None:
    if not isinstance(node, dict):
        raise SchemaError(f"{path}: se esperaba un objeto de esquema.")
    unknown = set(node) - KEYWORDS
    if unknown:
        raise SchemaError(f"{path}: palabras clave no admitidas: {sorted(unknown)}.")
    if "format" in node and node["format"] not in FORMATS:
        raise SchemaError(f"{path}: formato no admitido: {node['format']}.")
    if node.get("additionalProperties", False) is not False:
        raise SchemaError(f"{path}: solo se admite additionalProperties: false.")
    for name, child in node.get("properties", {}).items():
        _check_schema(child, f"{path}/properties/{name}")
    if "items" in node:
        _check_schema(node["items"], f"{path}/items")
    for index, child in enumerate(node.get("oneOf", [])):
        _check_schema(child, f"{path}/oneOf/{index}")


@lru_cache(maxsize=1)
def load_schema() -> dict[str, Any]:
    schema: dict[str, Any] = json.loads((catalog_dir() / SCHEMA_FILE).read_text())
    _check_schema(schema)
    return schema


def _is_type(value: Any, kind: str) -> bool:
    if kind == "null":
        return value is None
    if kind == "boolean":
        return isinstance(value, bool)
    if kind == "string":
        return isinstance(value, str)
    if kind == "integer":
        return (isinstance(value, int) and not isinstance(value, bool)) or (
            isinstance(value, float) and value.is_integer()
        )
    if kind == "number":
        return isinstance(value, int | float) and not isinstance(value, bool)
    if kind == "object":
        return isinstance(value, dict)
    if kind == "array":
        return isinstance(value, list)
    raise SchemaError(f"Tipo no admitido: {kind}.")


def _same(left: Any, right: Any) -> bool:
    """Igualdad de JSON: 1 y true no son lo mismo, y 1 y 1.0 sí."""
    if isinstance(left, bool) or isinstance(right, bool):
        return isinstance(left, bool) and isinstance(right, bool) and left == right
    return bool(left == right)


def _valid_date(value: str) -> bool:
    if not re.fullmatch(r"\d{4}-\d{2}-\d{2}", value):
        return False
    try:
        date.fromisoformat(value)
    except ValueError:
        return False
    return True


def errors(value: Any, schema: dict[str, Any], path: str = "") -> list[str]:
    """Errores de `value` frente a un esquema del subconjunto admitido. Lista vacía: es válido."""
    where = path or "(raíz)"
    found: list[str] = []
    if "const" in schema and not _same(value, schema["const"]):
        found.append(f"{where}: debe ser {json.dumps(schema['const'], ensure_ascii=False)}.")
    if "enum" in schema and not any(_same(value, option) for option in schema["enum"]):
        found.append(f"{where}: no es uno de los valores admitidos.")
    if "type" in schema:
        kinds = schema["type"] if isinstance(schema["type"], list) else [schema["type"]]
        if not any(_is_type(value, kind) for kind in kinds):
            found.append(f"{where}: tipo no admitido.")
            return found
    if isinstance(value, str):
        if len(value) < schema.get("minLength", 0):
            found.append(f"{where}: demasiado corto.")
        if "maxLength" in schema and len(value) > schema["maxLength"]:
            found.append(f"{where}: demasiado largo.")
        if "pattern" in schema and re.search(schema["pattern"], value) is None:
            found.append(f"{where}: formato no admitido.")
        if schema.get("format") == "date" and not _valid_date(value):
            found.append(f"{where}: no es una fecha (AAAA-MM-DD).")
    if isinstance(value, int | float) and not isinstance(value, bool):
        if "minimum" in schema and value < schema["minimum"]:
            found.append(f"{where}: por debajo del mínimo.")
        if "maximum" in schema and value > schema["maximum"]:
            found.append(f"{where}: por encima del máximo.")
    if isinstance(value, list):
        if len(value) < schema.get("minItems", 0):
            found.append(f"{where}: faltan elementos.")
        if "maxItems" in schema and len(value) > schema["maxItems"]:
            found.append(f"{where}: sobran elementos.")
        if schema.get("uniqueItems") and any(
            _same(a, b) for i, a in enumerate(value) for b in value[i + 1 :]
        ):
            found.append(f"{where}: hay elementos repetidos.")
        if "items" in schema:
            for index, item in enumerate(value):
                found.extend(errors(item, schema["items"], f"{path}[{index}]"))
    if isinstance(value, dict):
        properties = schema.get("properties", {})
        for name in schema.get("required", []):
            if name not in value:
                found.append(f"{where}: falta «{name}».")
        if schema.get("additionalProperties") is False:
            for name in value:
                if name not in properties:
                    found.append(f"{where}: sobra «{name}».")
        for name, child in properties.items():
            if name in value:
                found.extend(errors(value[name], child, f"{path}.{name}" if path else name))
    if "oneOf" in schema:
        matches = [option for option in schema["oneOf"] if not errors(value, option, path)]
        if len(matches) != 1:
            # Si alguna rama comparte el «template» o el «mode», sus errores son los que ayudan.
            close = [
                option
                for option in schema["oneOf"]
                if isinstance(value, dict)
                and any(
                    "const" in spec and _same(value.get(key), spec["const"])
                    for key, spec in option.get("properties", {}).items()
                    if key in ("template", "mode")
                )
            ]
            if len(close) == 1:
                found.extend(errors(value, close[0], path))
            else:
                found.append(f"{where}: no encaja con ninguna de las formas admitidas.")
    return found


def validate_query(definition: Any) -> list[str]:
    """Errores de una consulta fija frente al esquema del paquete."""
    return errors(definition, load_schema())
