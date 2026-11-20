"""Autenticación de las llamadas de la interfaz al motor."""

import hmac
from typing import Annotated

from fastapi import Header, HTTPException, status

from engine.config import get_settings


def require_engine_secret(
    x_engine_secret: Annotated[str | None, Header()] = None,
) -> None:
    """Exige la cabecera X-Engine-Secret. Sin secreto configurado, el motor no atiende."""
    expected = get_settings().engine_shared_secret
    if expected is None:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="El motor no tiene configurado ENGINE_SHARED_SECRET.",
        )
    provided = x_engine_secret or ""
    if not hmac.compare_digest(provided.encode(), expected.get_secret_value().encode()):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Cabecera X-Engine-Secret ausente o incorrecta.",
        )
