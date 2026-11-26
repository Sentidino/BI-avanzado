"""Fábrica de casos fiscales para las pruebas (05b-7). Nunca forma parte del producto.

Los tres casos numéricos de la guía de auditoría fiscal del proyecto, con datos ficticios:

- **A.** Distribuidora alimentaria, IVA repercutido del tercer trimestre: el libro recoge 12.810,00
  y la declaración presentada 12.600,00. Queda un residuo de 210,00, que coincide con la factura V-184.
- **B.** Ingeniería, Impuesto sobre Sociedades: resultado de 80.000,00 y una sanción no deducible de
  2.000,00 dan una base de 82.000,00, una cuota de 20.500,00 al tipo del ejemplo y 14.000,00 a ingresar
  tras 6.000,00 de pagos fraccionados y 500,00 de retenciones.
- **D.** Deuda de 3.200,00 con dos pagos de 2.000,00 y 1.200,00: saldo pendiente 0,00; con solo el
  primero, 1.200,00 pendientes de acreditar.

Qué se espera de cada caso está escrito a mano, como cifras, y es el oráculo contra el que los
controles reales (F04, F06, F08 y la deuda) se probarán. Decisión D12: los datos sintéticos solo
existen en las pruebas. El producto no tiene modo demo ni empresas ficticias.

Todo importe es `Decimal`; en el motor y en JSON viaja como cadena.
"""

from dataclasses import dataclass
from datetime import date, timedelta
from decimal import ROUND_HALF_EVEN, Decimal
from typing import Any

from fastapi.testclient import TestClient
from sqlalchemy import Engine, text

from tests.support.crm import insert

CENT = Decimal("0.01")
D = Decimal
# Año completo anterior: sus fechas son siempre pasadas, así que las declaraciones se pueden cargar.
YEAR = date.today().year - 1
# Casilla ficticia: el número oficial de cada casilla lo fijará la regla verificada de cada control.
BOX_QUOTA = "CUOTA-DEV"
NOMBRE_DE_LA_FABRICA = "fiscal_cases"


class NotATestDatabase(RuntimeError):
    """La fábrica escribe datos ficticios: solo puede ejecutarse contra una base local de pruebas."""


def ensure_test_database(engine: Engine) -> None:
    host = engine.url.host or ""
    if host not in ("", "localhost", "127.0.0.1", "::1") and not host.startswith("/"):
        raise NotATestDatabase(f"La fábrica de casos fiscales no escribe en {host}.")


def money(value: Decimal) -> str:
    return format(value.quantize(CENT, rounding=ROUND_HALF_EVEN), "f")


@dataclass(frozen=True)
class FiscalCase:
    id: str
    titulo: str
    fuente: str
    esperado: dict[str, str]


# --- Caso A: IVA repercutido del tercer trimestre -------------------------------------------

CASE_A = FiscalCase(
    "A",
    "Distribuidora alimentaria: cuota repercutida del tercer trimestre",
    "Ejemplo A de la guía de auditoría fiscal",
    {
        "reconstruido": "12810.00",
        "declarado": "12600.00",
        "explicado": "0.00",
        "residuo": "210.00",
        "factura_pista": "V-184",
    },
)

# (número, día del tercer trimestre, cuota). La V-184 es la que explica la diferencia.
CASE_A_INVOICES: tuple[tuple[str, date, Decimal], ...] = (
    ("V-101", date(YEAR, 7, 9), D("4000.00")),
    ("V-122", date(YEAR, 7, 30), D("3500.00")),
    ("V-150", date(YEAR, 8, 21), D("2800.00")),
    ("V-171", date(YEAR, 9, 12), D("2300.00")),
    ("V-184", date(YEAR, 9, 30), D("210.00")),
)


def load_case_a(
    engine: Engine,
    tenant: str,
    client: TestClient,
    headers: dict[str, str],
    *,
    declare: bool = True,
) -> FiscalCase:
    """Facturas con su cuota en la cuenta 477 y, si se pide, el modelo 303 del tercer trimestre."""
    ensure_test_database(engine)
    insert(
        engine, "raw.account_account", tenant_id=tenant, odoo_id=477000, code="477000",
        name="Hacienda Pública, IVA repercutido", account_type="liability_current",
    )  # fmt: skip
    for index, (number, day, quota) in enumerate(CASE_A_INVOICES, start=1):
        insert(
            engine, "raw.account_move", tenant_id=tenant, odoo_id=index, name=number,
            move_type="out_invoice", state="posted", date=day, company_id=1, amount_tax=quota,
        )  # fmt: skip
        insert(
            engine, "raw.account_move_line", tenant_id=tenant, odoo_id=index * 10, move_id=index,
            date=day, company_id=1, parent_state="posted", account_id=477000, journal_id=1,
            debit=D(0), credit=quota, balance=-quota, display_type="tax",
        )  # fmt: skip
    if declare:
        declare_case_a(client, headers)
    return CASE_A


def declare_case_a(client: TestClient, headers: dict[str, str]) -> None:
    response = client.post(
        "/bi-plus/fiscal/declaraciones",
        headers=headers,
        json={
            "empresa": 1,
            "modelo": "303",
            "ejercicio": YEAR,
            "periodo": "3T",
            "tipo": "original",
            "fecha_presentacion": f"{YEAR}-10-20",
            "casillas": [{"casilla": BOX_QUOTA, "importe": CASE_A.esperado["declarado"]}],
        },
    )
    assert response.status_code == 200, response.text


# --- Caso B: Impuesto sobre Sociedades -----------------------------------------------------


@dataclass(frozen=True)
class CorporateTaxCase:
    resultado_antes_de_impuestos: Decimal
    gastos_no_deducibles: Decimal
    tipo: Decimal
    pagos_fraccionados: Decimal
    retenciones: Decimal


CASE_B_INPUT = CorporateTaxCase(D("80000.00"), D("2000.00"), D("25"), D("6000.00"), D("500.00"))
CASE_B = FiscalCase(
    "B",
    "Ingeniería: Impuesto sobre Sociedades y tesorería",
    "Ejemplo B de la guía de auditoría fiscal",
    {
        "base_imponible": "82000.00",
        "cuota": "20500.00",
        "efecto_de_la_sancion_en_la_cuota": "500.00",
        "adelantado": "6500.00",
        "a_ingresar": "14000.00",
    },
)


# Ejercicio y fecha de presentación del caso B cargado en la base de pruebas. El libro de pruebas
# tiene fechas fijas (2025 y 2026), así que el caso no depende del día en que se ejecute.
CASE_B_YEAR = 2025
CASE_B_PRESENTED = "2026-07-25"
# El libro de pruebas ya deja 700,00 de resultado en 2025: este ingreso lo lleva a 80.000,00.
CASE_B_EXTRA_INCOME = D("79300.00")


def load_case_b_ledger(engine: Engine, tenant: str) -> FiscalCase:
    """Lleva el resultado de 2025 de la empresa 1 a 80.000,00 sobre el libro de pruebas."""
    from sqlalchemy.orm import Session

    from engine.sync.mart import MART_VIEWS, refresh_view
    from tests.test_bi_plus_resultados import post

    ensure_test_database(engine)
    post(
        engine, tenant, 800, date(CASE_B_YEAR, 6, 15),
        [(700000, f"-{CASE_B_EXTRA_INCOME}"), (572000, f"{CASE_B_EXTRA_INCOME}")],
    )  # fmt: skip
    with Session(engine) as session:
        for view in MART_VIEWS:
            refresh_view(session, view)
        session.commit()
    return CASE_B


def declare_case_b(
    client: TestClient, headers: dict[str, str], boxes: dict[str, str], kind: str = "original"
) -> None:
    response = client.post(
        "/bi-plus/fiscal/declaraciones",
        headers=headers,
        json={
            "empresa": 1,
            "modelo": "200",
            "ejercicio": CASE_B_YEAR,
            "periodo": "0A",
            "tipo": kind,
            "fecha_presentacion": CASE_B_PRESENTED,
            "casillas": [{"casilla": box, "importe": amount} for box, amount in boxes.items()],
        },
    )
    assert response.status_code == 200, response.text


def simulate_corporate_tax(case: CorporateTaxCase) -> dict[str, str]:
    """Simulación estatal del ejemplo B, sin otros ajustes, reducciones, bases negativas ni
    deducciones. El tipo es un parámetro del ejemplo, no un valor verificado del producto."""
    base = case.resultado_antes_de_impuestos + case.gastos_no_deducibles
    quota = base * case.tipo / D(100)
    advanced = case.pagos_fraccionados + case.retenciones
    return {
        "base_imponible": money(base),
        "cuota": money(quota),
        "efecto_de_la_sancion_en_la_cuota": money(case.gastos_no_deducibles * case.tipo / D(100)),
        "adelantado": money(advanced),
        "a_ingresar": money(quota - advanced),
    }


# --- Caso D: deuda tributaria y pagos ------------------------------------------------------

CASE_D = FiscalCase(
    "D",
    "Empresa de servicios: retenciones y banco",
    "Ejemplo D de la guía de auditoría fiscal",
    {
        "declarado": "3200.00",
        "pagado": "3200.00",
        "pendiente": "0.00",
        "pendiente_con_un_pago": "1200.00",
    },
)
CASE_D_PAYMENTS: tuple[tuple[str, date, Decimal], ...] = (
    ("TRF-0001", date(YEAR + 1, 1, 15), D("2000.00")),
    ("TRF-0002", date(YEAR + 1, 1, 30), D("1200.00")),
)


# Retenciones practicadas en el segundo trimestre: 3.200,00 en total. El asiento de 200,00 es el que, si
# la declaración presentada solo recoge 3.000,00, deja una diferencia con pista.
CASE_D_WITHHOLDINGS: tuple[tuple[str, date, Decimal], ...] = (
    ("NOM/0401", date(YEAR, 4, 30), D("1800.00")),
    ("NOM/0501", date(YEAR, 5, 31), D("900.00")),
    ("PRO/0601", date(YEAR, 6, 15), D("300.00")),
    ("PRO/0602", date(YEAR, 6, 28), D("200.00")),
)
BOX_WITHHOLDINGS = "RET-TOT"
ACCOUNT_WITHHOLDINGS = "4751"


def load_case_d_ledger(engine: Engine, tenant: str) -> FiscalCase:
    """Asientos con el haber de la cuenta 4751 (Hacienda Pública, acreedora por retenciones)."""
    ensure_test_database(engine)
    insert(
        engine, "raw.account_account", tenant_id=tenant, odoo_id=475100, code="475100",
        name="Hacienda Pública, acreedora por retenciones practicadas",
        account_type="liability_current",
    )  # fmt: skip
    for index, (name, day, amount) in enumerate(CASE_D_WITHHOLDINGS, start=1):
        insert(
            engine, "raw.account_move_line", tenant_id=tenant, odoo_id=9000 + index,
            move_id=9000 + index, move_name=name, date=day, company_id=1, parent_state="posted",
            account_id=475100, journal_id=1, debit=D(0), credit=amount, balance=-amount,
        )  # fmt: skip
    return CASE_D


def declare_case_d(
    client: TestClient, headers: dict[str, str], amount: str = "3200.00", kind: str = "original"
) -> None:
    response = client.post(
        "/bi-plus/fiscal/declaraciones",
        headers=headers,
        json={
            "empresa": 1,
            "modelo": "111",
            "ejercicio": YEAR,
            "periodo": "2T",
            "tipo": kind,
            "fecha_presentacion": f"{YEAR}-07-20" if kind == "original" else f"{YEAR}-08-20",
            "casillas": [{"casilla": BOX_WITHHOLDINGS, "importe": amount}],
        },
    )
    assert response.status_code == 200, response.text


def settle_debt(declared: Decimal, payments: list[Decimal]) -> dict[str, str]:
    """Saldo de una deuda: lo declarado menos lo pagado y acreditado. Un pago no acreditado no cuenta."""
    paid = sum(payments, D(0))
    return {
        "declarado": money(declared),
        "pagado": money(paid),
        "pendiente": money(declared - paid),
    }


def ledger_residual(engine: Engine, tenant: str, start: date, end: date) -> Decimal:
    """Cuota repercutida reconstruida del libro: suma de las cuentas 477 de las facturas publicadas."""
    with engine.connect() as conn:
        value = conn.execute(
            text(
                "SELECT COALESCE(-sum(l.balance), 0) FROM raw.account_move_line l "
                "JOIN raw.account_move m ON m.tenant_id = l.tenant_id AND m.odoo_id = l.move_id "
                "WHERE l.tenant_id = :t AND l.parent_state = 'posted' AND m.state = 'posted' "
                "AND m.move_type = 'out_invoice' AND l.account_id = 477000 "
                "AND m.date BETWEEN :a AND :b"
            ),
            {"t": tenant, "a": start, "b": end},
        ).scalar_one()
    return Decimal(value)


def quarter(year: int, number: int) -> tuple[date, date]:
    start = date(year, 3 * number - 2, 1)
    end = date(year + (number == 4), 1 if number == 4 else 3 * number + 1, 1) - timedelta(days=1)
    return start, end


FACTORY: dict[str, Any] = {"A": CASE_A, "B": CASE_B, "D": CASE_D}
