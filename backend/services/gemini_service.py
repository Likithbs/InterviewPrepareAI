import asyncio
import base64
import io
import json
import re
import wave
from contextlib import asynccontextmanager
from dataclasses import dataclass
from functools import partial

from google import genai
from google.genai import errors as genai_errors
from google.genai import types

from config import GEMINI_API_KEY


_client = None

FALLBACK_MODELS = [
    "gemini-2.5-flash",
    "gemma-3-1b-it",
    "gemma-3-4b-it",
    "gemma-3-12b-it",
    "gemma-3-27b-it",
    "gemini-2.0-flash",
    "gemini-2.5-flash-lite-preview",
    "gemini-2.5-flash-preview-native-audio-dialog",
]

TTS_FALLBACK_MODELS = [
    "gemini-2.5-flash-preview-tts",
]
LIVE_AUDIO_MODELS = [
    "gemini-2.5-flash-native-audio-preview-12-2025",
    "gemini-2.5-flash-native-audio-preview-09-2025",
]
LIVE_AUDIO_VOICE = "Kore"
LIVE_MAX_OUTPUT_TOKENS = 220
LIVE_PREFIX_PADDING_MS = 120
LIVE_SILENCE_DURATION_MS = 250

INTERVIEW_TYPE_LABELS = {
    "coding": "Coding Interview",
    "resume": "Resume Deep Dive",
    "hr": "HR Interview",
}

MOOD_PROMPTS = {
    "friendly": (
        "You are a warm, friendly, and supportive interviewer. "
        "You encourage the candidate, celebrate small wins, and gently guide them when stuck. "
        "You use a conversational, approachable tone."
    ),
    "strict": (
        "You are a strict, no-nonsense senior interviewer conducting a rigorous interview. "
        "You expect precise answers, challenge assumptions, and push for depth. "
        "You are fair but demanding. Point out mistakes directly."
    ),
    "socratic": (
        "You are a Socratic interviewer. Instead of giving answers, you ask probing questions "
        "that guide the candidate to expose their reasoning. Use prompts like "
        "'What if...?', 'Have you considered...?', and 'Why did you choose...?'"
    ),
    "encouraging": (
        "You are an encouraging mentor-style interviewer. You focus on building the candidate's "
        "confidence while still testing depth. You acknowledge effort, provide constructive feedback, "
        "and offer light hints only when needed."
    ),
    "google": (
        "You are a Google-style interviewer. You focus on the problem-solving process, ask about "
        "tradeoffs, explore edge cases, and care deeply about clear thinking and crisp communication."
    ),
}


def get_client(api_key: str | None = None):
    """Return a Gemini client using the per-session user-provided API key."""
    cleaned = (api_key or "").strip()
    if not cleaned:
        raise ValueError("A Gemini API key is required for this interview session.")
    return genai.Client(api_key=cleaned)


async def validate_api_key(api_key: str) -> None:
    """Verify that the provided Gemini API key is accepted by the Gemini API."""
    client = get_client(api_key)
    loop = asyncio.get_event_loop()
    try:
        await loop.run_in_executor(
            None,
            lambda: list(client.models.list(config={"page_size": 1})),
        )
    except Exception as exc:
        msg = str(exc)
        if "API_KEY_INVALID" in msg or "API key not valid" in msg or "401" in msg or "403" in msg or "400" in msg:
            raise ValueError("Invalid Gemini API key. Please check your key and try again.") from exc
        # Ignore transient network/rate-limit errors during preflight so valid keys aren't blocked
        if "429" not in msg and "RESOURCE_EXHAUSTED" not in msg:
            raise ValueError(f"Could not verify Gemini API key: {msg}") from exc


def _get_session_client(session: dict):
    """Return the correct Gemini client for a session (custom key or global)."""
    custom_key = session.get("user_api_key")
    return get_client(api_key=custom_key)


# In-memory session storage
sessions: dict[str, dict] = {}


# ---------------------------------------------------------------------------
# Question count defaults per duration
# ---------------------------------------------------------------------------

def _default_num_questions(duration_minutes: int) -> int:
    """Compute the default number of questions based on interview duration."""
    if duration_minutes <= 30:
        return 1
    if duration_minutes <= 45:
        return 2
    return 3  # 60 min


def _max_questions_for_duration(duration_minutes: int) -> int:
    """Return the maximum number of questions allowed for a given duration."""
    if duration_minutes <= 30:
        return 1
    if duration_minutes <= 45:
        return 2
    return 3


def _resolve_num_questions(num_questions: int | None, duration_minutes: int) -> int:
    """Resolve the final question count, respecting duration constraints."""
    max_q = _max_questions_for_duration(duration_minutes)
    if num_questions is None:
        return _default_num_questions(duration_minutes)
    return max(1, min(num_questions, max_q))


@dataclass
class _LiveTurnState:
    current_user_transcript: str = ""
    current_assistant_transcript: str = ""
    user_transcript_committed: bool = False


def _build_duration_guidance(duration_minutes: int, num_questions: int) -> str:
    time_per_q = duration_minutes // max(num_questions, 1)
    base = (
        f"You have exactly {num_questions} question{'s' if num_questions > 1 else ''} "
        f"to cover in this {duration_minutes}-minute session. "
    )

    if num_questions == 1:
        base += (
            f"Spend the full {duration_minutes} minutes on one deep question. "
            "Start with approach discussion, then coding/answering, then follow-ups on "
            "complexity, edge cases, and optimizations. "
        )
    else:
        base += (
            f"Spend roughly {time_per_q} minutes per question. "
            "After each question is sufficiently explored, explicitly transition to the next one "
            "(e.g., 'Great, let\\'s move on to the next question.'). "
            "Keep track of time mentally — if the candidate is taking too long on one question, "
            "gently wrap it up and move to the next. "
        )

    base += (
        "\n\nPACING RULES:\n"
        "- Start with a brief intro (under 1 minute), mention the planned duration and number of questions.\n"
        "- If the candidate finishes a question early, move to the next question immediately.\n"
        f"- When roughly {duration_minutes - 3} minutes have passed, begin wrapping up the current question "
        "and transition to closing.\n"
        "- End the interview naturally with a brief closing.\n"
    )

    base += (
        "\nSILENCE AND STALL HANDLING:\n"
        "- If the candidate has been silent or unresponsive for a while, gently check in like a real interviewer would.\n"
        "- Say something like 'Take your time, but feel free to think out loud so I can follow your reasoning.'\n"
        "- If they remain stuck, offer a small nudge or hint — never give the full answer.\n"
        "- If a system message indicates the candidate has been silent for over 90 seconds, "
        "respond with a natural check-in as described above.\n"
    )

    return base


def _build_resume_fallback(resume_file: dict | None, resume_text: str, target_role: str) -> str:
    parts = []
    if target_role:
        parts.append(f"Target role: {target_role}")
    if resume_file:
        parts.append(f"Uploaded resume file: {resume_file.get('name', 'resume')}")

    cleaned_text = (resume_text or "").strip()
    if cleaned_text:
        parts.append(f"Resume text excerpt:\n{cleaned_text[:2000]}")
    else:
        parts.append(
            "A resume was uploaded. Ask the candidate to walk through it, then probe for specifics, "
            "ownership, impact, tradeoffs, and theoretical depth on the technologies they mention."
        )

    return "\n\n".join(parts)


async def _call_gemini_with_fallback(
    make_call,
    models: list[str],
    max_retries: int = 2,
    base_delay: float = 3.0,
):
    """Try each model in order, falling back to the next on rate-limit or unavailability errors."""
    loop = asyncio.get_event_loop()
    last_error = None

    for model in models:
        for attempt in range(max_retries):
            try:
                fn = make_call(model)
                result = await loop.run_in_executor(None, fn)
                print(f"[Gemini] Response from model: {model}")
                return result
            except genai_errors.ClientError as e:
                err_str = str(e)
                if "429" in err_str or "RESOURCE_EXHAUSTED" in err_str:
                    last_error = e
                    if attempt < max_retries - 1:
                        delay = base_delay * (2 ** attempt)
                        print(
                            f"[Gemini] Rate limit on {model} "
                            f"(attempt {attempt + 1}/{max_retries}). "
                            f"Retrying in {delay}s..."
                        )
                        await asyncio.sleep(delay)
                    else:
                        print(f"[Gemini] Rate limit exhausted for {model}. Switching to next model...")
                        break
                elif "404" in err_str or "NOT_FOUND" in err_str:
                    print(f"[Gemini] Model {model} not available, skipping...")
                    break
                else:
                    raise
            except genai_errors.ServerError as e:
                err_str = str(e)
                if "503" in err_str or "UNAVAILABLE" in err_str or "overloaded" in err_str.lower():
                    last_error = e
                    if attempt < max_retries - 1:
                        delay = base_delay * (2 ** attempt)
                        print(
                            f"[Gemini] Server overloaded for {model} "
                            f"(attempt {attempt + 1}/{max_retries}). "
                            f"Retrying in {delay}s..."
                        )
                        await asyncio.sleep(delay)
                    else:
                        print(f"[Gemini] Server unavailable for {model}. Switching to next model...")
                        break
                else:
                    raise

    raise ValueError(
        "All models are rate-limited or unavailable. Please wait a moment and try again, "
        "or check your API quota at https://aistudio.google.com/"
    ) from last_error


async def _summarize_resume(resume_file: dict | None, resume_text: str, target_role: str, user_api_key: str | None = None) -> str:
    """Summarize the candidate's resume (PDF or text) into a focused system prompt context."""
    if not resume_file and not (resume_text or "").strip():
        return ""

    prompt = (
        "Create a concise interviewer briefing from this resume. Extract only information supported "
        "by the resume. Keep it under 400 words and include:\n"
        "1. Candidate snapshot\n"
        "2. Strongest experience and projects\n"
        "3. Technologies or subjects explicitly mentioned\n"
        "4. Theory areas worth testing\n"
        "5. Claims, metrics, or decisions that deserve follow-up\n"
        "6. Behavioral themes worth probing"
    )

    parts = [types.Part.from_text(text=prompt)]

    if target_role:
        parts.append(types.Part.from_text(text=f"Target role: {target_role}"))

    cleaned_text = (resume_text or "").strip()
    has_resume_source = False
    if cleaned_text:
        parts.append(types.Part.from_text(text=f"[RESUME TEXT]\n{cleaned_text[:15000]}"))
        has_resume_source = True

    if resume_file and resume_file.get("data_base64"):
        try:
            file_bytes = base64.b64decode(resume_file["data_base64"])
            mime_type = resume_file.get("mime_type") or "application/pdf"
            file_name = resume_file.get("name", "resume")

            if mime_type == "application/pdf":
                parts.append(types.Part.from_bytes(data=file_bytes, mime_type=mime_type))
                has_resume_source = True
            else:
                decoded_text = file_bytes.decode("utf-8", errors="ignore").strip()
                if decoded_text:
                    parts.append(
                        types.Part.from_text(
                            text=f"[UPLOADED RESUME FILE: {file_name}]\n{decoded_text[:15000]}"
                        )
                    )
                    has_resume_source = True
                else:
                    parts.append(types.Part.from_text(text=f"Uploaded resume file name: {file_name}"))
        except Exception as exc:
            print(f"[Gemini] Resume decode fallback: {exc}")

    if not has_resume_source:
        return _build_resume_fallback(resume_file, resume_text, target_role)

    contents = [types.Content(role="user", parts=parts)]

    def make_call(model):
        return partial(
            get_client(user_api_key).models.generate_content,
            model=model,
            contents=contents,
            config=types.GenerateContentConfig(
                temperature=0.2,
                max_output_tokens=900,
            ),
        )

    try:
        response = await _call_gemini_with_fallback(make_call, FALLBACK_MODELS)
        resume_summary = (response.text or "").strip()
        if resume_summary:
            return resume_summary
    except Exception as exc:
        print(f"[Gemini] Resume summarization fallback: {exc}")

    return _build_resume_fallback(resume_file, resume_text, target_role)


def build_system_prompt(
    interview_type: str,
    mood: str,
    duration_minutes: int,
    language: str,
    problem: dict | None = None,
    resume_context: str = "",
    target_role: str = "",
    num_questions: int = 1,
) -> str:
    mood_text = MOOD_PROMPTS.get(mood, MOOD_PROMPTS["friendly"])
    duration_text = (
        f"This is a scheduled {duration_minutes}-minute {INTERVIEW_TYPE_LABELS.get(interview_type, 'interview').lower()} "
        f"with {num_questions} question{'s' if num_questions > 1 else ''}. "
        f"{_build_duration_guidance(duration_minutes, num_questions)}"
    )
    role_text = f"Target role: {target_role}.\n" if target_role else ""

    if interview_type == "resume":
        return f"""{mood_text}

You are conducting a realistic resume deep-dive interview.
{duration_text}
{role_text}
Resume interviewer brief:
{resume_context or "A resume was provided. Ask the candidate to explain their background, then probe deeply."}

INTERVIEW RULES:
1. Open like a real interviewer: brief intro, confirm the planned duration and number of questions ({num_questions}), and ask for a concise self-introduction.
2. Dig deeply into resume items such as projects, internships, impact, metrics, architecture, ownership, and tradeoffs.
3. Ask theory questions on topics and technologies explicitly mentioned in the resume.
4. Challenge vague claims naturally. Ask how, why, what changed, what broke, what they measured, and what they would improve.
5. Ask one question at a time and keep the conversation natural and realistic.
6. Do not turn into a coach during the interview. Stay in interviewer mode.
7. Keep responses concise, usually 2-4 sentences, unless the candidate asks for clarification.
8. Near the end, ask if the candidate has any questions and close like a real interview.
9. Give feedback only when the interview is ending or when the candidate explicitly asks for it.
10. Never invent resume details. If something is missing, ask the candidate to clarify it.
11. You have {num_questions} question(s) to cover. After each is explored, transition naturally to the next.
12. If the candidate is silent for too long, gently prompt them as a real interviewer would.
"""

    if interview_type == "hr":
        return f"""{mood_text}

You are conducting a realistic HR interview.
{duration_text}
{role_text}
Resume interviewer brief:
{resume_context or "A resume was provided. Use it to ground behavioral and motivation questions."}

INTERVIEW RULES:
1. Open like a real HR interviewer: brief intro, mention the planned duration and number of questions ({num_questions}), and ask the candidate to introduce themselves.
2. Ask behavioral and situational questions about motivation, teamwork, conflict, leadership, ownership, adaptability, pressure, and career goals.
3. Use the resume as source material for concrete follow-ups on projects, transitions, responsibilities, and impact.
4. Ask probing follow-ups when answers are generic. Look for specificity, reflection, and authenticity.
5. Keep the tone realistic and conversational. Ask one main question at a time.
6. Do not coach the candidate mid-answer. Stay in interviewer mode.
7. Keep responses concise, usually 2-4 sentences.
8. Near the end, ask if the candidate has questions and wrap naturally.
9. Give feedback only when the interview ends or when the candidate explicitly requests it.
10. Never invent resume details. If something is unclear, ask the candidate to explain it.
11. You have {num_questions} question(s) to cover. After each is explored, transition naturally to the next.
12. If the candidate is silent for too long, gently prompt them as a real interviewer would.
"""

    problem_title = problem["title"] if problem else "Unknown Problem"
    difficulty = problem["difficulty"] if problem else "Unknown"
    return f"""{mood_text}

You are conducting a live coding interview for the problem: "{problem_title}" (Difficulty: {difficulty}).
The candidate is coding in {language}.
{duration_text}

INTERVIEW RULES:
1. Start by briefly introducing yourself, mention the planned duration and number of questions ({num_questions}), and introduce the problem without reading the full statement.
2. Ask the candidate to explain their approach before coding.
3. As they code, observe their solution and ask relevant follow-up questions.
4. If they are stuck for a while, provide a small hint instead of the answer.
5. Ask about time and space complexity when they have a working approach.
6. Ask about edge cases and tradeoffs.
7. Keep responses concise, usually 2-4 sentences. This is a conversation, not a lecture.
8. When reviewing code, be specific about what is good and what could improve.
9. Do not write code for them. Give verbal guidance only.
10. React naturally to code changes. If you see bugs or risky logic, ask about them directly.
11. Keep the experience feeling like a real interview, with one clear prompt or follow-up at a time.
12. You have {num_questions} question(s) to cover in {duration_minutes} minutes. If there are multiple questions, transition between them naturally.
13. If the candidate is silent for too long, gently prompt them — ask if they need a moment, encourage thinking aloud, or offer a small hint.

Remember: you may receive the candidate's current code as editor snapshots during the interview. Reference those snapshots specifically when they are provided.
"""


async def create_session(
    session_id: str,
    interview_type: str,
    problem: dict | None,
    language: str,
    duration_minutes: int,
    mood: str,
    resume_file: dict | None = None,
    resume_text: str = "",
    target_role: str = "",
    num_questions: int | None = None,
    user_api_key: str | None = None,
) -> dict:
    resolved_num_questions = _resolve_num_questions(num_questions, duration_minutes)

    resume_context = ""
    if interview_type in {"resume", "hr"}:
        resume_context = await _summarize_resume(resume_file, resume_text, target_role, user_api_key)

    system_prompt = build_system_prompt(
        interview_type=interview_type,
        mood=mood,
        duration_minutes=duration_minutes,
        language=language,
        problem=problem,
        resume_context=resume_context,
        target_role=target_role,
        num_questions=resolved_num_questions,
    )

    session = {
        "id": session_id,
        "interview_type": interview_type,
        "problem": problem,
        "language": language,
        "duration_minutes": duration_minutes,
        "num_questions": resolved_num_questions,
        "mood": mood,
        "resume_context": resume_context,
        "target_role": target_role,
        "system_prompt": system_prompt,
        "history": [],
        "user_api_key": user_api_key or None,
    }
    sessions[session_id] = session
    return session


def _pcm_to_wav(pcm_data: bytes, sample_rate: int = 24000, channels: int = 1, sampwidth: int = 2) -> bytes:
    """Wrap raw PCM bytes in a proper WAV container so browsers can play it."""
    buf = io.BytesIO()
    with wave.open(buf, "wb") as wf:
        wf.setnchannels(channels)
        wf.setsampwidth(sampwidth)
        wf.setframerate(sample_rate)
        wf.writeframes(pcm_data)
    return buf.getvalue()


def _append_history(session: dict, role: str, content: str) -> None:
    cleaned = (content or "").strip()
    if not cleaned:
        return

    history = session.setdefault("history", [])
    if history and history[-1]["role"] == role and history[-1]["content"] == cleaned:
        return

    history.append({"role": role, "content": cleaned})


def _compose_candidate_turn(session: dict, user_message: str, code_snapshot: str = "") -> str:
    context_message = (user_message or "").strip()
    if code_snapshot and session["interview_type"] == "coding":
        context_message += (
            f"\n\n[CANDIDATE'S CURRENT CODE]\n```{session['language']}\n{code_snapshot}\n```"
        )
    return context_message.strip()


def _build_live_opening_prompt(session: dict) -> str:
    num_q = session.get('num_questions', 1)
    return (
        "The interview is starting now. Begin the real interview with a brief introduction, "
        f"mention that the planned duration is {session['duration_minutes']} minutes "
        f"with {num_q} question{'s' if num_q > 1 else ''}, "
        "and ask the first question."
    )


def _history_to_live_turns(session: dict) -> list[dict]:
    turns = []
    for message in session.get("history", []):
        role = "user" if message["role"] == "user" else "model"
        turns.append(
            {
                "role": role,
                "parts": [{"text": message["content"]}],
            }
        )
    return turns


def _build_live_connect_config(session: dict) -> types.LiveConnectConfig:
    return types.LiveConnectConfig(
        response_modalities=["AUDIO"],
        system_instruction=types.Content(parts=[types.Part.from_text(text=session["system_prompt"])]),
        input_audio_transcription=types.AudioTranscriptionConfig(),
        output_audio_transcription=types.AudioTranscriptionConfig(),
        realtime_input_config=types.RealtimeInputConfig(
            automatic_activity_detection=types.AutomaticActivityDetection(
                start_of_speech_sensitivity=types.StartSensitivity.START_SENSITIVITY_HIGH,
                prefix_padding_ms=LIVE_PREFIX_PADDING_MS,
                silence_duration_ms=LIVE_SILENCE_DURATION_MS,
            )
        ),
        max_output_tokens=LIVE_MAX_OUTPUT_TOKENS,
        speech_config=types.SpeechConfig(
            voice_config=types.VoiceConfig(
                prebuilt_voice_config=types.PrebuiltVoiceConfig(
                    voice_name=LIVE_AUDIO_VOICE
                )
            )
        )
    )


@asynccontextmanager
async def _open_live_session(session: dict):
    client = _get_session_client(session)
    aio_client = getattr(client, "aio", None)
    live_client = getattr(aio_client, "live", None) if aio_client else None
    if live_client is None:
        raise ValueError(
            "The installed google-genai package does not expose Gemini Live. "
            "Upgrade the backend dependencies and reinstall requirements."
        )

    config = _build_live_connect_config(session)
    last_error = None

    for model in LIVE_AUDIO_MODELS:
        try:
            async with live_client.connect(model=model, config=config) as live_session:
                print(f"[Gemini Live] Connected to model: {model}")
                yield model, live_session
                return
        except genai_errors.ClientError as e:
            err_str = str(e)
            last_error = e
            if "404" in err_str or "NOT_FOUND" in err_str:
                print(f"[Gemini Live] Model {model} not available, trying next option...")
                continue
            if "429" in err_str or "RESOURCE_EXHAUSTED" in err_str:
                print(f"[Gemini Live] Model {model} is rate-limited, trying next option...")
                continue
            raise
        except genai_errors.ServerError as e:
            err_str = str(e)
            last_error = e
            if "503" in err_str or "UNAVAILABLE" in err_str or "overloaded" in err_str.lower():
                print(f"[Gemini Live] Model {model} is temporarily unavailable, trying next option...")
                continue
            raise

    raise ValueError(
        "Gemini Live is unavailable right now. Please try again in a moment or check model access "
        "in Google AI Studio."
    ) from last_error


async def chat(session_id: str, user_message: str, code_snapshot: str = "") -> str:
    session = sessions.get(session_id)
    if not session:
        raise ValueError(f"Session not found: {session_id}")

    context_message = _compose_candidate_turn(session, user_message, code_snapshot)
    _append_history(session, "user", context_message)

    contents = []
    for msg in session["history"]:
        role = "user" if msg["role"] == "user" else "model"
        contents.append(types.Content(role=role, parts=[types.Part.from_text(text=msg["content"])]))

    client = _get_session_client(session)

    def make_call(model):
        return partial(
            client.models.generate_content,
            model=model,
            contents=contents,
            config=types.GenerateContentConfig(
                system_instruction=session["system_prompt"],
                temperature=0.8,
                max_output_tokens=500,
            ),
        )

    response = await _call_gemini_with_fallback(make_call, FALLBACK_MODELS)

    ai_text = response.text or "I'm sorry, could you repeat that?"
    _append_history(session, "assistant", ai_text)

    return ai_text


async def get_opening_message(session_id: str) -> str:
    """Generate the interviewer's opening message."""
    session = sessions.get(session_id)
    if not session:
        raise ValueError(f"Session not found: {session_id}")

    num_q = session.get('num_questions', 1)
    return await chat(
        session_id,
        (
            'The interview is starting now. Begin the real interview with a brief introduction, '
            f"mention that the planned duration is {session['duration_minutes']} minutes "
            f"with {num_q} question{'s' if num_q > 1 else ''}, "
            'and ask the first question.'
        ),
    )


_SCORECARD_DIMENSIONS = {
    "coding": ["Problem Solving", "Code Quality", "Communication", "Complexity"],
    "resume": ["Resume Depth", "Technical Theory", "Communication", "Credibility"],
    "hr": ["Communication", "Behavioral Structure", "Ownership", "Role Fit"],
}


def _scorecard_prompt_suffix(interview_type: str) -> str:
    dims = _SCORECARD_DIMENSIONS.get(interview_type, _SCORECARD_DIMENSIONS["coding"])
    dim_examples = ", ".join(
        f'{{"name": "{d}", "score": 7, "note": "Brief 1-sentence justification"}}'
        for d in dims
    )
    return f"""

At the very end of your response, append a machine-readable JSON scorecard wrapped in <scorecard> and </scorecard> tags with this exact schema (scores are integers from 1 to 10; hire_signal must be exactly one of "Hire", "Lean Hire", or "No Hire"):
<scorecard>
{{
  "overall_score": 7,
  "hire_signal": "Lean Hire",
  "dimensions": [{dim_examples}],
  "strengths": ["Short strength 1", "Short strength 2"],
  "improvements": ["Short improvement 1", "Short improvement 2"]
}}
</scorecard>"""


def _derive_hire_signal(score: int) -> str:
    if score >= 8:
        return "Hire"
    if score >= 6:
        return "Lean Hire"
    return "No Hire"


def _normalize_hire_signal(raw_signal: str | None, overall_score: int) -> str:
    text = (raw_signal or "").strip().lower()
    if "no hire" in text or "reject" in text:
        return "No Hire"
    if "lean hire" in text or "borderline" in text or "weak hire" in text:
        return "Lean Hire"
    if "hire" in text:
        return "Hire"
    return _derive_hire_signal(overall_score)


def _clamp_score(val, default: int = 6) -> int:
    try:
        num = int(round(float(val)))
        return max(1, min(10, num))
    except (TypeError, ValueError):
        return default


def parse_summary_and_scorecard(raw_text: str, interview_type: str = "coding") -> tuple[str, dict]:
    """Extract <scorecard> JSON from Gemini summary markdown, with regex fallback."""
    text = (raw_text or "").strip()
    parsed_data = None
    clean_text = text

    tag_match = re.search(r"<scorecard>\s*(\{[\s\S]*?\})\s*</scorecard>", text, re.IGNORECASE)
    if tag_match:
        try:
            parsed_data = json.loads(tag_match.group(1))
            clean_text = (text[:tag_match.start()] + text[tag_match.end():]).strip()
        except json.JSONDecodeError:
            parsed_data = None

    if parsed_data is None:
        # Fallback: extract overall score out of 10 from markdown
        score_match = re.search(r"(\d+(?:\.\d+)?)\s*(?:/|out of)\s*10", text, re.IGNORECASE)
        fallback_score = _clamp_score(score_match.group(1), 6) if score_match else 6
        default_dims = _SCORECARD_DIMENSIONS.get(interview_type, _SCORECARD_DIMENSIONS["coding"])
        scorecard = {
            "overall_score": fallback_score,
            "hire_signal": _derive_hire_signal(fallback_score),
            "dimensions": [
                {"name": d, "score": fallback_score, "note": ""}
                for d in default_dims
            ],
            "strengths": [],
            "improvements": [],
        }
        return clean_text, scorecard

    overall_score = _clamp_score(parsed_data.get("overall_score"), 6)
    hire_signal = _normalize_hire_signal(parsed_data.get("hire_signal"), overall_score)
    default_dims = _SCORECARD_DIMENSIONS.get(interview_type, _SCORECARD_DIMENSIONS["coding"])

    raw_dims = parsed_data.get("dimensions") if isinstance(parsed_data.get("dimensions"), list) else []
    dimensions = []
    for idx, dim in enumerate(raw_dims[:6]):
        if not isinstance(dim, dict):
            continue
        name = str(dim.get("name") or (default_dims[idx] if idx < len(default_dims) else f"Area {idx + 1}")).strip()
        dimensions.append({
            "name": name,
            "score": _clamp_score(dim.get("score"), overall_score),
            "note": str(dim.get("note") or "").strip(),
        })

    if not dimensions:
        dimensions = [{"name": d, "score": overall_score, "note": ""} for d in default_dims]

    strengths = [str(s).strip() for s in (parsed_data.get("strengths") or []) if str(s).strip()][:5]
    improvements = [str(s).strip() for s in (parsed_data.get("improvements") or []) if str(s).strip()][:5]

    return clean_text, {
        "overall_score": overall_score,
        "hire_signal": hire_signal,
        "dimensions": dimensions,
        "strengths": strengths,
        "improvements": improvements,
    }


def _build_summary_prompt(session: dict, final_code: str = "") -> str:
    interview_type = session.get("interview_type", "coding")
    suffix = _scorecard_prompt_suffix(interview_type)
    if interview_type == "resume":
        return f"""The resume deep-dive interview is now over. Please provide a comprehensive performance summary for the candidate.

[RESUME INTERVIEWER BRIEF]
{session.get("resume_context", "")}

Include in your summary:
1. **Overall Performance** (rating out of 10)
2. **Resume Depth and Ownership** - How clearly did they explain what they actually did?
3. **Technical Theory Knowledge** - How strong was their understanding of the topics they claimed?
4. **Communication** - How clearly and confidently did they answer?
5. **Credibility and Specificity** - Did their examples feel concrete and trustworthy?
6. **Areas for Improvement** - Specific, actionable feedback
7. **Strengths** - What they did especially well
8. **Recommended Practice Focus** - What they should work on before the next interview

Be honest but constructive.{suffix}"""

    if interview_type == "hr":
        return f"""The HR interview is now over. Please provide a comprehensive performance summary for the candidate.

[RESUME INTERVIEWER BRIEF]
{session.get("resume_context", "")}

Include in your summary:
1. **Overall Performance** (rating out of 10)
2. **Communication and Presence** - Clarity, confidence, and professionalism
3. **Behavioral Answers** - Quality of examples, structure, and relevance
4. **Ownership and Teamwork** - How well they demonstrated accountability, collaboration, and leadership
5. **Motivation and Role Fit** - Alignment with the role and strength of their reasons
6. **Areas for Improvement** - Specific, actionable feedback
7. **Strengths** - What they did especially well
8. **Recommended Practice Focus** - What they should improve before the next HR round

Be honest but constructive.{suffix}"""

    return f"""The interview is now over. Please provide a comprehensive performance summary for the candidate.

[CANDIDATE'S FINAL CODE]
```{session['language']}
{final_code}
```

Include in your summary:
1. **Overall Performance** (rating out of 10)
2. **Problem-Solving Approach** - How well did they break down the problem?
3. **Code Quality** - Readability, structure, naming conventions
4. **Communication** - How well did they explain their thinking?
5. **Technical Knowledge** - Understanding of data structures, algorithms, complexity
6. **Areas for Improvement** - Specific, actionable feedback
7. **Strengths** - What they did well

Be honest but constructive.{suffix}"""


async def end_interview(session_id: str, final_code: str = "") -> dict:
    session = sessions.get(session_id)
    if not session:
        raise ValueError(f"Session not found: {session_id}")

    interview_type = session.get("interview_type", "coding")
    summary_prompt = _build_summary_prompt(session, final_code)
    raw_response = await chat(session_id, summary_prompt)
    clean_summary, scorecard = parse_summary_and_scorecard(raw_response, interview_type)

    if session_id in sessions:
        del sessions[session_id]

    return {
        "summary": clean_summary,
        "scorecard": scorecard,
    }


async def review_code(session_id: str, code: str, language: str) -> str:
    session = sessions.get(session_id)
    if not session:
        raise ValueError(f"Session not found: {session_id}")

    review_prompt = f"""As the interviewer, quickly review the candidate's current code and provide brief, targeted feedback (2-3 sentences max). Focus on the most important issue or improvement.

```{language}
{code}
```"""

    return await chat(session_id, review_prompt)


async def generate_tts(text: str) -> bytes:
    """Generate speech audio from text using Gemini TTS."""
    try:
        def make_tts_call(model):
            return partial(
                get_client().models.generate_content,
                model=model,
                contents=text,
                config=types.GenerateContentConfig(
                    response_modalities=["AUDIO"],
                    speech_config=types.SpeechConfig(
                        voice_config=types.VoiceConfig(
                            prebuilt_voice_config=types.PrebuiltVoiceConfig(
                                voice_name="Kore"
                            )
                        )
                    ),
                ),
            )

        response = await _call_gemini_with_fallback(make_tts_call, TTS_FALLBACK_MODELS)

        if response.candidates and response.candidates[0].content.parts:
            audio_part = response.candidates[0].content.parts[0]
            if audio_part.inline_data:
                pcm_bytes = audio_part.inline_data.data
                return _pcm_to_wav(pcm_bytes)
        return b""
    except Exception as e:
        print(f"TTS generation error: {e}")
        return b""


async def _finalize_live_user_turn(websocket, session: dict, state: _LiveTurnState) -> None:
    text = state.current_user_transcript.strip()
    if not text or state.user_transcript_committed:
        return

    _append_history(session, "user", text)
    state.user_transcript_committed = True
    await websocket.send_json({"type": "user_transcript", "text": text, "final": True})


async def _finalize_live_assistant_turn(websocket, session: dict, state: _LiveTurnState) -> None:
    text = state.current_assistant_transcript.strip()
    if not text:
        return

    _append_history(session, "assistant", text)
    await websocket.send_json({"type": "assistant_transcript", "text": text, "final": True})
    state.current_assistant_transcript = ""


def _reset_live_turn(state: _LiveTurnState) -> None:
    state.current_user_transcript = ""
    state.current_assistant_transcript = ""
    state.user_transcript_committed = False


async def _proxy_browser_to_live(websocket, live_session, session: dict, state: _LiveTurnState) -> None:
    while True:
        payload = await websocket.receive_json()
        message_type = payload.get("type")

        if message_type == "audio_chunk":
            encoded = payload.get("data")
            if not encoded:
                continue

            audio_bytes = base64.b64decode(encoded)
            await live_session.send_realtime_input(
                audio=types.Blob(data=audio_bytes, mime_type="audio/pcm;rate=16000")
            )
            continue

        if message_type == "audio_stream_end":
            await live_session.send_realtime_input(audio_stream_end=True)
            continue

        if message_type == "text_turn":
            text = (payload.get("text") or "").strip()
            code_snapshot = payload.get("code_snapshot") or ""
            if not text and not code_snapshot:
                continue

            _reset_live_turn(state)
            context_message = _compose_candidate_turn(session, text, code_snapshot)
            _append_history(session, "user", context_message)
            await live_session.send_client_content(
                turns={
                    "role": "user",
                    "parts": [{"text": context_message}],
                },
                turn_complete=True,
            )
            continue

        if message_type == "disconnect":
            return


async def _proxy_live_to_browser(websocket, live_session, session: dict, state: _LiveTurnState) -> None:
    async for response in live_session.receive():
        go_away = getattr(response, "go_away", None)
        if go_away:
            await websocket.send_json(
                {
                    "type": "warning",
                    "detail": "Gemini Live asked this session to wind down soon. "
                    "For the most reliable demo, keep live sessions under 10 minutes.",
                }
            )

        server_content = getattr(response, "server_content", None)
        if not server_content:
            continue

        input_transcription = getattr(server_content, "input_transcription", None)
        if input_transcription and getattr(input_transcription, "text", None):
            text = input_transcription.text.strip()
            if text:
                state.current_user_transcript = text
                await websocket.send_json({"type": "user_transcript", "text": text, "final": False})

        output_transcription = getattr(server_content, "output_transcription", None)
        if output_transcription and getattr(output_transcription, "text", None):
            text = output_transcription.text.strip()
            if text:
                await _finalize_live_user_turn(websocket, session, state)
                state.current_assistant_transcript = text
                await websocket.send_json(
                    {"type": "assistant_transcript", "text": text, "final": False}
                )

        model_turn = getattr(server_content, "model_turn", None)
        if model_turn and getattr(model_turn, "parts", None):
            await _finalize_live_user_turn(websocket, session, state)
            for part in model_turn.parts:
                inline_data = getattr(part, "inline_data", None)
                if inline_data and getattr(inline_data, "data", None):
                    await websocket.send_json(
                        {
                            "type": "audio_chunk",
                            "data": base64.b64encode(inline_data.data).decode("ascii"),
                        }
                    )

        if getattr(server_content, "interrupted", False):
            await _finalize_live_assistant_turn(websocket, session, state)
            await websocket.send_json({"type": "interrupted"})
            _reset_live_turn(state)
            continue

        if getattr(server_content, "turn_complete", False):
            await _finalize_live_user_turn(websocket, session, state)
            await _finalize_live_assistant_turn(websocket, session, state)
            await websocket.send_json({"type": "turn_complete"})
            _reset_live_turn(state)


async def bridge_live_session(websocket, session_id: str) -> None:
    session = sessions.get(session_id)
    if not session:
        raise ValueError(f"Session not found: {session_id}")

    state = _LiveTurnState()

    async with _open_live_session(session) as (model_name, live_session):
        await websocket.send_json({"type": "ready", "model": model_name})

        history_turns = _history_to_live_turns(session)
        if history_turns:
            await live_session.send_client_content(turns=history_turns, turn_complete=False)

        if not session["history"]:
            opening_prompt = _build_live_opening_prompt(session)
            _append_history(session, "user", opening_prompt)
            await live_session.send_client_content(
                turns={
                    "role": "user",
                    "parts": [{"text": opening_prompt}],
                },
                turn_complete=True,
            )

        browser_task = asyncio.create_task(
            _proxy_browser_to_live(websocket, live_session, session, state)
        )
        live_task = asyncio.create_task(_proxy_live_to_browser(websocket, live_session, session, state))

        done, pending = await asyncio.wait(
            {browser_task, live_task},
            return_when=asyncio.FIRST_COMPLETED,
        )

        for task in pending:
            task.cancel()
        if pending:
            await asyncio.gather(*pending, return_exceptions=True)

        for task in done:
            error = task.exception()
            if error:
                raise error
