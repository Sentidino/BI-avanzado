"""Fórmulas entre métricas: solo + - * /, paréntesis, números y nombres de métricas.

Se evalúan con Decimal. Una división entre cero, o un operando sin valor, da «sin resultado»
(None) en lugar de un error o un cero engañoso.
"""

import ast
import math
from collections.abc import Callable
from decimal import Decimal, DecimalException
from functools import lru_cache

# Una constante de una fórmula es un factor o un importe: nada legítimo pasa de aquí.
MAX_CONSTANT = 1e15

Value = Decimal | None


class FormulaError(ValueError):
    """La expresión no es válida."""


_BINARY: dict[type[ast.operator], Callable[[Decimal, Decimal], Decimal]] = {
    ast.Add: lambda a, b: a + b,
    ast.Sub: lambda a, b: a - b,
    ast.Mult: lambda a, b: a * b,
    ast.Div: lambda a, b: a / b,
}


@lru_cache(maxsize=4096)
def parse(expression: str) -> ast.expr:
    """Analiza y valida la expresión. El árbol se guarda: se evalúa miles de veces por consulta."""
    try:
        tree = ast.parse(expression, mode="eval")
    except SyntaxError as exc:
        raise FormulaError(f"Fórmula no válida: {expression}") from exc
    for node in ast.walk(tree):
        allowed = (
            ast.Expression, ast.BinOp, ast.UnaryOp, ast.Name, ast.Constant, ast.Load,
            ast.Add, ast.Sub, ast.Mult, ast.Div, ast.USub, ast.UAdd,
        )  # fmt: skip
        if not isinstance(node, allowed):
            raise FormulaError(f"Operación no permitida en la fórmula: {expression}")
        if isinstance(node, ast.Constant) and (
            isinstance(node.value, bool) or not isinstance(node.value, int | float)
        ):
            raise FormulaError(f"Constante no permitida en la fórmula: {expression}")
        if (
            isinstance(node, ast.Constant)
            and isinstance(node.value, int | float)
            and (not math.isfinite(node.value) or abs(node.value) > MAX_CONSTANT)
        ):
            raise FormulaError(f"Constante demasiado grande en la fórmula: {expression}")
    return tree.body


def names(expression: str) -> list[str]:
    """Nombres que usa la fórmula, en orden de aparición y sin repetir."""
    seen: dict[str, None] = {}
    for node in ast.walk(parse(expression)):
        if isinstance(node, ast.Name):
            seen.setdefault(node.id, None)
    return list(seen)


def evaluate(expression: str, values: Callable[[str], Value]) -> Value:
    def visit(node: ast.expr) -> Value:
        if isinstance(node, ast.Constant):
            return Decimal(str(node.value))
        if isinstance(node, ast.Name):
            return values(node.id)
        if isinstance(node, ast.UnaryOp):
            operand = visit(node.operand)
            if operand is None:
                return None
            return -operand if isinstance(node.op, ast.USub) else operand
        if isinstance(node, ast.BinOp):
            left, right = visit(node.left), visit(node.right)
            if left is None or right is None:
                return None
            if isinstance(node.op, ast.Div) and right == 0:
                return None
            try:
                return _BINARY[type(node.op)](left, right)
            except DecimalException:
                # Desbordamiento u operación sin sentido: sin resultado, no un error.
                return None
        raise FormulaError("Fórmula no válida.")

    return visit(parse(expression))
