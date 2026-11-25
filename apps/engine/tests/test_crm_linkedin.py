"""Generador de LinkedIn: los nombres del CRM no salen hacia Claude."""

import uuid

from sqlalchemy import Engine, text
from sqlalchemy.orm import Session

from engine.crm.linkedin import normalize, screen
from tests.support.crm import opportunity


def test_normaliza_tildes_y_signos() -> None:
    assert normalize("  Galerías  Monteverde, S.L. ") == "galerias monteverde s l"


def test_encuentra_empresas_y_contactos_del_crm(db: tuple[Engine, str]) -> None:
    engine, tenant = db
    opportunity(engine, tenant, 1, partner_name="Galerías Monteverde, S.L.",
                contact_name="Ana Ruiz")  # fmt: skip
    opportunity(engine, tenant, 2, partner_name="Bar")  # demasiado corto para buscarlo
    with Session(engine) as session:
        session.execute(text("REFRESH MATERIALIZED VIEW mart.dim_cliente"))
        hits = screen(
            session,
            uuid.UUID(tenant),
            {
                "tema": "Lo que aprendimos con galerias monteverde al revisar planos",
                "pregunta": "Ana Ruiz preguntó por los plazos",
                "hechos": "Un bar de barrio y una montaña de papeles",
            },
        )
    assert {(h["campo"], h["termino"]) for h in hits} == {
        ("tema", "Galerías Monteverde, S.L."),
        ("pregunta", "Ana Ruiz"),
    }
