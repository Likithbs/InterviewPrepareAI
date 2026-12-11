import { useEffect, useState } from 'react';
import UserMenu from '../components/UserMenu';
import { useAuthContext } from '../contexts/AuthContext';
import { getInterviewHistory, getInterviewDetail, deleteInterviewSession } from '../api';

const INTERVIEW_TYPE_LABELS = {
  coding: 'Coding DSA',
  resume: 'Resume Deep Dive',
  hr: 'HR Interview',
};

const INTERVIEW_TYPE_ICONS = {
  coding: '💻',
  resume: '📄',
  hr: '🤝',
};

const STATUS_BADGES = {
  completed: { label: 'Completed', cls: 'badge-easy' },
  active: { label: 'Active', cls: 'badge-medium' },
  abandoned: { label: 'Abandoned', cls: 'badge-hard' },
};

const FILTERS = [
  { id: null, label: 'All' },
  { id: 'coding', label: 'Coding' },
  { id: 'resume', label: 'Resume' },
  { id: 'hr', label: 'HR' },
];

function TranscriptView({ detail, onBack, onDelete }) {
  if (!detail) return null;

  const { session, messages, code_submissions = [] } = detail;
  const badge = STATUS_BADGES[session.status] || STATUS_BADGES.active;

  return (
    <div className="transcript-view">
      <div className="transcript-top-actions">
        <button className="btn btn-sm transcript-back" onClick={onBack}>
          ← Back to History
        </button>
        {onDelete && (
          <button
            className="btn btn-sm btn-danger"
            onClick={() => onDelete(session.session_key)}
          >
            Delete Session
          </button>
        )}
      </div>

      <div className="transcript-header">
        <h2>
          {INTERVIEW_TYPE_ICONS[session.interview_type]}{' '}
          {session.problem_title || INTERVIEW_TYPE_LABELS[session.interview_type]}
        </h2>
        <div className="transcript-meta">
          <span className={`badge ${badge.cls}`}>{badge.label}</span>
          {session.hire_signal && (
            <span className={`hire-signal-badge ${
              session.hire_signal.toLowerCase() === 'no hire'
                ? 'signal-no-hire'
                : session.hire_signal.toLowerCase() === 'lean hire'
                ? 'signal-lean-hire'
                : 'signal-hire'
            }`}>
              {session.hire_signal}
            </span>
          )}
          {session.overall_score != null && (
            <span className="problem-tag">Score: {session.overall_score}/10</span>
          )}
          {session.problem_difficulty && (
            <span className={`badge badge-${session.problem_difficulty.toLowerCase()}`}>
              {session.problem_difficulty}
            </span>
          )}
          {session.language && <span className="problem-tag">{session.language}</span>}
          <span className="problem-tag">{session.duration_minutes} min</span>
          {session.mood && <span className="problem-tag">{session.mood}</span>}
          {session.target_role && <span className="problem-tag">{session.target_role}</span>}
          {session.resume_filename && <span className="problem-tag">📄 {session.resume_filename}</span>}
        </div>
        <p className="transcript-date">
          {new Date(session.started_at).toLocaleDateString('en-US', {
            weekday: 'long',
            year: 'numeric',
            month: 'long',
            day: 'numeric',
          })}
          {' · '}
          {new Date(session.started_at).toLocaleTimeString('en-US', {
            hour: '2-digit',
            minute: '2-digit',
          })}
        </p>
      </div>

      {session.scorecard?.dimensions?.length > 0 && (
        <div className="scorecard-panel" style={{ marginBottom: 20 }}>
          <div className="scorecard-dimensions">
            {session.scorecard.dimensions.map((dim) => (
              <div key={dim.name} className="scorecard-dim-card">
                <div className="scorecard-dim-header">
                  <span className="scorecard-dim-name">{dim.name}</span>
                  <span className="scorecard-dim-score">{dim.score}/10</span>
                </div>
                <div className="scorecard-bar-track">
                  <div
                    className={`scorecard-bar-fill ${dim.score >= 8 ? 'score-high' : dim.score >= 6 ? 'score-mid' : 'score-low'}`}
                    style={{ width: `${Math.min(100, Math.max(0, dim.score * 10))}%` }}
                  />
                </div>
                {dim.note && <p className="scorecard-dim-note">{dim.note}</p>}
              </div>
            ))}
          </div>
        </div>
      )}

      {session.summary_text && (
        <div className="transcript-summary">
          <h3>📊 Performance Summary</h3>
          <div className="transcript-summary-text">{session.summary_text}</div>
        </div>
      )}

      {session.final_code && (
        <div className="transcript-summary">
          <h3>💻 Final Submitted Code</h3>
          <pre className="transcript-code">{session.final_code}</pre>
        </div>
      )}

      {code_submissions.length > 0 && (
        <div className="transcript-submissions">
          <h3>🧪 Code Runs ({code_submissions.length})</h3>
          {code_submissions.map((sub, idx) => (
            <div key={sub.id || idx} className="transcript-msg">
              <div className="transcript-msg-header">
                <span className="transcript-msg-role">
                  {sub.language || 'Code'} · {sub.result_status || 'Executed'}
                </span>
                <span className="transcript-msg-time">
                  {new Date(sub.created_at).toLocaleTimeString('en-US', {
                    hour: '2-digit',
                    minute: '2-digit',
                    second: '2-digit',
                  })}
                </span>
              </div>
              <pre className="transcript-code">{sub.source_code}</pre>
              {sub.stdout && (
                <div className="transcript-sub-output">
                  <strong>Output:</strong>
                  <pre className="transcript-code">{sub.stdout}</pre>
                </div>
              )}
              {sub.stderr && (
                <div className="transcript-sub-error">
                  <strong>Errors:</strong>
                  <pre className="transcript-code">{sub.stderr}</pre>
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      <div className="transcript-messages">
        <h3>💬 Full Transcript</h3>
        {messages.length === 0 ? (
          <p className="transcript-empty">No messages recorded for this session.</p>
        ) : (
          messages.map((msg, index) => (
            <div key={index} className={`transcript-msg transcript-msg-${msg.role}`}>
              <div className="transcript-msg-header">
                <span className="transcript-msg-role">
                  {msg.role === 'user' ? '👤 You' : '🤖 Interviewer'}
                </span>
                <span className="transcript-msg-time">
                  {new Date(msg.created_at).toLocaleTimeString('en-US', {
                    hour: '2-digit',
                    minute: '2-digit',
                    second: '2-digit',
                  })}
                </span>
              </div>
              <p className="transcript-msg-content">{msg.content}</p>
              {msg.code_snapshot && (
                <pre className="transcript-code">{msg.code_snapshot}</pre>
              )}
            </div>
          ))
        )}
      </div>
    </div>
  );
}

export default function HistoryPage({ onNavigate, initialSessionKey }) {
  const { getToken } = useAuthContext();
  const [history, setHistory] = useState([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [filter, setFilter] = useState(null);
  const [loading, setLoading] = useState(true);
  const [detail, setDetail] = useState(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const pageSize = 10;

  useEffect(() => {
    loadHistory();
  }, [page, filter]);

  useEffect(() => {
    if (initialSessionKey) {
      loadDetail(initialSessionKey);
    }
  }, [initialSessionKey]);

  async function loadHistory() {
    setLoading(true);
    try {
      const token = await getToken();
      const data = await getInterviewHistory(token, page, pageSize, filter);
      setHistory(data.history || []);
      setTotal(data.total || 0);
    } catch (err) {
      console.error('Failed to load history:', err);
    } finally {
      setLoading(false);
    }
  }

  async function loadDetail(sessionKey) {
    setDetailLoading(true);
    try {
      const token = await getToken();
      const data = await getInterviewDetail(token, sessionKey);
      setDetail(data);
    } catch (err) {
      console.error('Failed to load session detail:', err);
    } finally {
      setDetailLoading(false);
    }
  }

  async function handleDeleteSession(sessionKey) {
    if (!window.confirm('Delete this interview session and its transcript?')) return;
    try {
      const token = await getToken();
      await deleteInterviewSession(token, sessionKey);
      setDetail(null);
      loadHistory();
    } catch (err) {
      console.error('Failed to delete session:', err);
      alert('Failed to delete interview session.');
    }
  }

  const totalPages = Math.max(1, Math.ceil(total / pageSize));

  if (detail) {
    return (
      <div className="history-page page-scroll">
        <header className="dashboard-header">
          <div className="dashboard-header-left">
            <div className="auth-logo-mark" style={{ fontSize: '1.2rem' }}>
              <span className="auth-logo-bracket">[</span>
              <span className="auth-logo-text">IP</span>
              <span className="auth-logo-bracket">]</span>
            </div>
            <span className="dashboard-brand">Interview History</span>
          </div>
          <div className="dashboard-header-right">
            <button className="btn btn-sm" onClick={() => onNavigate('dashboard')}>
              Dashboard
            </button>
            <UserMenu />
          </div>
        </header>

        {detailLoading ? (
          <div className="dashboard-loading">
            <div className="spinner" />
            <p>Loading transcript...</p>
          </div>
        ) : (
          <TranscriptView
            detail={detail}
            onBack={() => setDetail(null)}
            onDelete={handleDeleteSession}
          />
        )}
      </div>
    );
  }

  return (
    <div className="history-page page-scroll">
      <header className="dashboard-header">
        <div className="dashboard-header-left">
          <div className="auth-logo-mark" style={{ fontSize: '1.2rem' }}>
            <span className="auth-logo-bracket">[</span>
            <span className="auth-logo-text">IP</span>
            <span className="auth-logo-bracket">]</span>
          </div>
          <span className="dashboard-brand">Interview History</span>
        </div>
        <div className="dashboard-header-right">
          <button className="btn btn-sm" onClick={() => onNavigate('dashboard')}>
            Dashboard
          </button>
          <UserButton appearance={{ elements: { avatarBox: { width: 36, height: 36 } } }} />
        </div>
      </header>

      <section className="history-controls">
        <h1>Your Interview History</h1>
        <div className="history-filter-row">
          {FILTERS.map((f) => (
            <button
              key={f.id || 'all'}
              className={`option-btn ${filter === f.id ? 'selected' : ''}`}
              onClick={() => {
                setFilter(f.id);
                setPage(1);
              }}
            >
              {f.label}
            </button>
          ))}
        </div>
        <p className="history-total">{total} session{total !== 1 ? 's' : ''} found</p>
      </section>

      {loading ? (
        <div className="dashboard-loading">
          <div className="spinner" />
          <p>Loading history...</p>
        </div>
      ) : history.length === 0 ? (
        <div className="dashboard-empty">
          <p>No interviews found. Start your first session!</p>
          <button className="btn btn-primary" onClick={() => onNavigate('interview')}>
            Start Interview →
          </button>
        </div>
      ) : (
        <>
          <div className="history-list">
            {history.map((session) => {
              const badge = STATUS_BADGES[session.status] || STATUS_BADGES.active;
              const icon = INTERVIEW_TYPE_ICONS[session.interview_type] || '📋';
              const dateStr = new Date(session.started_at).toLocaleDateString('en-US', {
                month: 'short',
                day: 'numeric',
                year: 'numeric',
              });

              return (
                <div
                  key={session.id}
                  className="history-card"
                  onClick={() => loadDetail(session.session_key)}
                >
                  <div className="history-card-header">
                    <span className="history-card-icon">{icon}</span>
                    <div className="history-card-info">
                      <strong>
                        {session.problem_title || INTERVIEW_TYPE_LABELS[session.interview_type]}
                      </strong>
                      <span className="history-card-meta">
                        {dateStr} · {session.duration_minutes} min
                        {session.target_role ? ` · ${session.target_role}` : ''}
                      </span>
                    </div>
                    <span className={`badge ${badge.cls}`}>{badge.label}</span>
                  </div>
                  {session.summary_text && (
                    <p className="history-card-summary">
                      {session.summary_text.slice(0, 120)}
                      {session.summary_text.length > 120 ? '...' : ''}
                    </p>
                  )}
                  <div className="history-card-tags">
                    {session.hire_signal && (
                      <span className={`hire-signal-badge ${
                        session.hire_signal.toLowerCase() === 'no hire'
                          ? 'signal-no-hire'
                          : session.hire_signal.toLowerCase() === 'lean hire'
                          ? 'signal-lean-hire'
                          : 'signal-hire'
                      }`}>
                        {session.hire_signal}
                      </span>
                    )}
                    {session.overall_score != null && (
                      <span className="problem-tag">{session.overall_score}/10</span>
                    )}
                    {session.language && <span className="problem-tag">{session.language}</span>}
                    {session.mood && <span className="problem-tag">{session.mood}</span>}
                  </div>
                </div>
              );
            })}
          </div>

          {totalPages > 1 && (
            <div className="history-pagination">
              <button
                className="btn btn-sm"
                disabled={page <= 1}
                onClick={() => setPage((p) => p - 1)}
              >
                ← Prev
              </button>
              <span className="history-page-info">
                Page {page} of {totalPages}
              </span>
              <button
                className="btn btn-sm"
                disabled={page >= totalPages}
                onClick={() => setPage((p) => p + 1)}
              >
                Next →
              </button>
            </div>
          )}
        </>
      )}
    </div>
  );
}
