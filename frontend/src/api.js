export const API_BASE = 'http://localhost:8000';

// ---------------------------------------------------------------------------
// Auth-aware fetch wrapper
// ---------------------------------------------------------------------------

/**
 * Wrapper around fetch that auto-attaches the Authorization header.
 * Pass `token` from Clerk's `getToken()`.
 */
async function authFetch(url, token, options = {}) {
  const headers = {
    'Content-Type': 'application/json',
    ...(options.headers || {}),
  };

  if (token) {
    headers['Authorization'] = `Bearer ${token}`;
  }

  const res = await fetch(url, { ...options, headers });

  if (res.status === 401) {
    // Token expired or invalid — the app should redirect to sign-in
    const err = new Error('Unauthorized');
    err.status = 401;
    throw err;
  }

  return res;
}

// ---------------------------------------------------------------------------
// WebSocket
// ---------------------------------------------------------------------------

export function getInterviewWebSocketUrl(sessionId, token = null) {
  const url = new URL(`/ws/interview/${sessionId}`, API_BASE);
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
  if (token) {
    url.searchParams.set('token', token);
  }
  return url.toString();
}

// ---------------------------------------------------------------------------
// LeetCode (public — no auth required)
// ---------------------------------------------------------------------------

export async function fetchProblem(url) {
  const res = await fetch(`${API_BASE}/api/leetcode/fetch`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ url }),
  });
  if (!res.ok) throw new Error('Failed to fetch problem');
  return res.json();
}

export async function listProblems() {
  const res = await fetch(`${API_BASE}/api/leetcode/problems`);
  if (!res.ok) throw new Error('Failed to list problems');
  return res.json();
}

// ---------------------------------------------------------------------------
// Interview (auth required)
// ---------------------------------------------------------------------------

export async function startInterview(config, token) {
  const res = await authFetch(`${API_BASE}/api/interview/start`, token, {
    method: 'POST',
    body: JSON.stringify(config),
  });
  if (!res.ok) {
    const errData = await res.json().catch(() => ({}));
    throw new Error(errData.detail || 'Failed to start interview');
  }
  return res.json();
}

export async function sendChatMessage(sessionId, message, codeSnapshot = '', token) {
  const res = await authFetch(`${API_BASE}/api/interview/chat`, token, {
    method: 'POST',
    body: JSON.stringify({
      session_id: sessionId,
      message,
      code_snapshot: codeSnapshot,
    }),
  });
  if (!res.ok) throw new Error('Chat request failed');
  return res.json();
}

export async function endInterview(sessionId, finalCode = '', token) {
  const res = await authFetch(`${API_BASE}/api/interview/end`, token, {
    method: 'POST',
    body: JSON.stringify({
      session_id: sessionId,
      final_code: finalCode,
    }),
  });
  if (!res.ok) throw new Error('Failed to end interview');
  return res.json();
}

// ---------------------------------------------------------------------------
// Code Execution (auth required)
// ---------------------------------------------------------------------------

export async function runCode(sourceCode, languageId, stdin = '', expectedOutput = '', token, sessionId = null) {
  const res = await authFetch(`${API_BASE}/api/code/run`, token, {
    method: 'POST',
    body: JSON.stringify({
      source_code: sourceCode,
      language_id: languageId,
      stdin,
      expected_output: expectedOutput,
      session_id: sessionId,
    }),
  });
  if (!res.ok) {
    const errData = await res.json().catch(() => ({}));
    throw new Error(errData.detail || 'Code execution failed');
  }
  return res.json();
}

export async function runAllCode(sourceCode, languageId, examples, token, sessionId = null) {
  const res = await authFetch(`${API_BASE}/api/code/run-all`, token, {
    method: 'POST',
    body: JSON.stringify({
      source_code: sourceCode,
      language_id: languageId,
      examples: (examples || []).map((ex) => ({
        input: ex.input || '',
        output: ex.output || '',
      })),
      session_id: sessionId,
    }),
  });
  if (!res.ok) {
    const errData = await res.json().catch(() => ({}));
    throw new Error(errData.detail || 'Batch code execution failed');
  }
  return res.json();
}

export async function getLanguages() {
  const res = await fetch(`${API_BASE}/api/code/languages`);
  if (!res.ok) throw new Error('Failed to get languages');
  return res.json();
}

// ---------------------------------------------------------------------------
// TTS (no auth — latency-sensitive)
// ---------------------------------------------------------------------------

export async function textToSpeech(text) {
  const res = await fetch(`${API_BASE}/api/interview/tts`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text }),
  });
  if (!res.ok) {
    const err = new Error('TTS unavailable');
    err.ttsUnavailable = true;
    throw err;
  }
  const blob = await res.blob();
  return blob;
}

// ---------------------------------------------------------------------------
// Authentication (public)
// ---------------------------------------------------------------------------

export async function registerUser(email, password, name = '') {
  const res = await fetch(`${API_BASE}/api/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password, name }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.detail || 'Registration failed');
  return data;
}

export async function loginUser(email, password) {
  const res = await fetch(`${API_BASE}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.detail || 'Invalid email or password');
  return data;
}

export async function getAuthMe(token) {
  const res = await authFetch(`${API_BASE}/api/auth/me`, token);
  if (!res.ok) throw new Error('Failed to verify session');
  return res.json();
}

// ---------------------------------------------------------------------------
// User Profile & History (auth required)
// ---------------------------------------------------------------------------

export async function getUserProfile(token) {
  const res = await authFetch(`${API_BASE}/api/users/me`, token);
  if (!res.ok) throw new Error('Failed to fetch profile');
  return res.json();
}

export async function updateUserProfile(data, token) {
  const res = await authFetch(`${API_BASE}/api/users/me`, token, {
    method: 'PATCH',
    body: JSON.stringify(data),
  });
  if (!res.ok) throw new Error('Failed to update profile');
  return res.json();
}

export async function getInterviewHistory(token, page = 1, pageSize = 20, interviewType = null) {
  const params = new URLSearchParams({ page, page_size: pageSize });
  if (interviewType) params.set('interview_type', interviewType);

  const res = await authFetch(`${API_BASE}/api/users/me/history?${params}`, token);
  if (!res.ok) throw new Error('Failed to fetch history');
  return res.json();
}

export async function getInterviewDetail(token, sessionId) {
  const res = await authFetch(`${API_BASE}/api/users/me/history/${sessionId}`, token);
  if (!res.ok) throw new Error('Failed to fetch interview detail');
  return res.json();
}

export async function deleteInterviewSession(token, sessionId) {
  const res = await authFetch(`${API_BASE}/api/users/me/history/${sessionId}`, token, {
    method: 'DELETE',
  });
  if (!res.ok) throw new Error('Failed to delete interview session');
  return res.json();
}

// ---------------------------------------------------------------------------
// API Key Management (auth required)
// ---------------------------------------------------------------------------

export async function saveApiKey(apiKey, token) {
  const res = await authFetch(`${API_BASE}/api/users/me/api-key`, token, {
    method: 'PUT',
    body: JSON.stringify({ gemini_api_key: apiKey }),
  });
  if (!res.ok) throw new Error('Failed to save API key');
  return res.json();
}

export async function deleteApiKey(token) {
  const res = await authFetch(`${API_BASE}/api/users/me/api-key`, token, {
    method: 'DELETE',
  });
  if (!res.ok) throw new Error('Failed to delete API key');
  return res.json();
}

export async function getApiKeyStatus(token) {
  const res = await authFetch(`${API_BASE}/api/users/me/api-key`, token);
  if (!res.ok) throw new Error('Failed to check API key status');
  return res.json();
}

export async function getUserStats(token) {
  const res = await authFetch(`${API_BASE}/api/users/me/stats`, token);
  if (!res.ok) throw new Error('Failed to fetch stats');
  return res.json();
}

export async function getDefaultResume(token) {
  const res = await authFetch(`${API_BASE}/api/users/me/resume`, token);
  if (!res.ok) throw new Error('Failed to fetch saved resume');
  return res.json();
}

export async function saveDefaultResume(payload, token) {
  const res = await authFetch(`${API_BASE}/api/users/me/resume`, token, {
    method: 'PUT',
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    const errData = await res.json().catch(() => ({}));
    throw new Error(errData.detail || 'Failed to save default resume');
  }
  return res.json();
}

export async function deleteDefaultResume(token) {
  const res = await authFetch(`${API_BASE}/api/users/me/resume`, token, {
    method: 'DELETE',
  });
  if (!res.ok) throw new Error('Failed to remove saved resume');
  return res.json();
}
