"""
Encryption utilities for storing user-provided API keys securely.

Uses Fernet symmetric encryption (AES-128-CBC + HMAC-SHA256).
The encryption key is read from the ENCRYPTION_KEY environment variable.
"""
import base64
import logging

from config import ENCRYPTION_KEY

logger = logging.getLogger(__name__)

_fernet = None


def _get_fernet():
    """Lazy-init the Fernet instance."""
    global _fernet
    if _fernet is not None:
        return _fernet

    if not ENCRYPTION_KEY:
        logger.warning(
            "ENCRYPTION_KEY is not set. User API keys will be stored "
            "base64-encoded (NOT encrypted). Set ENCRYPTION_KEY in .env for production."
        )
        return None

    try:
        from cryptography.fernet import Fernet
        _fernet = Fernet(ENCRYPTION_KEY.encode())
        return _fernet
    except Exception as exc:
        logger.error("Failed to initialize Fernet encryption: %s", exc)
        return None


def encrypt_api_key(plaintext: str) -> str:
    """Encrypt an API key for storage. Returns a base64-encoded ciphertext string."""
    if not plaintext:
        return ""

    fernet = _get_fernet()
    if fernet is None:
        # Development fallback: base64-encode only (NOT secure for production)
        return "b64:" + base64.b64encode(plaintext.encode()).decode()

    encrypted = fernet.encrypt(plaintext.encode())
    return "fernet:" + encrypted.decode()


def decrypt_api_key(ciphertext: str) -> str:
    """Decrypt a stored API key. Returns the plaintext string."""
    if not ciphertext:
        return ""

    if ciphertext.startswith("fernet:"):
        fernet = _get_fernet()
        if fernet is None:
            raise ValueError(
                "Cannot decrypt API key: ENCRYPTION_KEY is not configured."
            )
        return fernet.decrypt(ciphertext[7:].encode()).decode()

    if ciphertext.startswith("b64:"):
        return base64.b64decode(ciphertext[4:]).decode()

    # Legacy or unknown format
    return ciphertext
