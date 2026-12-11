"""
User profile and interview history endpoints.
"""
import json
from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from pydantic import BaseModel
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from auth import get_current_user
from database import get_db
from db_models import CodeSubmission, InterviewMessage, InterviewSessionRecord, SessionStatus, User
from encryption import encrypt_api_key
from rate_limit import RATE_LIMIT_GENERAL, limiter

router = APIRouter(prefix="/api/users", tags=["users"])


# ---------------------------------------------------------------------------
# Pydantic schemas
# ---------------------------------------------------------------------------

class UserProfileResponse(BaseModel):
    id: str
    email: str
    name: str | None
    avatar_url: str | None
    subscription_tier: str
    total_interviews: int
    has_custom_api_key: bool
    default_target_role: str | None = None
    has_default_resume: bool = False
    default_resume_filename: str | None = None
    default_resume_mime_type: str | None = None
    created_at: str


class UserProfileUpdate(BaseModel):
    name: str | None = None
    target_role: str | None = None


class DefaultResumeRequest(BaseModel):
    name: str
    mime_type: str
    data_base64: str
    target_role: str | None = None


class ApiKeyRequest(BaseModel):
    gemini_api_key: str


class InterviewHistoryItem(BaseModel):
    id: str
    session_key: str
    interview_type: str
    problem_title: str | None
    problem_difficulty: str | None = None
    problem_description: str | None = None
    language: str | None
    duration_minutes: int
    num_questions: int | None = None
    mood: str | None
    target_role: str | None
    difficulty_level: str | None
    resume_filename: str | None = None
    status: str
    summary_text: str | None
    overall_score: int | None = None
    hire_signal: str | None = None
    scorecard: dict | None = None
    problem_tags: list[str] = []
    final_code: str | None = None
    started_at: str
    ended_at: str | None


class InterviewTranscriptMessage(BaseModel):
    role: str
    content: str
    code_snapshot: str | None
    created_at: str


class CodeSubmissionItem(BaseModel):
    id: str
    language: str | None
    source_code: str
    result_status: str | None
    stdout: str | None
    stderr: str | None
    created_at: str


class InterviewDetailResponse(BaseModel):
    session: InterviewHistoryItem
    messages: list[InterviewTranscriptMessage]
    code_submissions: list[CodeSubmissionItem] = []


def _safe_json_loads(raw: str | None, default=None):
    if not raw:
        return default
    try:
        return json.loads(raw)
    except Exception:
        return default


def _serialize_session(s: InterviewSessionRecord) -> InterviewHistoryItem:
    return InterviewHistoryItem(
        id=str(s.id),
        session_key=s.session_key,
        interview_type=s.interview_type,
        problem_title=s.problem_title,
        problem_difficulty=s.problem_difficulty,
        problem_description=s.problem_description,
        language=s.language,
        duration_minutes=s.duration_minutes,
        num_questions=s.num_questions,
        mood=s.mood,
        target_role=s.target_role,
        difficulty_level=s.difficulty_level,
        resume_filename=s.resume_filename,
        status=s.status.value if s.status else "active",
        summary_text=s.summary_text,
        overall_score=s.overall_score,
        hire_signal=s.hire_signal,
        scorecard=_safe_json_loads(s.scorecard_json),
        problem_tags=_safe_json_loads(s.problem_tags_json, []),
        final_code=s.final_code,
        started_at=s.started_at.isoformat() if s.started_at else "",
        ended_at=s.ended_at.isoformat() if s.ended_at else None,
    )


# ---------------------------------------------------------------------------
# Endpoints
# ---------------------------------------------------------------------------

@router.get("/me")
@limiter.limit(RATE_LIMIT_GENERAL)
async def get_profile(
    request: Request,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> UserProfileResponse:
    """Get the current user's profile."""
    count_result = await db.execute(
        select(func.count(InterviewSessionRecord.id))
        .where(InterviewSessionRecord.user_id == user.id)
    )
    total = count_result.scalar() or 0

    return UserProfileResponse(
        id=str(user.id),
        email=user.email,
        name=user.name,
        avatar_url=user.avatar_url,
        subscription_tier=user.subscription_tier.value if user.subscription_tier else "free",
        total_interviews=total,
        has_custom_api_key=bool(user.gemini_api_key_encrypted),
        default_target_role=user.default_target_role,
        has_default_resume=bool(user.default_resume_data_base64),
        default_resume_filename=user.default_resume_filename,
        default_resume_mime_type=user.default_resume_mime_type,
        created_at=user.created_at.isoformat() if user.created_at else "",
    )


@router.patch("/me")
@limiter.limit(RATE_LIMIT_GENERAL)
async def update_profile(
    body: UserProfileUpdate,
    request: Request,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """Update the current user's profile."""
    if body.name is not None:
        user.name = body.name.strip() or user.name
    if body.target_role is not None:
        user.default_target_role = body.target_role.strip() or None

    user.updated_at = datetime.now(timezone.utc)
    return {"success": True}


@router.get("/me/stats")
@limiter.limit(RATE_LIMIT_GENERAL)
async def get_user_stats(
    request: Request,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> dict:
    """Return structured scorecard trends, round averages, and weak areas for the dashboard."""
    res = await db.execute(
        select(InterviewSessionRecord)
        .where(InterviewSessionRecord.user_id == user.id)
        .order_by(InterviewSessionRecord.started_at.asc())
    )
    sessions = res.scalars().all()
    completed = [s for s in sessions if s.status == SessionStatus.COMPLETED]
    scored = [s for s in completed if s.overall_score is not None]

    avg_score = round(sum(s.overall_score for s in scored) / len(scored), 1) if scored else None
    latest_signal = next((s.hire_signal for s in reversed(completed) if s.hire_signal), None)

    hire_distribution = {"Hire": 0, "Lean Hire": 0, "No Hire": 0}
    for s in completed:
        if s.hire_signal in hire_distribution:
            hire_distribution[s.hire_signal] += 1

    score_trend = [
        {
            "session_key": s.session_key,
            "title": s.problem_title or s.interview_type.title(),
            "interview_type": s.interview_type,
            "overall_score": s.overall_score,
            "hire_signal": s.hire_signal,
            "date": (s.ended_at or s.started_at).isoformat() if (s.ended_at or s.started_at) else "",
        }
        for s in scored[-15:]
    ]

    # Dimension averages across scorecards
    dim_totals: dict[str, list[int]] = {}
    for s in completed:
        sc = _safe_json_loads(s.scorecard_json)
        if not isinstance(sc, dict):
            continue
        for dim in sc.get("dimensions") or []:
            if isinstance(dim, dict) and dim.get("name") and isinstance(dim.get("score"), (int, float)):
                dim_totals.setdefault(dim["name"], []).append(int(dim["score"]))

    dimension_averages = [
        {
            "name": name,
            "avg_score": round(sum(scores) / len(scores), 1),
            "count": len(scores),
        }
        for name, scores in dim_totals.items()
    ]
    dimension_averages.sort(key=lambda d: d["avg_score"])

    # Breakdown by interview round
    round_totals: dict[str, list[int]] = {"coding": [], "resume": [], "hr": []}
    round_counts: dict[str, int] = {"coding": 0, "resume": 0, "hr": 0}
    for s in completed:
        rtype = s.interview_type if s.interview_type in round_counts else "coding"
        round_counts[rtype] += 1
        if s.overall_score is not None:
            round_totals[rtype].append(s.overall_score)

    by_round = [
        {
            "interview_type": rtype,
            "count": round_counts[rtype],
            "avg_score": round(sum(round_totals[rtype]) / len(round_totals[rtype]), 1)
            if round_totals[rtype]
            else None,
        }
        for rtype in ("coding", "resume", "hr")
    ]

    # Topic breakdown for coding sessions
    topic_totals: dict[str, list[int]] = {}
    for s in scored:
        tags = _safe_json_loads(s.problem_tags_json, [])
        for tag in tags:
            topic_totals.setdefault(tag, []).append(s.overall_score)

    weak_topics = [
        {
            "topic": topic,
            "count": len(scores),
            "avg_score": round(sum(scores) / len(scores), 1),
        }
        for topic, scores in topic_totals.items()
    ]
    weak_topics.sort(key=lambda t: (t["avg_score"], -t["count"]))

    return {
        "success": True,
        "total_sessions": len(sessions),
        "completed_sessions": len(completed),
        "average_score": avg_score,
        "latest_hire_signal": latest_signal,
        "hire_distribution": hire_distribution,
        "score_trend": score_trend,
        "dimension_averages": dimension_averages,
        "weak_areas": dimension_averages[:3],
        "by_round": by_round,
        "weak_topics": weak_topics[:5],
    }


@router.get("/me/resume")
@limiter.limit(RATE_LIMIT_GENERAL)
async def get_default_resume(
    request: Request,
    user: User = Depends(get_current_user),
):
    """Return the user's saved default resume and target role."""
    has_resume = bool(user.default_resume_data_base64 and user.default_resume_filename)
    return {
        "success": True,
        "has_resume": has_resume,
        "target_role": user.default_target_role or "",
        "resume_file": {
            "name": user.default_resume_filename,
            "mime_type": user.default_resume_mime_type or "application/pdf",
            "data_base64": user.default_resume_data_base64,
        }
        if has_resume
        else None,
    }


@router.put("/me/resume")
@limiter.limit(RATE_LIMIT_GENERAL)
async def save_default_resume(
    body: DefaultResumeRequest,
    request: Request,
    user: User = Depends(get_current_user),
):
    """Save or update the user's default resume and optional target role."""
    if not body.name.strip() or not body.data_base64.strip():
        raise HTTPException(status_code=400, detail="Resume file name and data are required.")
    if len(body.data_base64) > 7_000_000:
        raise HTTPException(status_code=400, detail="Resume file is too large (max ~5 MB).")

    user.default_resume_filename = body.name.strip()
    user.default_resume_mime_type = (body.mime_type or "application/pdf").strip()
    user.default_resume_data_base64 = body.data_base64.strip()
    if body.target_role is not None:
        user.default_target_role = body.target_role.strip() or None
    user.updated_at = datetime.now(timezone.utc)
    return {
        "success": True,
        "has_resume": True,
        "resume_filename": user.default_resume_filename,
        "target_role": user.default_target_role or "",
    }


@router.delete("/me/resume")
@limiter.limit(RATE_LIMIT_GENERAL)
async def delete_default_resume(
    request: Request,
    user: User = Depends(get_current_user),
):
    """Remove the user's saved default resume."""
    user.default_resume_filename = None
    user.default_resume_mime_type = None
    user.default_resume_data_base64 = None
    user.updated_at = datetime.now(timezone.utc)
    return {"success": True, "has_resume": False}


@router.get("/me/history")
@limiter.limit(RATE_LIMIT_GENERAL)
async def get_history(
    request: Request,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
    page: int = Query(1, ge=1),
    page_size: int = Query(20, ge=1, le=100),
    interview_type: str | None = Query(None),
) -> dict:
    """Get paginated interview history for the current user."""
    query = (
        select(InterviewSessionRecord)
        .where(InterviewSessionRecord.user_id == user.id)
        .order_by(InterviewSessionRecord.started_at.desc())
    )
    if interview_type:
        query = query.where(InterviewSessionRecord.interview_type == interview_type)

    count_query = select(func.count()).select_from(query.subquery())
    total_result = await db.execute(count_query)
    total = total_result.scalar() or 0

    query = query.offset((page - 1) * page_size).limit(page_size)
    result = await db.execute(query)
    sessions = result.scalars().all()

    return {
        "success": True,
        "history": [_serialize_session(s) for s in sessions],
        "total": total,
        "page": page,
        "page_size": page_size,
    }


@router.get("/me/history/{session_id}")
@limiter.limit(RATE_LIMIT_GENERAL)
async def get_history_detail(
    session_id: str,
    request: Request,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> InterviewDetailResponse:
    """Get full transcript, summary, and code submissions for a specific interview session."""
    result = await db.execute(
        select(InterviewSessionRecord)
        .where(
            InterviewSessionRecord.session_key == session_id,
            InterviewSessionRecord.user_id == user.id,
        )
    )
    session = result.scalar_one_or_none()

    if not session:
        raise HTTPException(status_code=404, detail="Interview session not found.")

    msg_result = await db.execute(
        select(InterviewMessage)
        .where(InterviewMessage.session_id == session.id)
        .order_by(InterviewMessage.created_at)
    )
    messages = msg_result.scalars().all()

    sub_result = await db.execute(
        select(CodeSubmission)
        .where(CodeSubmission.session_id == session.id)
        .order_by(CodeSubmission.created_at)
    )
    submissions = sub_result.scalars().all()

    return InterviewDetailResponse(
        session=_serialize_session(session),
        messages=[
            InterviewTranscriptMessage(
                role=m.role.value if m.role else "user",
                content=m.content,
                code_snapshot=m.code_snapshot,
                created_at=m.created_at.isoformat() if m.created_at else "",
            )
            for m in messages
        ],
        code_submissions=[
            CodeSubmissionItem(
                id=str(sub.id),
                language=sub.language,
                source_code=sub.source_code,
                result_status=sub.result_status,
                stdout=sub.stdout,
                stderr=sub.stderr,
                created_at=sub.created_at.isoformat() if sub.created_at else "",
            )
            for sub in submissions
        ],
    )


@router.delete("/me/history/{session_id}")
@limiter.limit(RATE_LIMIT_GENERAL)
async def delete_history_session(
    session_id: str,
    request: Request,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """Delete a past interview session and all its associated messages and code submissions."""
    result = await db.execute(
        select(InterviewSessionRecord)
        .where(
            InterviewSessionRecord.session_key == session_id,
            InterviewSessionRecord.user_id == user.id,
        )
    )
    session = result.scalar_one_or_none()

    if not session:
        raise HTTPException(status_code=404, detail="Interview session not found.")

    await db.delete(session)
    await db.flush()
    return {"success": True}


# ---------------------------------------------------------------------------
# API Key Management
# ---------------------------------------------------------------------------

@router.put("/me/api-key")
@limiter.limit(RATE_LIMIT_GENERAL)
async def save_api_key(
    body: ApiKeyRequest,
    request: Request,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """Save or update the user's custom Gemini API key (encrypted at rest)."""
    api_key = (body.gemini_api_key or "").strip()
    if not api_key:
        raise HTTPException(status_code=400, detail="API key cannot be empty.")

    user.gemini_api_key_encrypted = encrypt_api_key(api_key)
    user.updated_at = datetime.now(timezone.utc)
    return {"success": True, "has_key": True}


@router.get("/me/api-key")
@limiter.limit(RATE_LIMIT_GENERAL)
async def get_api_key_status(
    request: Request,
    user: User = Depends(get_current_user),
):
    """Check if the user has a custom API key stored. Never returns the actual key."""
    return {"success": True, "has_key": bool(user.gemini_api_key_encrypted)}


@router.delete("/me/api-key")
@limiter.limit(RATE_LIMIT_GENERAL)
async def delete_api_key(
    request: Request,
    user: User = Depends(get_current_user),
):
    """Remove the user's stored custom API key."""
    user.gemini_api_key_encrypted = None
    user.updated_at = datetime.now(timezone.utc)
    return {"success": True, "has_key": False}
