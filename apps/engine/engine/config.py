"""Configuración del motor, leída de variables de entorno."""

from functools import lru_cache

from pydantic import Field, SecretStr
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    database_url: SecretStr | None = Field(default=None, alias="DATABASE_URL")
    engine_shared_secret: SecretStr | None = Field(default=None, alias="ENGINE_SHARED_SECRET")
    # Clave AES-256 (32 bytes en base64) con la que se cifran las API keys de Odoo.
    credentials_encryption_key: SecretStr | None = Field(
        default=None, alias="CREDENTIALS_ENCRYPTION_KEY"
    )
    # Ajustes opcionales del conector de Odoo.
    odoo_requests_per_second: float = Field(default=5.0, gt=0, alias="ODOO_REQUESTS_PER_SECOND")
    odoo_timeout_seconds: float = Field(default=30.0, gt=0, alias="ODOO_TIMEOUT_SECONDS")
    odoo_max_retries: int = Field(default=3, ge=0, alias="ODOO_MAX_RETRIES")


@lru_cache
def get_settings() -> Settings:
    return Settings()


def sqlalchemy_url(raw: str) -> str:
    """Adapta la URL de PostgreSQL (formato Neon/Vercel) al driver psycopg 3."""
    for prefix in ("postgresql+psycopg://", "postgresql://", "postgres://"):
        if raw.startswith(prefix):
            return "postgresql+psycopg://" + raw[len(prefix) :]
    raise ValueError("DATABASE_URL debe ser una URL de PostgreSQL")
