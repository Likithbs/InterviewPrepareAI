import asyncio

from fastapi import APIRouter, Depends, HTTPException, Request
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from auth import get_current_user
from database import get_db
from db_models import CodeSubmission, InterviewSessionRecord, SessionStatus, User
from models import CodeRunRequest, CodeRunAllRequest, CodeReviewRequest
from rate_limit import limiter, RATE_LIMIT_CODE_EXEC, RATE_LIMIT_AI
from services import judge0_service, gemini_service, test_harness

router = APIRouter(prefix="/api/code", tags=["code"])


@router.post("/run")
@limiter.limit(RATE_LIMIT_CODE_EXEC)
async def run_code(
    request: CodeRunRequest,
    http_request: Request,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """Run code using Judge0 CE."""
    try:
        exec_code, exec_stdin, exec_expected = test_harness.prepare_submission(
            source_code=request.source_code,
            language_id=request.language_id,
            stdin=request.stdin,
            expected_output=request.expected_output,
        )
        result = await judge0_service.submit_code(
            source_code=exec_code,
            language_id=request.language_id,
            stdin=exec_stdin,
            expected_output=exec_expected,
        )

        # Link to explicit session_id if provided, otherwise latest active session
        active_session = None
        if getattr(request, "session_id", None):
            session_res = await db.execute(
                select(InterviewSessionRecord).where(
                    InterviewSessionRecord.session_key == request.session_id,
                    InterviewSessionRecord.user_id == user.id,
                )
            )
            active_session = session_res.scalar_one_or_none()

        if active_session is None:
            active_session_result = await db.execute(
                select(InterviewSessionRecord)
                .where(
                    InterviewSessionRecord.user_id == user.id,
                    InterviewSessionRecord.status == SessionStatus.ACTIVE,
                )
                .order_by(InterviewSessionRecord.started_at.desc())
                .limit(1)
            )
            active_session = active_session_result.scalar_one_or_none()

        # Determine the language name from ID
        lang_name = next(
            (name for name, lid in judge0_service.LANGUAGE_IDS.items() if lid == request.language_id),
            str(request.language_id),
        )

        raw_status = result.get("status") if isinstance(result, dict) else None
        if isinstance(raw_status, dict):
            result_status = raw_status.get("description", "Unknown")
        elif isinstance(raw_status, str):
            result_status = raw_status
        else:
            result_status = "Unknown"

        db.add(CodeSubmission(
            session_id=active_session.id if active_session else None,
            user_id=user.id,
            language=lang_name,
            source_code=request.source_code,
            result_status=result_status,
            stdout=result.get("stdout", "") if isinstance(result, dict) else "",
            stderr=result.get("stderr", "") if isinstance(result, dict) else "",
        ))
        await db.flush()

        return {"success": True, "result": result}
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Code execution error: {str(e)}")


@router.post("/run-all")
@limiter.limit(RATE_LIMIT_CODE_EXEC)
async def run_all_examples(
    request: CodeRunAllRequest,
    http_request: Request,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """Run all parsed problem examples against Judge0 in parallel."""
    if not request.examples:
        raise HTTPException(status_code=400, detail="No test cases provided.")

    cases = request.examples[:10]

    async def _run_case(idx: int, ex):
        exec_code, exec_stdin, exec_expected = test_harness.prepare_submission(
            source_code=request.source_code,
            language_id=request.language_id,
            stdin=ex.input,
            expected_output=ex.output,
        )
        res = await judge0_service.submit_code(
            source_code=exec_code,
            language_id=request.language_id,
            stdin=exec_stdin,
            expected_output=exec_expected,
        )
        status_id = res.get("status_id")
        status_desc = res.get("status") or "Unknown"
        passed = status_id == 3 or status_desc == "Accepted"
        return {
            "case_index": idx + 1,
            "passed": passed,
            "status_id": status_id,
            "status": status_desc,
            "stdin": ex.input,
            "expected": exec_expected or ex.output,
            "stdout": res.get("stdout") or "",
            "stderr": res.get("stderr") or "",
            "compile_output": res.get("compile_output") or "",
            "message": res.get("message") or "",
            "time": res.get("time") or "",
            "memory": res.get("memory") or "",
        }

    try:
        raw_results = await asyncio.gather(
            *[_run_case(i, ex) for i, ex in enumerate(cases)],
            return_exceptions=True,
        )
        case_results = []
        for idx, item in enumerate(raw_results):
            if isinstance(item, Exception):
                case_results.append({
                    "case_index": idx + 1,
                    "passed": False,
                    "status_id": 13,
                    "status": "Execution Error",
                    "stdin": cases[idx].input,
                    "expected": cases[idx].output,
                    "stdout": "",
                    "stderr": str(item),
                    "compile_output": "",
                    "message": "",
                    "time": "",
                    "memory": "",
                })
            else:
                case_results.append(item)

        passed_count = sum(1 for r in case_results if r["passed"])
        total_count = len(case_results)
        all_passed = passed_count == total_count and total_count > 0

        # Persist a summary CodeSubmission record
        active_session = None
        if request.session_id:
            session_res = await db.execute(
                select(InterviewSessionRecord).where(
                    InterviewSessionRecord.session_key == request.session_id,
                    InterviewSessionRecord.user_id == user.id,
                )
            )
            active_session = session_res.scalar_one_or_none()

        lang_name = next(
            (name for name, lid in judge0_service.LANGUAGE_IDS.items() if lid == request.language_id),
            str(request.language_id),
        )
        db.add(CodeSubmission(
            session_id=active_session.id if active_session else None,
            user_id=user.id,
            language=lang_name,
            source_code=request.source_code,
            result_status=f"{'Accepted' if all_passed else 'Failed'} ({passed_count}/{total_count})",
            stdout=case_results[0]["stdout"] if case_results else "",
            stderr=next((r["stderr"] or r["compile_output"] for r in case_results if r["stderr"] or r["compile_output"]), ""),
        ))
        await db.flush()

        return {
            "success": True,
            "passed_count": passed_count,
            "total_count": total_count,
            "all_passed": all_passed,
            "results": case_results,
        }
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Batch code execution error: {str(e)}")


@router.post("/review")
@limiter.limit(RATE_LIMIT_AI)
async def review_code(
    request: CodeReviewRequest,
    http_request: Request,
    user: User = Depends(get_current_user),
):
    """Get AI code review feedback."""
    try:
        feedback = await gemini_service.review_code(
            session_id=request.session_id,
            code=request.code,
            language=request.language,
        )
        return {"success": True, "feedback": feedback}
    except ValueError as e:
        raise HTTPException(status_code=404, detail=str(e))
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Code review error: {str(e)}")


@router.get("/languages")
async def get_languages():
    """Get available language list with IDs."""
    return {
        "success": True,
        "languages": judge0_service.LANGUAGE_IDS,
    }
