# Interview Prepare AI

An AI-powered mock interview simulator supporting **Coding (DSA)**, **Resume Deep Dive**, and **HR Behavioral** rounds with real-time voice/text interaction, live code execution, structured scorecards, and progress tracking.

---

## Key Features

- **Three Interview Modes**:
  - **Coding DSA**: Load LeetCode problems by URL or browse the built-in problem list, write code in a Monaco editor, and run test cases via Judge0.
  - **Resume Deep Dive**: Upload a PDF/TXT/MD resume for targeted technical follow-ups and theory questions.
  - **HR Interview**: Behavioral and situational rounds grounded in your resume and target role.
- **Bring Your Own Gemini API Key (BYOK)**:
  - No server-side Gemini key is required or stored in `.env`. Candidates paste their own Gemini API key at interview start time, used only in memory for that session.
- **Run All Examples & Multi-Language Stub Wrapping**:
  - Click **Run All Examples** to execute all parsed problem examples concurrently and inspect a `Case 1 ✓ | Case 2 ✓ | Case 3 ✗` breakdown.
  - Automatic `class Solution` / function stub wrapping for **Python**, **JavaScript**, **C++**, and **Java**.
- **Structured Scorecard & Progress Dashboard**:
  - Every completed interview generates a structured scorecard (`Hire` / `Lean Hire` / `No Hire` signal, `1–10` overall score, dimension ratings, strengths, and focus areas) alongside full markdown feedback and a **View Transcript** view.
  - The dashboard tracks score trends over time, weakest dimensions, and coding topic averages.
- **Saved Resume on Profile**:
  - Save a default resume and target role on your account in Setup so future Resume and HR sessions pre-load automatically.
- **Voice & Text Modes**:
  - Supports **Gemini Live** (real-time WebSocket audio/text for sessions ≤ 10 min) and **Standard Voice** (turn-based chat with TTS / Web Speech fallback).

---

## Tech Stack

- **Backend**: Python, FastAPI, SQLAlchemy (async), SQLite (default) / PostgreSQL, `google-genai`, Judge0 CE, `leetcode-query` (Node helper)
- **Frontend**: React 19, Vite, Monaco Editor (`@monaco-editor/react`), `react-markdown`

---

## Prerequisites

- **Python** 3.11+
- **Node.js** 20+ and `npm`
- **Gemini API Key**: Get a free key from [Google AI Studio](https://aistudio.google.com/apikey) (pasted in the UI when starting an interview)
- **Judge0 API Key** *(required only for running code in Coding interviews)*: RapidAPI key for `judge0-ce.p.rapidapi.com`

---

## Running Locally

### 1. Clone & Configure Environment

```bash
git clone <your-repo-url>
cd "InterviewPrepareAI Google"
```

Create a `.env` file in the project root (you can copy from `.env.example`):

```env
JUDGE0_API_KEY=your_judge0_rapidapi_key_here
JUDGE0_API_URL=https://judge0-ce.p.rapidapi.com
ENVIRONMENT=development
```

> **Note**: `GEMINI_API_KEY` is intentionally **not** set in `.env`. Users paste their own Gemini API key directly in the Interview Setup screen before starting a session.
> By default, the backend uses a local SQLite database (`backend/interview_prep.db`) and automatically runs table/column initialization on startup.

### 2. Start the Backend

```bash
cd backend
pip install -r requirements.txt
npm install
uvicorn main:app --reload --port 8000
```

- Backend API runs at `http://localhost:8000`
- Interactive Swagger docs (in development): `http://localhost:8000/docs`

### 3. Start the Frontend

Open a second terminal:

```bash
cd frontend
npm install
npm run dev
```

- Frontend runs at `http://localhost:5173`

---

## How to Use

1. **Create an Account / Sign In**: Register with email and password on the landing screen.
2. **Choose an Interview Mode**: From the Dashboard, pick **Coding DSA**, **Resume Deep Dive**, or **HR Interview**.
3. **Configure Session**:
   - **Coding**: Paste a LeetCode URL or pick from **Browse Problems**, select your language (`Python`, `JavaScript`, `Java`, `C++`, `TypeScript`, `Go`), duration, and interviewer mood.
   - **Resume / HR**: Upload a `.pdf`, `.txt`, or `.md` resume and optionally set a Target Role. Click **Save as Default Resume & Role** to reuse it on future sessions.
4. **Paste Your Gemini API Key**: Enter your Gemini API key in the **Gemini API Key (REQUIRED)** field and click **Start Interview**.
5. **During the Interview**:
   - Discuss your approach via voice or text chat.
   - In Coding mode, use **Run** for a single test case or **Run All Examples** to test all parsed examples at once.
   - Click **End Interview** when finished to generate your structured scorecard and detailed summary.
6. **Review Progress**:
   - On the Summary screen, review your **Hire / Lean Hire / No Hire** signal, dimension scores, and click **View Transcript** to inspect the full conversation and code runs.
   - Visit the **Dashboard** to track your score trend and weak areas over time.

---

## API Reference

All endpoints except `/api/auth/register`, `/api/auth/login`, `/api/leetcode/*`, `/api/code/languages`, and `/api/interview/tts` require `Authorization: Bearer <jwt_token>`.

### Authentication (`/api/auth`)
| Method | Endpoint | Description |
| :--- | :--- | :--- |
| `POST` | `/api/auth/register` | Register a new user and return a JWT token |
| `POST` | `/api/auth/login` | Sign in with email/password and return a JWT token |
| `GET` | `/api/auth/me` | Get the currently authenticated user |

### Interview (`/api/interview` & `/ws/interview`)
| Method | Endpoint | Description |
| :--- | :--- | :--- |
| `POST` | `/api/interview/start` | Validate `user_gemini_api_key`, create an interview session, and persist it |
| `POST` | `/api/interview/chat` | Send a candidate message (+ optional `code_snapshot`) and get AI response |
| `POST` | `/api/interview/end` | End the session and generate markdown summary + structured `scorecard` |
| `POST` | `/api/interview/tts` | Convert interviewer text to WAV audio (returns `503` if unavailable so UI falls back to Web Speech) |
| `WS` | `/ws/interview/{session_id}?token=...` | Bidirectional Gemini Live audio/text WebSocket bridge |

### Code Execution (`/api/code`)
| Method | Endpoint | Description |
| :--- | :--- | :--- |
| `POST` | `/api/code/run` | Execute code against a single stdin/expected output via Judge0 (auto-wraps Python/JS/C++/Java LeetCode stubs) |
| `POST` | `/api/code/run-all` | Execute code concurrently against all parsed problem examples and return per-case pass/fail results |
| `POST` | `/api/code/review` | Request brief AI code review feedback for the active session |
| `GET` | `/api/code/languages` | List supported Judge0 language IDs |

### LeetCode (`/api/leetcode`)
| Method | Endpoint | Description |
| :--- | :--- | :--- |
| `POST` | `/api/leetcode/fetch` | Fetch problem description, examples, tags, and language stubs from a LeetCode URL |
| `GET` | `/api/leetcode/problems` | List curated practice problems |

### User Profile, Stats, Resume & History (`/api/users`)
| Method | Endpoint | Description |
| :--- | :--- | :--- |
| `GET` | `/api/users/me` | Get user profile, total interviews, and saved resume metadata |
| `PATCH` | `/api/users/me` | Update `name` and `target_role` |
| `GET` | `/api/users/me/stats` | Get score trend, dimension averages, weak areas, round breakdown, and coding topic averages |
| `GET` | `/api/users/me/resume` | Get the saved default resume and target role |
| `PUT` | `/api/users/me/resume` | Save or update the default resume (`name`, `mime_type`, `data_base64`, `target_role`) |
| `DELETE` | `/api/users/me/resume` | Remove the saved default resume |
| `GET` | `/api/users/me/history` | Get paginated interview history (filterable by `interview_type`) |
| `GET` | `/api/users/me/history/{session_id}` | Get full transcript, scorecard, summary, and code submissions for a session |
| `DELETE` | `/api/users/me/history/{session_id}` | Delete an interview session and its transcript |
