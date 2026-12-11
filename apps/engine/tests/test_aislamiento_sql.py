"""Aislamiento entre clientes en el SQL de BI+ (08a): ninguna consulta sobre una tabla de un cliente
puede ir sin `tenant_id`. Es una revisión automática del código, no de los datos: si alguien añade una
consulta que lee o escribe por identificador sin acotar al cliente, esta prueba falla.

Una consulta con el nombre de una tabla de cliente y sin la palabra `tenant_id` es sospechosa. Las
excepciones se listan abajo con su motivo, y cada una hay que revisarla a mano."""

import ast
import re
from pathlib import Path

from engine.models import Base

ENGINE = Path(__file__).resolve().parent.parent / "engine"
FILES = [
    *sorted((ENGINE / "bi_plus").glob("*.py")),
    ENGINE / "routers" / "bi_plus.py",
    ENGINE / "routers" / "clientes.py",
    ENGINE / "reports" / "clientes.py",
    *sorted((ENGINE / "simulador").glob("*.py")),
    ENGINE / "routers" / "simulador.py",
    *sorted((ENGINE / "proyectos").glob("*.py")),
    ENGINE / "routers" / "proyectos.py",
    *sorted((ENGINE / "af2").glob("*.py")),
    ENGINE / "routers" / "af2.py",
]
TENANT_TABLES = {table.name for table in Base.metadata.sorted_tables if "tenant_id" in table.c}
TABLE_REF = re.compile(r"\b(?:FROM|JOIN|UPDATE|INTO)\s+(?:public\.)?([a-z_]+)\b", re.IGNORECASE)
STATEMENT = re.compile(r"\b(SELECT|UPDATE|DELETE|INSERT)\b", re.IGNORECASE)

# (archivo, comienzo de la sentencia) -> por qué es correcta aunque no diga «tenant_id».
REVIEWED = {
    ("engine/bi_plus/audit.py", "SELECT count(*) FROM audit_findings f WHERE {}"): (
        "la cláusula se arma con `f.tenant_id = :t` como primera condición"
    ),
}


def _text(node: ast.AST) -> str | None:
    """Texto de una cadena, f-string o suma de cadenas; los huecos de un f-string valen «{}»."""
    if isinstance(node, ast.Constant) and isinstance(node.value, str):
        return node.value
    if isinstance(node, ast.JoinedStr):
        return "".join(str(v.value) if isinstance(v, ast.Constant) else "{}" for v in node.values)
    if isinstance(node, ast.BinOp) and isinstance(node.op, ast.Add):
        left, right = _text(node.left), _text(node.right)
        return None if left is None or right is None else left + right
    return None


def _statements(path: Path) -> list[tuple[int, str]]:
    """Sentencias completas: solo la cadena de más arriba, no sus trozos."""
    tree = ast.parse(path.read_text())
    inner: set[int] = set()
    for node in ast.walk(tree):
        if isinstance(node, ast.JoinedStr | ast.BinOp):
            inner.update(id(child) for child in ast.walk(node) if child is not node)
    found = []
    for node in ast.walk(tree):
        if id(node) in inner or not isinstance(node, ast.Constant | ast.JoinedStr | ast.BinOp):
            continue
        value = _text(node)
        if value and len(value) > 20 and STATEMENT.search(value):
            found.append((node.lineno, re.sub(r"\s+", " ", value).strip()))
    return found


def test_las_tablas_de_cliente_se_detectan() -> None:
    # Si el modelo cambiara y esta lista se quedara vacía, la prueba de abajo no vigilaría nada.
    assert {
        "audit_findings",
        "improvement_actions",
        "scenarios",
        "tax_declarations",
    } <= TENANT_TABLES
    assert len(FILES) > 10


def test_ninguna_consulta_sobre_tablas_de_cliente_va_sin_tenant_id() -> None:
    suspicious = []
    for path in FILES:
        relative = str(path.relative_to(ENGINE.parent))
        for line, statement in _statements(path):
            touched = {name for name in TABLE_REF.findall(statement) if name in TENANT_TABLES}
            if not touched or "tenant_id" in statement:
                continue
            if any(relative == f and statement.startswith(s) for (f, s) in REVIEWED):
                continue
            suspicious.append(f"{relative}:{line} {sorted(touched)} {statement[:110]}")
    assert suspicious == [], "Consultas sobre tablas de cliente sin tenant_id:\n" + "\n".join(
        suspicious
    )


def test_cada_excepcion_revisada_sigue_existiendo() -> None:
    """Una excepción que ya no corresponde a ninguna sentencia es ruido: se borra."""
    seen = {(str(p.relative_to(ENGINE.parent)), s) for p in FILES for _, s in _statements(p)}
    for file, start in REVIEWED:
        assert any(f == file and s.startswith(start) for f, s in seen), (file, start)


def test_el_detector_encuentra_una_consulta_sin_tenant_id(tmp_path: Path) -> None:
    """La propia revisión se prueba: un UPDATE por identificador sin cliente es sospechoso."""
    sample = tmp_path / "ejemplo.py"
    sample.write_text('QUERY = "UPDATE improvement_actions SET estado = :e WHERE id = :i"\n')
    ((line, statement),) = _statements(sample)
    assert TABLE_REF.findall(statement) == ["improvement_actions"]
    assert "tenant_id" not in statement and line == 1
