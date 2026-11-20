"""Cifrado de las API keys de Odoo en reposo: AES-256-GCM."""

import base64
import binascii
import os

from cryptography.exceptions import InvalidTag
from cryptography.hazmat.primitives.ciphers.aead import AESGCM

from engine.config import get_settings

VERSION = b"\x01"
NONCE_BYTES = 12


class CryptoError(RuntimeError):
    """La clave de cifrado falta o no es válida, o el dato cifrado está alterado."""


def _key() -> bytes:
    raw = get_settings().credentials_encryption_key
    if raw is None:
        raise CryptoError("Falta la variable de entorno CREDENTIALS_ENCRYPTION_KEY.")
    try:
        key = base64.b64decode(raw.get_secret_value(), validate=True)
    except (binascii.Error, ValueError) as exc:
        raise CryptoError("CREDENTIALS_ENCRYPTION_KEY no es base64 válido.") from exc
    if len(key) != 32:
        raise CryptoError("CREDENTIALS_ENCRYPTION_KEY debe tener exactamente 32 bytes.")
    return key


def _aad(tenant_id: str) -> bytes:
    # Liga el cifrado al tenant: una clave copiada a la fila de otro tenant no se descifra.
    return f"odoo_api_key:{tenant_id}".encode()


def encrypt_api_key(plaintext: str, tenant_id: str) -> bytes:
    nonce = os.urandom(NONCE_BYTES)
    ciphertext = AESGCM(_key()).encrypt(nonce, plaintext.encode(), _aad(tenant_id))
    return VERSION + nonce + ciphertext


def decrypt_api_key(blob: bytes, tenant_id: str) -> str:
    if len(blob) < 1 + NONCE_BYTES + 16 or blob[:1] != VERSION:
        raise CryptoError("El dato cifrado tiene un formato desconocido.")
    nonce, ciphertext = blob[1 : 1 + NONCE_BYTES], blob[1 + NONCE_BYTES :]
    try:
        return AESGCM(_key()).decrypt(nonce, ciphertext, _aad(tenant_id)).decode()
    except InvalidTag as exc:
        raise CryptoError("No se pudo descifrar la API key guardada.") from exc
