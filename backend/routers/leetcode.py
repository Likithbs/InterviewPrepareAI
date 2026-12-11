import json
import os

from fastapi import APIRouter, HTTPException, Request
from models import LeetCodeFetchRequest
from rate_limit import limiter, RATE_LIMIT_PUBLIC
from services import leetcode_service

router = APIRouter(prefix="/api/leetcode", tags=["leetcode"])


@router.post("/fetch")
@limiter.limit(RATE_LIMIT_PUBLIC)
async def fetch_problem(body: LeetCodeFetchRequest, request: Request):
    """Fetch a LeetCode problem by URL."""
    try:
        problem = await leetcode_service.fetch_problem(body.url)
        return {"success": True, "problem": problem}
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Failed to fetch problem: {str(e)}")


@router.get("/problems")
@limiter.limit(RATE_LIMIT_PUBLIC)
async def list_problems(request: Request):
    """Return curated list of popular problems."""
    data_path = os.path.join(os.path.dirname(__file__), "..", "data", "problems.json")
    try:
        with open(data_path, "r") as f:
            problems = json.load(f)
        return {"success": True, "problems": problems}
    except FileNotFoundError:
        return {"success": True, "problems": []}
