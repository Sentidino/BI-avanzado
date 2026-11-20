"""Configuración del motor, leída de variables de entorno."""

from functools import lru_cache

from pydantic import Field, SecretStr
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    database_url: SecretStr | None = Field(default=None, alias="DATABASE_URL")
    engine_shared_secret: SecretStr | None = Field(default=None, alias="ENGINE_SHARED_SECRET")
    # Se usa a partir de la fase 2 para cifrar las claves de Odoo.
    credentials_encryption_key: SecretStr | None = Field(
        default=None, alias="CREDENTIALS_ENCRYPTION_KEY"
    )


@lru_cache
def get_settings() -> Settings:
    return Settings()


def sqlalchemy_url(raw: str) -> str:
    """Adapta la URL de PostgreSQL (formato Neon/Vercel) al driver psycopg 3."""
    for prefix in ("postgresql+psycopg://", "postgresql://", "postgres://"):
        if raw.startswith(prefix):
            return "postgresql+psycopg://" + raw[len(prefix) :]
    raise ValueError("DATABASE_URL debe ser una URL de PostgreSQL")
