"""
Authentication endpoints: register, login, and current user session check.
"""
from fastapi import APIRouter, Depends, HTTPException, Request, status
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from auth import create_access_token, get_current_user, hash_password, verify_password
from database import get_db
from db_models import User
from rate_limit import RATE_LIMIT_GENERAL, limiter

router = APIRouter(prefix="/api/auth", tags=["auth"])


class RegisterRequest(BaseModel):
    email: str = Field(..., min_length=3, max_length=320)
    password: str = Field(..., min_length=6, max_length=128)
    name: str | None = Field(default=None, max_length=255)


class LoginRequest(BaseModel):
    email: str = Field(..., min_length=3, max_length=320)
    password: str = Field(..., min_length=1, max_length=128)


class AuthUserResponse(BaseModel):
    id: str
    email: str
    name: str | None
    subscription_tier: str
    created_at: str


class AuthResponse(BaseModel):
    access_token: str
    token_type: str = "bearer"
    user: AuthUserResponse


def _serialize_user(user: User) -> AuthUserResponse:
    return AuthUserResponse(
        id=str(user.id),
        email=user.email,
        name=user.name,
        subscription_tier=user.subscription_tier.value if user.subscription_tier else "free",
        created_at=user.created_at.isoformat() if user.created_at else "",
    )


@router.post("/register", response_model=AuthResponse, status_code=status.HTTP_201_CREATED)
@limiter.limit(RATE_LIMIT_GENERAL)
async def register(
    body: RegisterRequest,
    request: Request,
    db: AsyncSession = Depends(get_db),
):
    """Create a new user account and return an access token."""
    normalized_email = body.email.strip().lower()
    if "@" not in normalized_email or "." not in normalized_email.split("@")[-1]:
        raise HTTPException(status_code=400, detail="Please enter a valid email address.")

    existing = await db.execute(select(User).where(User.email == normalized_email))
    if existing.scalar_one_or_none() is not None:
        raise HTTPException(status_code=409, detail="An account with this email already exists.")

    display_name = (body.name or "").strip() or normalized_email.split("@")[0]

    user = User(
        email=normalized_email,
        password_hash=hash_password(body.password),
        name=display_name,
    )
    db.add(user)
    await db.flush()

    token = create_access_token(user.id, user.email)
    return AuthResponse(access_token=token, user=_serialize_user(user))


@router.post("/login", response_model=AuthResponse)
@limiter.limit(RATE_LIMIT_GENERAL)
async def login(
    body: LoginRequest,
    request: Request,
    db: AsyncSession = Depends(get_db),
):
    """Authenticate an existing user with email and password."""
    normalized_email = body.email.strip().lower()
    result = await db.execute(select(User).where(User.email == normalized_email))
    user = result.scalar_one_or_none()

    if user is None or not verify_password(body.password, user.password_hash):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid email or password.",
        )

    token = create_access_token(user.id, user.email)
    return AuthResponse(access_token=token, user=_serialize_user(user))


@router.get("/me", response_model=AuthUserResponse)
@limiter.limit(RATE_LIMIT_GENERAL)
async def get_me(
    request: Request,
    user: User = Depends(get_current_user),
):
    """Return the currently authenticated user's basic profile."""
    return _serialize_user(user)
