"""Contabilidad pequeña y conocida para probar la sincronización de principio a fin."""

from datetime import date
from typing import Any

EUR = [125, "EUR"]


def _stamp(n: int) -> str:
    """Fechas de modificación crecientes y distintas."""
    return f"2026-03-{1 + n // 3600:02d} {n % 3600 // 60 + 8:02d}:{n % 60:02d}:00"


def accounting_models() -> dict[str, list[dict[str, Any]]]:
    counter = iter(range(1, 10_000))

    def rec(**values: Any) -> dict[str, Any]:
        stamp = _stamp(next(counter))
        return {"create_date": stamp, "write_date": stamp, **values}

    companies = [
        rec(id=1, name="Empresa Demo", currency_id=EUR, fiscalyear_last_month="12"),
        rec(id=2, name="Filial Lisboa", currency_id=EUR, fiscalyear_last_month="12"),
    ]
    partners = [
        rec(
            id=10,
            name="Cliente Uno",
            vat="ESA00000001",
            customer_rank=3,
            supplier_rank=0,
            is_company=True,
            active=True,
            country_id=[68, "España"],
            city="Vigo",
        ),
        rec(id=11, name="Cliente Archivado", customer_rank=1, supplier_rank=0, active=False),
        rec(id=12, name="Proveedor Uno", customer_rank=0, supplier_rank=2, active=True),
    ]
    accounts = [
        rec(
            id=430, code="430000", name="Clientes", account_type="asset_receivable", reconcile=True
        ),
        rec(id=700, code="700000", name="Ventas", account_type="income"),
        rec(id=572, code="572000", name="Bancos", account_type="asset_cash"),
        rec(id=477, code="477000", name="IVA repercutido", account_type="liability_current"),
    ]
    journals = [
        rec(id=1, name="Ventas", code="VEN", type="sale", company_id=[1, "Empresa Demo"]),
        rec(id=2, name="Banco", code="BNK", type="bank", company_id=[1, "Empresa Demo"]),
        rec(id=3, name="Ventas Lisboa", code="VLI", type="sale", company_id=[2, "Filial Lisboa"]),
    ]

    moves: list[dict[str, Any]] = []
    lines: list[dict[str, Any]] = []

    def invoice(move_id: int, company: int, date: str, base: str, state: str = "posted") -> None:
        tax = f"{float(base) * 0.21:.2f}"
        total = f"{float(base) + float(tax):.2f}"
        company_ref = [company, companies[company - 1]["name"]]
        journal = [1, "Ventas"] if company == 1 else [3, "Ventas Lisboa"]
        moves.append(
            rec(
                id=move_id,
                name=f"FAC/{move_id:04d}",
                move_type="out_invoice",
                state=state,
                date=date,
                invoice_date=date,
                partner_id=[10, "Cliente Uno"],
                journal_id=journal,
                company_id=company_ref,
                currency_id=EUR,
                amount_untaxed=float(base),
                amount_tax=float(tax),
                amount_total=float(total),
                payment_state="not_paid",
            )
        )
        for offset, (account, debit, credit) in enumerate(
            [(430, total, "0"), (700, "0", base), (477, "0", tax)]
        ):
            lines.append(
                rec(
                    id=move_id * 10 + offset,
                    move_id=[move_id, f"FAC/{move_id:04d}"],
                    move_name=f"FAC/{move_id:04d}",
                    date=date,
                    parent_state=state,
                    account_id=[account, str(account)],
                    partner_id=[10, "Cliente Uno"],
                    journal_id=journal,
                    company_id=company_ref,
                    currency_id=EUR,
                    company_currency_id=EUR,
                    debit=float(debit),
                    credit=float(credit),
                    balance=float(debit) - float(credit),
                    amount_currency=float(debit) - float(credit),
                    name="Factura",
                    display_type="product" if account == 700 else "payment_term",
                    analytic_distribution={"7": 100.0} if account == 700 else False,
                    # La base lleva su impuesto y su casilla; la cuota, de qué impuesto sale.
                    tax_ids=[1] if account == 700 else [],
                    tax_tag_ids=[101] if account == 700 else ([102] if account == 477 else []),
                    tax_line_id=[1, "IVA 21% (Bienes)"] if account == 477 else False,
                    tax_base_amount=float(base) if account == 477 else 0.0,
                    # La factura 3 es la cuota del contrato S0001; las demás, venta puntual.
                    subscription_id=[1, "S0001"] if account == 700 and move_id == 3 else False,
                    sale_line_ids=[1] if account == 700 and move_id == 3 else [],
                )
            )

    invoice(1, 1, "2026-01-15", "100.10")
    invoice(2, 1, "2026-01-28", "0.20")
    invoice(3, 1, "2026-02-03", "2500.00")
    invoice(4, 2, "2026-02-10", "999.99")
    invoice(5, 1, "2026-03-01", "333.33")
    invoice(6, 1, "2026-03-05", "50.00", state="draft")
    # Una nota dentro de una factura: no es un apunte contable.
    lines.append(
        rec(
            id=59,
            move_id=[5, "FAC/0005"],
            move_name="FAC/0005",
            date="2026-03-01",
            parent_state="posted",
            account_id=False,
            company_id=[1, "Empresa Demo"],
            debit=0.0,
            credit=0.0,
            balance=0.0,
            name="Gracias por su compra",
            display_type="line_note",
        )
    )

    orders = [
        rec(
            id=1,
            name="S0001",
            state="sale",
            date_order="2026-01-10 09:30:00",
            partner_id=[10, "Cliente Uno"],
            user_id=[7, "Usuario BI"],
            company_id=[1, "Empresa Demo"],
            currency_id=EUR,
            currency_rate=1.0,
            amount_untaxed=100.1,
            amount_total=121.12,
            # El pedido es la venta del proyecto (sale_project).
            project_id=[1, "Proyecto A"],
            # Suscripción en curso (Odoo 19): el pedido es el contrato.
            is_subscription=True,
            subscription_state="3_progress",
            plan_id=[1, "Mensual"],
            recurring_monthly=100.1,
            next_invoice_date="2026-04-10",
            start_date="2026-01-10",
            # Sale de la oportunidad 1 (módulo sale_crm).
            opportunity_id=[1, "Proyecto ERP"],
        ),
    ]
    order_lines = [
        rec(
            id=1,
            order_id=[1, "S0001"],
            product_id=[5, "Tornillo"],
            name="Tornillo",
            product_uom_qty=10.0,
            price_unit=10.01,
            price_subtotal=100.1,
            price_total=121.12,
            company_id=[1, "Empresa Demo"],
            currency_id=EUR,
            display_type=False,
        ),
        rec(
            id=2,
            order_id=[1, "S0001"],
            name="Sección",
            display_type="line_section",
            company_id=[1, "Empresa Demo"],
        ),
    ]
    leads = [
        rec(
            id=1,
            name="Proyecto ERP",
            type="opportunity",
            stage_id=[2, "Propuesta"],
            probability=40.0,
            expected_revenue=12000.0,
            prorated_revenue=4800.0,
            partner_id=[10, "Cliente Uno"],
            company_id=[1, "Empresa Demo"],
            active=True,
            user_id=[7, "Usuario BI"],
            won_status="pending",
            date_deadline="2026-06-30",
            source_id=[3, "Feria del sector"],
            email_from="compras@cliente-uno.example",
            phone=False,
            date_last_stage_update="2026-03-01 10:00:00",
        ),
        rec(id=2, name="Contacto web", type="lead", active=True, company_id=[1, "Empresa Demo"]),
    ]
    stages = [
        rec(id=1, name="Nuevo", sequence=1, is_won=False, fold=False),
        rec(id=2, name="Propuesta", sequence=3, is_won=False, fold=False),
        rec(id=4, name="Ganado", sequence=70, is_won=True, fold=False),
    ]
    activities = [
        # Pendiente y vencida.
        rec(
            id=1,
            res_model="crm.lead",
            res_id=1,
            activity_type_id=[2, "Llamada"],
            summary="Solicitar planos al cliente",
            date_deadline="2026-03-08",
            user_id=[7, "Usuario BI"],
            active=True,
        ),
        # Realizada: Odoo 19 y 20 la archivan con su fecha.
        rec(
            id=2,
            res_model="crm.lead",
            res_id=1,
            activity_type_id=[1, "Correo"],
            summary="Enviar presentación",
            date_deadline="2026-02-20",
            date_done="2026-02-19",
            user_id=[7, "Usuario BI"],
            active=False,
        ),
    ]

    # Mensajes de la oportunidad 1: solo metadatos (Odoo tiene también asunto y cuerpo, que la
    # app nunca pide). Un correo del cliente y dos seguimientos del comercial.
    messages = [
        rec(id=801, model="crm.lead", res_id=1, date="2026-02-10 09:00:00", message_type="email",
            author_id=[1, "Cliente Uno"], subtype_id=[1, "Discussions"], is_internal=False),
        rec(id=802, model="crm.lead", res_id=1, date="2026-02-12 09:00:00",
            message_type="email_outgoing", author_id=[70, "Usuario BI"],
            subtype_id=[1, "Discussions"], is_internal=False),
        rec(id=803, model="crm.lead", res_id=1, date="2026-02-15 09:00:00", message_type="comment",
            author_id=[70, "Usuario BI"], subtype_id=[2, "Note"], is_internal=True),
    ]  # fmt: skip

    return {
        "res.users": [
            {
                "id": 7,
                "name": "Usuario BI",
                "login": "bi@example.com",
                "company_id": [1, "Empresa Demo"],
                "company_ids": [1, 2],
                "partner_id": [70, "Usuario BI"],
                "share": False,
                "active": True,
            }
        ],
        "mail.message": messages,
        "res.company": companies,
        "res.currency": [rec(id=125, name="EUR", symbol="€", decimal_places=2, active=True)],
        "res.currency.rate": [],
        "res.partner": partners,
        "product.category": [rec(id=1, name="Tornillería", complete_name="Todos / Tornillería")],
        "product.product": [
            rec(
                id=5,
                name="Tornillo",
                default_code="T-01",
                categ_id=[1, "Tornillería"],
                list_price=10.01,
                standard_price=4.5,
                active=True,
            )
        ],
        "account.account": accounts,
        "account.tax.group": [rec(id=1, name="IVA 21%", sequence=10)],
        "account.tax": [
            rec(
                id=1,
                name="IVA 21% (Bienes)",
                type_tax_use="sale",
                amount_type="percent",
                amount=21.0,
                price_include=False,
                tax_group_id=[1, "IVA 21%"],
                company_id=[1, "Empresa Demo"],
                active=True,
            ),
            rec(id=2, name="IVA 21% soportado", type_tax_use="purchase", amount=21.0, active=False),
        ],
        "account.account.tag": [
            rec(id=101, name="+mod303[07]", applicability="taxes", tax_negate=False, active=True),
            rec(id=102, name="+mod303[09]", applicability="taxes", tax_negate=False, active=True),
        ],
        "account.tax.repartition.line": [
            rec(
                id=11,
                tax_id=[1, "IVA 21% (Bienes)"],
                document_type="invoice",
                repartition_type="base",
                factor_percent=100.0,
                tag_ids=[101],
            ),
            rec(
                id=12,
                tax_id=[1, "IVA 21% (Bienes)"],
                document_type="invoice",
                repartition_type="tax",
                factor_percent=100.0,
                account_id=[477, "477"],
                tag_ids=[102],
                use_in_tax_closing=True,
            ),
        ],
        "account.journal": journals,
        "account.analytic.account": [rec(id=7, name="Proyecto A", plan_id=[1, "Proyectos"])],
        # Partes de horas del proyecto (hr_timesheet): coste ya valorado y con signo negativo.
        "account.analytic.line": [
            rec(
                id=n,
                name=f"Parte {n}",
                date=day,
                amount=-hours * 30.0,
                unit_amount=hours,
                account_id=[7, "Proyecto A"],
                project_id=[1, "Proyecto A"],
                task_id=[task, f"Tarea {task}"],
                employee_id=[3, "Empleada Uno"],
                category="other",
                company_id=[1, "Empresa Demo"],
            )
            for n, (day, hours, task) in enumerate(
                [("2026-01-20", 8.0, 1), ("2026-02-05", 12.0, 1), ("2026-02-18", 6.0, 2)], start=1
            )
        ],
        # Proyecto de Cliente Uno, con su cuenta analítica, tareas, hitos y una actualización.
        "project.project": [
            rec(
                id=1,
                name="Proyecto A",
                active=True,
                partner_id=[10, "Cliente Uno"],
                account_id=[7, "Proyecto A"],
                user_id=[7, "Usuario BI"],
                date_start="2026-01-10",
                date="2026-03-31",
                stage_id=[2, "En curso"],
                last_update_status="at_risk",
                last_update_id=[1, "Semana 6"],
                allocated_hours=40.0,
                is_template=False,
                allow_timesheets=True,
                company_id=[1, "Empresa Demo"],
            )
        ],
        "project.milestone": [
            rec(
                id=1,
                name="Diseño",
                project_id=[1, "Proyecto A"],
                deadline="2026-01-31",
                is_reached=True,
                reached_date="2026-01-29",
            ),
            rec(
                id=2,
                name="Entrega",
                project_id=[1, "Proyecto A"],
                deadline="2026-03-15",
                is_reached=False,
            ),
        ],
        "project.task": [
            rec(
                id=1,
                name="Análisis",
                active=True,
                project_id=[1, "Proyecto A"],
                stage_id=[3, "Hecho"],
                state="1_done",
                allocated_hours=16.0,
                effective_hours=20.0,
                remaining_hours=-4.0,
                progress=125.0,
                overtime=4.0,
                date_deadline="2026-02-10 17:00:00",
                milestone_id=[1, "Diseño"],
                user_ids=[7],
            ),
            rec(
                id=2,
                name="Desarrollo",
                active=True,
                project_id=[1, "Proyecto A"],
                stage_id=[2, "En curso"],
                state="01_in_progress",
                allocated_hours=20.0,
                effective_hours=6.0,
                remaining_hours=14.0,
                progress=30.0,
                overtime=0.0,
                date_deadline="2026-03-10 17:00:00",
                milestone_id=[2, "Entrega"],
                user_ids=[7],
            ),
            rec(
                id=3,
                name="Pruebas",
                active=True,
                project_id=[1, "Proyecto A"],
                stage_id=[1, "Por hacer"],
                state="01_in_progress",
                allocated_hours=4.0,
                effective_hours=0.0,
                remaining_hours=4.0,
                progress=0.0,
                overtime=0.0,
                date_deadline="2026-03-14 17:00:00",
                milestone_id=[2, "Entrega"],
                user_ids=[],
            ),
        ],
        "project.update": [
            rec(
                id=1,
                name="Semana 6",
                project_id=[1, "Proyecto A"],
                status="at_risk",
                progress=45,
                date="2026-02-20",
                user_id=[7, "Usuario BI"],
            ),
        ],
        "account.bank.statement.line": [
            rec(
                id=900,
                date=date(2026, 1, 15).isoformat(),
                amount=125.5,
                payment_ref="Cobro cliente",
                journal_id=[1, "Banco"],
                unique_import_id="BNK-900",
                is_reconciled=False,
            ),
            rec(id=901, date=date(2026, 1, 16).isoformat(), amount=-40, journal_id=[1, "Banco"]),
        ],
        "account.move": moves,
        "account.move.line": lines,
        "sale.order": orders,
        "sale.order.line": order_lines,
        "crm.lead": leads,
        "crm.stage": stages,
        "mail.activity": activities,
        # Compras e inventario no están instalados: sus modelos no existen.
    }
