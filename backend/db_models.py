"""
SQLAlchemy ORM models for persistent storage.
"""
import uuid
from datetime import datetime, timezone

from sqlalchemy import (
    Column,
    DateTime,
    Enum as SAEnum,
    ForeignKey,
    Integer,
    String,
    Text,
    Uuid,
)
from sqlalchemy.orm import relationship

from database import Base


# ---------------------------------------------------------------------------
# Enums
# ---------------------------------------------------------------------------

import enum


class SubscriptionTier(str, enum.Enum):
    FREE = "free"
    PRO = "pro"
    PREMIUM = "premium"


class SessionStatus(str, enum.Enum):
    ACTIVE = "active"
    COMPLETED = "completed"
    ABANDONED = "abandoned"


class MessageRole(str, enum.Enum):
    USER = "user"
    ASSISTANT = "assistant"


# ---------------------------------------------------------------------------
# Models
# ---------------------------------------------------------------------------

def _utcnow():
    return datetime.now(timezone.utc)


class User(Base):
    __tablename__ = "users"

    id = Column(Uuid(as_uuid=True), primary_key=True, default=uuid.uuid4)
    email = Column(String(320), unique=True, nullable=False, index=True)
    password_hash = Column(String(255), nullable=False)
    name = Column(String(255), nullable=True)
    avatar_url = Column(Text, nullable=True)
    gemini_api_key_encrypted = Column(Text, nullable=True)  # Fernet-encrypted user API key
    default_target_role = Column(String(255), nullable=True)
    default_resume_filename = Column(String(255), nullable=True)
    default_resume_mime_type = Column(String(100), nullable=True)
    default_resume_data_base64 = Column(Text, nullable=True)
    subscription_tier = Column(
        SAEnum(SubscriptionTier, name="subscription_tier", create_constraint=True),
        default=SubscriptionTier.FREE,
        nullable=False,
    )
    created_at = Column(DateTime(timezone=True), default=_utcnow, nullable=False)
    updated_at = Column(DateTime(timezone=True), default=_utcnow, onupdate=_utcnow, nullable=False)

    # Relationships
    sessions = relationship("InterviewSessionRecord", back_populates="user", lazy="selectin", cascade="all, delete-orphan")
    code_submissions = relationship("CodeSubmission", back_populates="user", lazy="selectin", cascade="all, delete-orphan")

    def __repr__(self):
        return f"<User {self.email}>"


class InterviewSessionRecord(Base):
    """Persistent record of an interview session (distinct from the in-memory Gemini session)."""
    __tablename__ = "interview_sessions"

    id = Column(Uuid(as_uuid=True), primary_key=True, default=uuid.uuid4)
    user_id = Column(Uuid(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    session_key = Column(String(64), unique=True, nullable=False, index=True)  # maps to gemini session_id
    interview_type = Column(String(20), nullable=False)  # coding | resume | hr
    problem_title = Column(String(500), nullable=True)
    problem_difficulty = Column(String(20), nullable=True)
    problem_description = Column(Text, nullable=True)
    language = Column(String(30), nullable=True)
    duration_minutes = Column(Integer, nullable=False, default=10)
    num_questions = Column(Integer, nullable=True)  # Number of interview questions
    mood = Column(String(30), nullable=True)
    target_role = Column(String(255), nullable=True)
    difficulty_level = Column(String(20), nullable=True)
    resume_filename = Column(String(255), nullable=True)
    status = Column(
        SAEnum(SessionStatus, name="session_status", create_constraint=True),
        default=SessionStatus.ACTIVE,
        nullable=False,
    )
    summary_text = Column(Text, nullable=True)
    overall_score = Column(Integer, nullable=True)
    hire_signal = Column(String(30), nullable=True)
    scorecard_json = Column(Text, nullable=True)
    problem_tags_json = Column(Text, nullable=True)
    final_code = Column(Text, nullable=True)
    started_at = Column(DateTime(timezone=True), default=_utcnow, nullable=False)
    ended_at = Column(DateTime(timezone=True), nullable=True)

    # Relationships
    user = relationship("User", back_populates="sessions")
    messages = relationship("InterviewMessage", back_populates="session", lazy="selectin", order_by="InterviewMessage.created_at", cascade="all, delete-orphan")
    code_submissions = relationship("CodeSubmission", back_populates="session", lazy="selectin", order_by="CodeSubmission.created_at", cascade="all, delete-orphan")

    def __repr__(self):
        return f"<InterviewSession {self.session_key} ({self.interview_type})>"


class InterviewMessage(Base):
    __tablename__ = "interview_messages"

    id = Column(Uuid(as_uuid=True), primary_key=True, default=uuid.uuid4)
    session_id = Column(Uuid(as_uuid=True), ForeignKey("interview_sessions.id", ondelete="CASCADE"), nullable=False, index=True)
    role = Column(
        SAEnum(MessageRole, name="message_role", create_constraint=True),
        nullable=False,
    )
    content = Column(Text, nullable=False)
    code_snapshot = Column(Text, nullable=True)
    created_at = Column(DateTime(timezone=True), default=_utcnow, nullable=False)

    # Relationships
    session = relationship("InterviewSessionRecord", back_populates="messages")

    def __repr__(self):
        return f"<InterviewMessage {self.role} @ {self.created_at}>"


class CodeSubmission(Base):
    __tablename__ = "code_submissions"

    id = Column(Uuid(as_uuid=True), primary_key=True, default=uuid.uuid4)
    session_id = Column(Uuid(as_uuid=True), ForeignKey("interview_sessions.id", ondelete="CASCADE"), nullable=True, index=True)
    user_id = Column(Uuid(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    language = Column(String(30), nullable=True)
    source_code = Column(Text, nullable=False)
    result_status = Column(String(50), nullable=True)  # e.g. "Accepted", "Wrong Answer", "Runtime Error"
    stdout = Column(Text, nullable=True)
    stderr = Column(Text, nullable=True)
    created_at = Column(DateTime(timezone=True), default=_utcnow, nullable=False)

    # Relationships
    session = relationship("InterviewSessionRecord", back_populates="code_submissions")
    user = relationship("User", back_populates="code_submissions")

    def __repr__(self):
        return f"<CodeSubmission {self.language} ({self.result_status})>"
