import httpx
import asyncio
from config import JUDGE0_API_KEY, JUDGE0_API_URL


# Language ID mapping for Judge0
LANGUAGE_IDS = {
    "python3": 71,
    "python": 70,
    "java": 62,
    "cpp": 54,
    "c": 50,
    "javascript": 63,
    "typescript": 74,
    "go": 60,
    "rust": 73,
    "ruby": 72,
    "swift": 83,
    "kotlin": 78,
}

HEADERS = {
    "Content-Type": "application/json",
    "X-RapidAPI-Key": JUDGE0_API_KEY,
    "X-RapidAPI-Host": "judge0-ce.p.rapidapi.com",
}


async def submit_code(
    source_code: str,
    language_id: int,
    stdin: str = "",
    expected_output: str = "",
) -> dict:
    """Submit code to Judge0 for execution."""
    payload = {
        "source_code": source_code,
        "language_id": language_id,
        "stdin": stdin or "",
        "expected_output": expected_output.rstrip() if expected_output and expected_output.strip() else None,
    }

    async with httpx.AsyncClient(timeout=30.0) as client:
        # Create submission
        response = await client.post(
            f"{JUDGE0_API_URL}/submissions?base64_encoded=false&wait=false",
            json=payload,
            headers=HEADERS,
        )
        if response.status_code >= 400:
            raise ValueError(f"Judge0 submission error ({response.status_code}): {response.text}")
        token = response.json().get("token")

        if not token:
            raise ValueError("No submission token received from Judge0")

        # Poll for results
        for _ in range(20):
            await asyncio.sleep(1)
            result_response = await client.get(
                f"{JUDGE0_API_URL}/submissions/{token}?base64_encoded=false",
                headers=HEADERS,
            )
            if result_response.status_code >= 400:
                raise ValueError(f"Judge0 polling error ({result_response.status_code}): {result_response.text}")
            result = result_response.json()

            status_obj = result.get("status") or {}
            status_id = status_obj.get("id", 0)
            # Status: 1=In Queue, 2=Processing, 3=Accepted, 4=Wrong Answer, 5+=Errors
            if status_id >= 3:
                return {
                    "status_id": status_id,
                    "status": status_obj.get("description") or "Unknown",
                    "stdout": result.get("stdout") or "",
                    "stderr": result.get("stderr") or "",
                    "compile_output": result.get("compile_output") or "",
                    "message": result.get("message") or "",
                    "time": result.get("time") or "",
                    "memory": result.get("memory") or "",
                    "exit_code": result.get("exit_code"),
                }

        return {
            "status_id": 5,
            "status": "Timeout",
            "stdout": "",
            "stderr": "Execution timed out while waiting for Judge0.",
            "compile_output": "",
            "message": "",
        }


def get_language_id(language: str) -> int:
    """Get Judge0 language ID from language name."""
    return LANGUAGE_IDS.get(language, 71)  # Default to Python 3


async def get_languages() -> list:
    """Get list of available languages from Judge0."""
    async with httpx.AsyncClient(timeout=10.0) as client:
        response = await client.get(
            f"{JUDGE0_API_URL}/languages",
            headers=HEADERS,
        )
        response.raise_for_status()
        return response.json()
