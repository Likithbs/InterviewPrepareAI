from typing import Literal, Optional

from pydantic import BaseModel


class LeetCodeFetchRequest(BaseModel):
    url: str


class ProblemData(BaseModel):
    title: str
    slug: str
    difficulty: str
    description: str
    examples: list[dict] = []
    constraints: list[str] = []
    code_stubs: dict[str, str] = {}
    tags: list[str] = []


class ResumeUpload(BaseModel):
    name: str
    mime_type: str
    data_base64: str


class InterviewStartRequest(BaseModel):
    interview_type: Literal["coding", "resume", "hr"] = "coding"
    problem: Optional[ProblemData] = None
    language: str = "python3"
    duration_minutes: int = 30
    interviewer_mood: str = "friendly"
    difficulty_level: str = "medium"
    resume_file: Optional[ResumeUpload] = None
    resume_text: str = ""
    target_role: str = ""
    num_questions: Optional[int] = None  # Auto-computed from duration if omitted
    user_gemini_api_key: Optional[str] = None  # Optional per-session custom API key


class InterviewChatRequest(BaseModel):
    session_id: str
    message: str
    code_snapshot: str = ""


class InterviewEndRequest(BaseModel):
    session_id: str
    final_code: str = ""


class CodeRunRequest(BaseModel):
    source_code: str
    language_id: int
    stdin: str = ""
    expected_output: str = ""
    session_id: Optional[str] = None


class CodeExampleCase(BaseModel):
    input: str = ""
    output: str = ""


class CodeRunAllRequest(BaseModel):
    source_code: str
    language_id: int
    examples: list[CodeExampleCase] = []
    session_id: Optional[str] = None


class CodeReviewRequest(BaseModel):
    session_id: str
    code: str
    language: str = "python3"


class TTSRequest(BaseModel):
    text: str
    voice_style: str = "professional"
