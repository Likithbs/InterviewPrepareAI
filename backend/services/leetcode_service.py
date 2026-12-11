import asyncio
import json
import os
import re
import subprocess
from typing import Optional


SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
# Script is in backend/ directory, this file is in backend/services/
BACKEND_DIR = os.path.dirname(SCRIPT_DIR)
FETCH_SCRIPT = os.path.join(BACKEND_DIR, "fetch_problem.mjs")


def extract_slug(url: str) -> Optional[str]:
    """Extract the problem slug from a LeetCode URL."""
    patterns = [
        r"leetcode\.com/problems/([a-zA-Z0-9\-]+)",
    ]
    for pattern in patterns:
        match = re.search(pattern, url)
        if match:
            return match.group(1).rstrip("/")
    return None


async def fetch_problem(url: str) -> dict:
    """Fetch a LeetCode problem using the leetcode-query npm package."""
    slug = extract_slug(url)
    if not slug:
        raise ValueError(f"Could not extract problem slug from URL: {url}")

    if not os.path.exists(FETCH_SCRIPT):
        raise ValueError(f"fetch_problem.mjs script not found at {FETCH_SCRIPT}")

    # Use synchronous subprocess in a thread to avoid asyncio subprocess issues on Windows
    loop = asyncio.get_event_loop()
    try:
        result = await asyncio.wait_for(
            loop.run_in_executor(None, _run_fetch_script, slug),
            timeout=30,
        )
        return result
    except asyncio.TimeoutError:
        raise ValueError(f"Timed out fetching problem '{slug}'")


def _run_fetch_script(slug: str) -> dict:
    """Run the fetch_problem.mjs script synchronously."""
    try:
        result = subprocess.run(
            ["node", FETCH_SCRIPT, slug],
            capture_output=True,
            text=True,
            timeout=25,
            cwd=BACKEND_DIR,
            shell=True,
        )
    except subprocess.TimeoutExpired:
        raise ValueError(f"Node script timed out for '{slug}'")
    except FileNotFoundError:
        raise ValueError("Node.js is not installed or not in PATH")
    except Exception as e:
        raise ValueError(f"Error running fetch script: {type(e).__name__}: {str(e)}")

    if result.returncode != 0:
        error_msg = result.stderr.strip() or result.stdout.strip() or "Unknown error"
        try:
            error_data = json.loads(error_msg)
            error_msg = error_data.get("error", error_msg)
        except json.JSONDecodeError:
            pass
        raise ValueError(f"Fetch failed for '{slug}': {error_msg}")

    stdout_text = result.stdout.strip()
    if not stdout_text:
        raise ValueError(f"Empty response for '{slug}'. stderr: {result.stderr.strip()}")

    try:
        return json.loads(stdout_text)
    except json.JSONDecodeError:
        raise ValueError(f"Invalid JSON for '{slug}': {stdout_text[:200]}")
