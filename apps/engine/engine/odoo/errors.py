"""Errores del conector, con un mensaje en español que dice qué hacer."""

from dataclasses import dataclass


@dataclass
class OdooError(Exception):
    """Error de conexión o de llamada a Odoo.

    `message` y `hint` se muestran al usuario; nunca contienen la API key ni trazas del servidor.
    """

    code: str
    message: str
    hint: str = ""
    retryable: bool = False

    def __str__(self) -> str:
        return self.message

    def to_dict(self) -> dict[str, str]:
        return {"code": self.code, "message": self.message, "hint": self.hint}


def invalid_url(detail: str) -> OdooError:
    return OdooError(
        "url_invalida",
        f"La URL de Odoo no es válida: {detail}",
        "Escribe la dirección completa, por ejemplo https://miempresa.odoo.com.",
    )


def forbidden_url() -> OdooError:
    return OdooError(
        "url_no_permitida",
        "Esa dirección no está permitida.",
        "La URL debe ser https y apuntar a un servidor público, no a una red interna.",
    )


def unreachable() -> OdooError:
    return OdooError(
        "no_responde",
        "No se pudo contactar con el servidor de Odoo.",
        "Comprueba que la URL está bien escrita y que el servidor está encendido y es "
        "accesible desde internet.",
        retryable=True,
    )


def timeout() -> OdooError:
    return OdooError(
        "tiempo_agotado",
        "Odoo ha tardado demasiado en responder.",
        "Vuelve a intentarlo en unos minutos. Si se repite, el servidor puede estar saturado.",
        retryable=True,
    )


def not_odoo() -> OdooError:
    return OdooError(
        "no_es_odoo",
        "En esa dirección no responde un Odoo con la API externa.",
        "Revisa la URL: debe ser la dirección con la que entras a Odoo, sin /web ni /odoo al "
        "final.",
    )


def bad_credentials() -> OdooError:
    return OdooError(
        "credenciales",
        "Odoo ha rechazado el usuario o la API key.",
        "La clave puede estar mal copiada, revocada o caducada (desde Odoo 19 duran tres meses "
        "como máximo). Genera una nueva en Odoo: Preferencias > Seguridad de la cuenta > Nueva "
        "clave API.",
    )


def user_mismatch(actual_login: str) -> OdooError:
    return OdooError(
        "usuario_no_coincide",
        "La API key pertenece a otro usuario de Odoo.",
        f"La clave es del usuario «{actual_login}». Escribe ese usuario o genera la clave con el "
        "usuario correcto.",
    )


def database_not_found(database: str) -> OdooError:
    return OdooError(
        "base_de_datos",
        f"La base de datos «{database}» no existe en ese servidor.",
        "En Odoo Online suele coincidir con el nombre de la dirección (miempresa en "
        "miempresa.odoo.com). En otros casos aparece en Ajustes > Activar modo desarrollador.",
    )


def database_required() -> OdooError:
    return OdooError(
        "falta_base_de_datos",
        "Ese servidor tiene varias bases de datos y no se ha indicado cuál usar.",
        "Escribe el nombre de la base de datos de Odoo.",
    )


def api_not_available() -> OdooError:
    return OdooError(
        "api_no_disponible",
        "Este Odoo no permite el acceso por API externa.",
        "En Odoo Online la API solo está incluida en el plan Custom; los planes One App Free y "
        "Standard no la tienen. Consulta tu plan con Odoo.",
    )


def access_denied(model: str) -> OdooError:
    return OdooError(
        "permisos",
        f"El usuario no tiene permiso de lectura sobre «{model}».",
        "Pide al administrador de Odoo que dé acceso de lectura a ese usuario.",
    )


def model_not_found(model: str) -> OdooError:
    return OdooError(
        "modelo_no_existe",
        f"El modelo «{model}» no existe en este Odoo.",
        "El módulo correspondiente no está instalado.",
    )


def rate_limited() -> OdooError:
    return OdooError(
        "limite_peticiones",
        "Odoo está limitando las peticiones.",
        "Espera unos minutos y vuelve a intentarlo.",
        retryable=True,
    )


def server_error(status: int | None, detail: str = "") -> OdooError:
    suffix = f" ({status})" if status else ""
    return OdooError(
        "error_odoo",
        f"Odoo ha devuelto un error{suffix}." + (f" {detail}" if detail else ""),
        "Si se repite, revisa el registro del servidor de Odoo.",
        retryable=status in (502, 503, 504),
    )
