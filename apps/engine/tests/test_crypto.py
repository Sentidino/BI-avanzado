import base64
import os

import pytest
from pydantic import SecretStr

from engine.config import get_settings
from engine.crypto import CryptoError, decrypt_api_key, encrypt_api_key

TENANT = "11111111-1111-1111-1111-111111111111"
OTHER = "22222222-2222-2222-2222-222222222222"
SECRET = "clave-secreta-de-odoo-0123456789abcd"


def test_cifra_y_descifra() -> None:
    blob = encrypt_api_key(SECRET, TENANT)
    assert SECRET.encode() not in blob
    assert decrypt_api_key(blob, TENANT) == SECRET


def test_cada_cifrado_es_distinto() -> None:
    assert encrypt_api_key(SECRET, TENANT) != encrypt_api_key(SECRET, TENANT)


def test_no_se_descifra_con_otro_tenant() -> None:
    with pytest.raises(CryptoError):
        decrypt_api_key(encrypt_api_key(SECRET, TENANT), OTHER)


def test_detecta_un_dato_alterado() -> None:
    blob = bytearray(encrypt_api_key(SECRET, TENANT))
    blob[-1] ^= 0x01
    with pytest.raises(CryptoError):
        decrypt_api_key(bytes(blob), TENANT)


def test_no_se_descifra_con_otra_clave(monkeypatch: pytest.MonkeyPatch) -> None:
    blob = encrypt_api_key(SECRET, TENANT)
    other_key = base64.b64encode(os.urandom(32)).decode()
    monkeypatch.setattr(get_settings(), "credentials_encryption_key", SecretStr(other_key))
    with pytest.raises(CryptoError):
        decrypt_api_key(blob, TENANT)


@pytest.mark.parametrize("value", [None, "no-es-base64!!", base64.b64encode(b"corta").decode()])
def test_exige_una_clave_de_32_bytes(monkeypatch: pytest.MonkeyPatch, value: str | None) -> None:
    monkeypatch.setattr(
        get_settings(), "credentials_encryption_key", SecretStr(value) if value else None
    )
    with pytest.raises(CryptoError):
        encrypt_api_key(SECRET, TENANT)


def test_rechaza_formatos_desconocidos() -> None:
    with pytest.raises(CryptoError):
        decrypt_api_key(b"\x02" + b"0" * 40, TENANT)
    with pytest.raises(CryptoError):
        decrypt_api_key(b"", TENANT)
