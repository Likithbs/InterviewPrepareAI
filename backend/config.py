import os
from dotenv import load_dotenv

load_dotenv(os.path.join(os.path.dirname(__file__), '..', '.env'))

GEMINI_API_KEY = os.getenv("GEMINI_API_KEY", "")
JUDGE0_API_KEY = os.getenv("JUDGE0_API_KEY", "")
JUDGE0_API_URL = os.getenv("JUDGE0_API_URL", "https://judge0-ce.p.rapidapi.com")

# Encryption key for user-provided API keys (Fernet-compatible base64 key)
# Generate one with: python -c "from cryptography.fernet import Fernet; print(Fernet.generate_key().decode())"
ENCRYPTION_KEY = os.getenv("ENCRYPTION_KEY", "")

# Database (defaults to local SQLite file; override with DATABASE_URL for PostgreSQL)
_BASE_DIR = os.path.dirname(os.path.abspath(__file__))
_DEFAULT_SQLITE_PATH = os.path.join(_BASE_DIR, "interview_prep.db").replace("\\", "/")
DATABASE_URL = os.getenv("DATABASE_URL", f"sqlite+aiosqlite:///{_DEFAULT_SQLITE_PATH}")

# JWT Auth
JWT_SECRET_KEY = os.getenv("JWT_SECRET_KEY", "dev-secret-change-in-production-interview-prep-ai")
JWT_ALGORITHM = "HS256"
JWT_EXPIRE_HOURS = int(os.getenv("JWT_EXPIRE_HOURS", "168"))  # 7 days

# ---------------------------------------------------------------------------
# CORS — Allowed Origins
# ---------------------------------------------------------------------------
# In production, set ALLOWED_ORIGINS to your deployed frontend URL(s).
# Comma-separated list, e.g.: "https://interviewprepare.ai,https://www.interviewprepare.ai"
# In development, localhost origins are added automatically.

_raw_origins = os.getenv("ALLOWED_ORIGINS", "")
ALLOWED_ORIGINS: list[str] = [o.strip() for o in _raw_origins.split(",") if o.strip()]

# Always include localhost origins in development (when no production origins are set)
_DEV_ORIGINS = [
    "http://localhost:5173",
    "http://127.0.0.1:5173",
    "http://localhost:3000",
    "http://127.0.0.1:3000",
]

if not ALLOWED_ORIGINS:
    # No production origins configured — assume local development
    ALLOWED_ORIGINS = _DEV_ORIGINS
else:
    # Production mode — only add dev origins if explicitly enabled
    if os.getenv("ALLOW_DEV_ORIGINS", "").lower() in ("1", "true", "yes"):
        ALLOWED_ORIGINS.extend(_DEV_ORIGINS)

# ---------------------------------------------------------------------------
# Environment Mode
# ---------------------------------------------------------------------------
ENVIRONMENT = os.getenv("ENVIRONMENT", "development")  # "development" | "production"
