"""
Async SQLAlchemy engine and session factory (SQLite by default, PostgreSQL supported via DATABASE_URL).
"""
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine
from sqlalchemy.orm import DeclarativeBase

from config import DATABASE_URL

_engine_kwargs = {"echo": False}
if DATABASE_URL.startswith("sqlite"):
    _engine_kwargs["connect_args"] = {"check_same_thread": False}
else:
    _engine_kwargs["pool_pre_ping"] = True

engine = create_async_engine(DATABASE_URL, **_engine_kwargs)

async_session_factory = async_sessionmaker(
    engine,
    class_=AsyncSession,
    expire_on_commit=False,
)


class Base(DeclarativeBase):
    """Declarative base for all ORM models."""
    pass


async def get_db():
    """FastAPI dependency that yields an async DB session."""
    async with async_session_factory() as session:
        try:
            yield session
            await session.commit()
        except Exception:
            await session.rollback()
            raise


async def init_db():
    """Create all tables (development convenience — prefer Alembic in production)."""
    async with engine.begin() as conn:
        from db_models import User, InterviewSessionRecord, InterviewMessage, CodeSubmission  # noqa: F401
        await conn.run_sync(Base.metadata.create_all)

        # Lightweight column migration for existing SQLite databases
        if DATABASE_URL.startswith("sqlite"):
            migrations = {
                "users": [
                    ("default_target_role", "VARCHAR(255)"),
                    ("default_resume_filename", "VARCHAR(255)"),
                    ("default_resume_mime_type", "VARCHAR(100)"),
                    ("default_resume_data_base64", "TEXT"),
                ],
                "interview_sessions": [
                    ("overall_score", "INTEGER"),
                    ("hire_signal", "VARCHAR(30)"),
                    ("scorecard_json", "TEXT"),
                    ("problem_tags_json", "TEXT"),
                ],
            }
            for table_name, cols in migrations.items():
                res = await conn.execute(text(f"PRAGMA table_info({table_name})"))
                existing = {row[1] for row in res.fetchall()}
                for col_name, col_type in cols:
                    if col_name not in existing:
                        await conn.execute(
                            text(f"ALTER TABLE {table_name} ADD COLUMN {col_name} {col_type}")
                        )


async def close_db():
    """Dispose of the engine connection pool."""
    await engine.dispose()
