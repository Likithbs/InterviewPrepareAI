"""
Rate limiting configuration using slowapi.

Limits are keyed by the authenticated Clerk user ID when available,
falling back to the client IP address for unauthenticated endpoints.

Tier-based limits:
  - AI endpoints (Gemini):  10 req/min per user (expensive, metered API)
  - Code execution (Judge0): 15 req/min per user (metered API)
  - General API:             60 req/min per user (cheap reads)
  - Public endpoints:        30 req/min per IP  (unauthenticated)
"""
from slowapi import Limiter
from slowapi.errors import RateLimitExceeded
from slowapi.util import get_remote_address
from fastapi import Request
from fastapi.responses import JSONResponse


def _get_rate_limit_key(request: Request) -> str:
    """
    Extract a rate-limit key from the request.
    Prefers the authenticated user ID (set by auth dependency),
    falls back to the client IP.
    """
    user_id = getattr(request.state, "user_id", None)
    if user_id:
        return f"user:{user_id}"
    return get_remote_address(request)


# Global limiter instance — imported by routers and main.py
limiter = Limiter(key_func=_get_rate_limit_key)


# ---------------------------------------------------------------------------
# Rate limit tiers (strings usable as @limiter.limit() decorators)
# ---------------------------------------------------------------------------

# AI-powered endpoints: Gemini chat, start, end, TTS, code review
RATE_LIMIT_AI = "10/minute"

# Code execution: Judge0 submissions
RATE_LIMIT_CODE_EXEC = "15/minute"

# General authenticated reads: profile, history
RATE_LIMIT_GENERAL = "60/minute"

# Public / unauthenticated endpoints: LeetCode fetch, problems list
RATE_LIMIT_PUBLIC = "30/minute"


# ---------------------------------------------------------------------------
# Custom 429 handler
# ---------------------------------------------------------------------------

async def rate_limit_exceeded_handler(request: Request, exc: RateLimitExceeded) -> JSONResponse:
    """Return a friendly JSON error when a rate limit is hit."""
    return JSONResponse(
        status_code=429,
        content={
            "success": False,
            "detail": f"Rate limit exceeded: {exc.detail}. Please slow down and try again shortly.",
            "retry_after": str(exc.detail),
        },
        headers={"Retry-After": str(exc.detail)},
    )
