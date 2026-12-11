import json
import uuid
from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException, Query, Request, WebSocket, WebSocketDisconnect
from fastapi.responses import Response
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from auth import decode_access_token, get_current_user
from database import get_db
from db_models import InterviewSessionRecord, InterviewMessage, SessionStatus, MessageRole, User
from models import InterviewStartRequest, InterviewChatRequest, InterviewEndRequest, TTSRequest
from rate_limit import limiter, RATE_LIMIT_AI
from services import gemini_service

router = APIRouter(prefix="/api/interview", tags=["interview"])
live_router = APIRouter(prefix="/ws/interview", tags=["interview-live"])


@router.post("/start")
@limiter.limit(RATE_LIMIT_AI)
async def start_interview(
    body: InterviewStartRequest,
    request: Request,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """Start a new interview session."""
    try:
        api_key = (body.user_gemini_api_key or "").strip()
        if not api_key:
            raise HTTPException(
                status_code=400,
                detail="A Gemini API key is required. Please paste your Gemini API key before starting.",
            )

        try:
            await gemini_service.validate_api_key(api_key)
        except ValueError as key_err:
            raise HTTPException(status_code=400, detail=str(key_err))

        if body.interview_type == "coding" and not body.problem:
            raise HTTPException(status_code=400, detail="A problem is required for coding interviews.")

        if body.interview_type in {"resume", "hr"} and not body.resume_file and not body.resume_text.strip():
            raise HTTPException(
                status_code=400,
                detail="Upload a resume or provide resume text for resume and HR interviews.",
            )

        session_id = str(uuid.uuid4())
        await gemini_service.create_session(
            session_id=session_id,
            interview_type=body.interview_type,
            problem=body.problem.model_dump() if body.problem else None,
            language=body.language,
            duration_minutes=body.duration_minutes,
            mood=body.interviewer_mood,
            resume_file=body.resume_file.model_dump() if body.resume_file else None,
            resume_text=body.resume_text,
            target_role=body.target_role,
            num_questions=body.num_questions,
            user_api_key=api_key,
        )

        # Persist the session to the database
        db_session = InterviewSessionRecord(
            user_id=user.id,
            session_key=session_id,
            interview_type=body.interview_type,
            problem_title=body.problem.title if body.problem else None,
            problem_difficulty=body.problem.difficulty if body.problem else None,
            problem_description=body.problem.description if body.problem else None,
            problem_tags_json=json.dumps(body.problem.tags) if body.problem and body.problem.tags else None,
            language=body.language,
            duration_minutes=body.duration_minutes,
            num_questions=body.num_questions,
            mood=body.interviewer_mood,
            target_role=body.target_role,
            difficulty_level=body.difficulty_level,
            resume_filename=body.resume_file.name if body.resume_file else None,
            status=SessionStatus.ACTIVE,
        )
        db.add(db_session)
        await db.flush()

        return {
            "success": True,
            "session_id": session_id,
            "opening_message": "",
        }
    except ValueError as e:
        # Quota exhausted after all retries
        raise HTTPException(status_code=429, detail=str(e))
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Failed to start interview: {str(e)}")


@router.post("/chat")
@limiter.limit(RATE_LIMIT_AI)
async def chat(
    body: InterviewChatRequest,
    request: Request,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """Send a message in the interview chat."""
    try:
        response = await gemini_service.chat(
            session_id=body.session_id,
            user_message=body.message,
            code_snapshot=body.code_snapshot,
        )

        # Persist both user and assistant messages
        result = await db.execute(
            select(InterviewSessionRecord).where(
                InterviewSessionRecord.session_key == body.session_id,
                InterviewSessionRecord.user_id == user.id,
            )
        )
        db_session = result.scalar_one_or_none()

        if db_session:
            # Save user message
            db.add(InterviewMessage(
                session_id=db_session.id,
                role=MessageRole.USER,
                content=body.message,
                code_snapshot=body.code_snapshot or None,
            ))
            # Save assistant response
            db.add(InterviewMessage(
                session_id=db_session.id,
                role=MessageRole.ASSISTANT,
                content=response,
            ))
            await db.flush()

        return {"success": True, "response": response}
    except ValueError as e:
        status = 429 if 'quota' in str(e).lower() or 'exhausted' in str(e).lower() else 404
        raise HTTPException(status_code=status, detail=str(e))
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Chat error: {str(e)}")


@router.post("/end")
@limiter.limit(RATE_LIMIT_AI)
async def end_interview(
    body: InterviewEndRequest,
    request: Request,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """End the interview and get a performance summary."""
    try:
        # Capture in-memory history before end_interview cleans up or modifies it
        mem_session = gemini_service._sessions.get(body.session_id)
        mem_history = list(mem_session.get("history", [])) if mem_session else []

        end_result = await gemini_service.end_interview(
            session_id=body.session_id,
            final_code=body.final_code,
        )
        summary = end_result["summary"]
        scorecard = end_result["scorecard"]

        # Update the DB session record
        result = await db.execute(
            select(InterviewSessionRecord).where(
                InterviewSessionRecord.session_key == body.session_id,
                InterviewSessionRecord.user_id == user.id,
            )
        )
        db_session = result.scalar_one_or_none()

        if db_session:
            # If messages were recorded only in-memory (e.g., live voice mode), persist them now
            existing_msgs_res = await db.execute(
                select(InterviewMessage.id).where(InterviewMessage.session_id == db_session.id).limit(1)
            )
            if existing_msgs_res.scalar_one_or_none() is None and mem_history:
                for entry in mem_history:
                    role_str = entry.get("role", "user")
                    msg_role = MessageRole.ASSISTANT if role_str == "assistant" else MessageRole.USER
                    content = (entry.get("content") or "").strip()
                    if content:
                        db.add(InterviewMessage(
                            session_id=db_session.id,
                            role=msg_role,
                            content=content,
                        ))

            db_session.status = SessionStatus.COMPLETED
            db_session.summary_text = summary
            db_session.overall_score = scorecard.get("overall_score") if scorecard else None
            db_session.hire_signal = scorecard.get("hire_signal") if scorecard else None
            db_session.scorecard_json = json.dumps(scorecard) if scorecard else None
            if body.final_code:
                db_session.final_code = body.final_code
            db_session.ended_at = datetime.now(timezone.utc)
            await db.flush()

        return {
            "success": True,
            "summary": summary,
            "scorecard": scorecard,
            "session_id": body.session_id,
        }
    except ValueError as e:
        status = 429 if 'quota' in str(e).lower() or 'exhausted' in str(e).lower() else 404
        raise HTTPException(status_code=status, detail=str(e))
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"End interview error: {str(e)}")


@router.post("/tts")
@limiter.limit(RATE_LIMIT_AI)
async def text_to_speech(body: TTSRequest, request: Request):
    """Convert text to speech using Gemini TTS.

    Returns 503 when TTS fails (e.g. rate limit) so the frontend
    can fall back to the browser's Web Speech API.
    """
    try:
        audio_data = await gemini_service.generate_tts(body.text)
        if not audio_data:
            # Empty audio = rate limit or model unavailable → tell frontend to fall back
            raise HTTPException(
                status_code=503,
                detail="TTS unavailable (rate limit or model error). Use Web Speech API fallback.",
            )

        return Response(
            content=audio_data,
            media_type="audio/wav",
            headers={"Content-Disposition": "inline"},
        )
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(status_code=503, detail=f"TTS error: {str(e)}")


@live_router.websocket("/{session_id}")
async def live_interview(
    websocket: WebSocket,
    session_id: str,
    token: str | None = Query(default=None),
    db: AsyncSession = Depends(get_db),
):
    """Proxy browser audio/text streams to Gemini Live over an authenticated WebSocket."""
    if not token:
        await websocket.close(code=4401)
        return

    try:
        payload = decode_access_token(token)
        user_uuid = uuid.UUID(payload["sub"])
    except Exception:
        await websocket.close(code=4401)
        return

    result = await db.execute(
        select(InterviewSessionRecord.id).where(
            InterviewSessionRecord.session_key == session_id,
            InterviewSessionRecord.user_id == user_uuid,
        )
    )
    if result.scalar_one_or_none() is None:
        await websocket.close(code=4404)
        return

    await websocket.accept()

    try:
        await gemini_service.bridge_live_session(websocket, session_id)
    except ValueError as e:
        await websocket.send_json({"type": "error", "detail": str(e)})
        await websocket.close(code=4404)
    except WebSocketDisconnect:
        pass
    except Exception as e:
        try:
            await websocket.send_json({"type": "error", "detail": f"Live session error: {str(e)}"})
        finally:
            await websocket.close(code=1011)
