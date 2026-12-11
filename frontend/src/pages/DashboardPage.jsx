import { useEffect, useState } from 'react';
import UserMenu from '../components/UserMenu';
import { useAuthContext } from '../contexts/AuthContext';
import { getUserProfile, getInterviewHistory, getUserStats, getDefaultResume } from '../api';

const INTERVIEW_TYPE_ICONS = {
  coding: '💻',
  resume: '📄',
  hr: '🤝',
};

const INTERVIEW_TYPE_LABELS = {
  coding: 'Coding DSA',
  resume: 'Resume Deep Dive',
  hr: 'HR Interview',
};

const STATUS_BADGES = {
  completed: { label: 'Completed', cls: 'badge-easy' },
  active: { label: 'Active', cls: 'badge-medium' },
  abandoned: { label: 'Abandoned', cls: 'badge-hard' },
};

function getSignalClass(signal) {
  const normalized = (signal || '').toLowerCase();
  if (normalized === 'no hire') return 'signal-no-hire';
  if (normalized === 'lean hire') return 'signal-lean-hire';
  return 'signal-hire';
}

function getScoreBarClass(score) {
  if (score >= 8) return 'score-high';
  if (score >= 6) return 'score-mid';
  return 'score-low';
}

function StatCard({ value, label, icon }) {
  return (
    <div className="dashboard-stat">
      <span className="dashboard-stat-icon">{icon}</span>
      <div className="dashboard-stat-content">
        <span className="dashboard-stat-value">{value}</span>
        <span className="dashboard-stat-label">{label}</span>
      </div>
    </div>
  );
}

function QuickStartCard({ type, label, desc, icon, onClick, hasSavedResume, savedFilename, onOneClickStart, launching }) {
  const supportsResume = type === 'resume' || type === 'hr';
  return (
    <div className="dashboard-quick-start" onClick={() => onClick(type)} role="button" tabIndex={0} onKeyDown={(e) => e.key === 'Enter' && onClick(type)}>
      <span className="dashboard-quick-icon">{icon}</span>
      <strong>{label}</strong>
      <span className="dashboard-quick-desc">{desc}</span>
      {supportsResume && hasSavedResume && (
        <div className="dashboard-quick-saved" onClick={(e) => e.stopPropagation()}>
          <span className="dashboard-saved-pill" title={savedFilename}>
            ✓ {savedFilename || 'Saved resume'}
          </span>
          {onOneClickStart && (
            <button
              type="button"
              className="btn btn-primary btn-sm"
              disabled={launching}
              onClick={() => onClick(type)}
            >
              Use Saved Resume →
            </button>
          )}
        </div>
      )}
      <span className="dashboard-quick-arrow">→</span>
    </div>
  );
}

function HistoryCard({ session, onClick }) {
  const badge = STATUS_BADGES[session.status] || STATUS_BADGES.active;
  const icon = INTERVIEW_TYPE_ICONS[session.interview_type] || '📋';
  const dateStr = new Date(session.started_at).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
  const timeStr = new Date(session.started_at).toLocaleTimeString('en-US', {
    hour: '2-digit',
    minute: '2-digit',
  });

  return (
    <div className="history-card" onClick={() => onClick(session.session_key)}>
      <div className="history-card-header">
        <span className="history-card-icon">{icon}</span>
        <div className="history-card-info">
          <strong>{session.problem_title || INTERVIEW_TYPE_LABELS[session.interview_type]}</strong>
          <span className="history-card-meta">
            {dateStr} · {timeStr} · {session.duration_minutes} min
          </span>
        </div>
        <span className={`badge ${badge.cls}`}>{badge.label}</span>
      </div>
      {session.summary_text && (
        <p className="history-card-summary">
          {session.summary_text.slice(0, 150)}
          {session.summary_text.length > 150 ? '...' : ''}
        </p>
      )}
      <div className="history-card-tags">
        {session.hire_signal && (
          <span className={`hire-signal-badge ${getSignalClass(session.hire_signal)}`}>
            {session.hire_signal}
          </span>
        )}
        {session.overall_score != null && (
          <span className="problem-tag">{session.overall_score}/10</span>
        )}
        {session.language && <span className="problem-tag">{session.language}</span>}
        {session.mood && <span className="problem-tag">{session.mood}</span>}
        {session.difficulty_level && (
          <span className={`badge badge-${session.difficulty_level?.toLowerCase() || 'medium'}`}>
            {session.difficulty_level}
          </span>
        )}
      </div>
    </div>
  );
}

export default function DashboardPage({ onNavigate, onQuickLaunch }) {
  const { user, getToken } = useAuthContext();
  const [profile, setProfile] = useState(null);
  const [history, setHistory] = useState([]);
  const [stats, setStats] = useState(null);
  const [loading, setLoading] = useState(true);
  const [launchingType, setLaunchingType] = useState(null);

  useEffect(() => {
    async function loadData() {
      try {
        const token = await getToken();
        const [profileData, historyData, statsData] = await Promise.all([
          getUserProfile(token),
          getInterviewHistory(token, 1, 5),
          getUserStats(token).catch(() => null),
        ]);
        setProfile(profileData);
        setHistory(historyData.history || []);
        setStats(statsData);
      } catch (err) {
        console.error('Failed to load dashboard data:', err);
      } finally {
        setLoading(false);
      }
    }
    loadData();
  }, [getToken]);

  const displayName = user?.firstName || profile?.name || 'Candidate';
  const tier = profile?.subscription_tier || 'free';

  const handleQuickStart = (type) => {
    onNavigate('interview', { defaultType: type });
  };

  const handleOneClickStart = async (type) => {
    if (!onQuickLaunch) {
      handleQuickStart(type);
      return;
    }
    setLaunchingType(type);
    try {
      const token = await getToken();
      const saved = await getDefaultResume(token);
      if (!saved?.has_resume || !saved?.resume_file) {
        handleQuickStart(type);
        return;
      }
      await onQuickLaunch({
        interview_type: type,
        problem: null,
        language: 'python3',
        languageId: 71,
        duration_minutes: 10,
        interviewer_mood: 'friendly',
        difficulty_level: 'medium',
        resume_file: saved.resume_file,
        resume_text: '',
        target_role: saved.target_role || profile?.default_target_role || '',
        conversation_mode: 'live',
        sessionTitle: INTERVIEW_TYPE_LABELS[type],
        sessionLabel: INTERVIEW_TYPE_LABELS[type],
        resumeFileName: saved.resume_file.name,
        num_questions: 1,
      });
    } catch (err) {
      console.error('1-Click launch failed:', err);
      handleQuickStart(type);
    } finally {
      setLaunchingType(null);
    }
  };

  const handleViewSession = (sessionKey) => {
    onNavigate('history-detail', { sessionKey });
  };

  if (loading) {
    return (
      <div className="dashboard-page page-scroll">
        <div className="dashboard-loading">
          <div className="spinner" />
          <p>Loading your dashboard...</p>
        </div>
      </div>
    );
  }

  return (
    <div className="dashboard-page page-scroll">
      {/* Header */}
      <header className="dashboard-header">
        <div className="dashboard-header-left">
          <div className="auth-logo-mark" style={{ fontSize: '1.2rem' }}>
            <span className="auth-logo-bracket">[</span>
            <span className="auth-logo-text">IP</span>
            <span className="auth-logo-bracket">]</span>
          </div>
          <span className="dashboard-brand">Interview Prepare AI</span>
        </div>
        <div className="dashboard-header-right">
          <button className="btn btn-sm" onClick={() => onNavigate('history')}>
            History
          </button>
          <div className="dashboard-tier-badge">
            <span className={`badge badge-tier-${tier}`}>{tier.toUpperCase()}</span>
          </div>
          <UserMenu />
        </div>
      </header>

      {/* Welcome */}
      <section className="dashboard-welcome">
        <h1>
          Welcome back, <span className="accent">{displayName}</span>
        </h1>
        <p>
          You've completed <strong>{stats?.completed_sessions ?? profile?.total_interviews ?? 0}</strong> interview
          {(stats?.completed_sessions ?? profile?.total_interviews ?? 0) !== 1 ? 's' : ''} so far. Ready for the next one?
        </p>
      </section>

      {/* Stats */}
      <section className="dashboard-stats">
        <StatCard value={profile?.total_interviews || 0} label="Total Sessions" icon="🎯" />
        <StatCard
          value={stats?.completed_sessions ?? history.filter((s) => s.status === 'completed').length}
          label="Completed"
          icon="✅"
        />
        <StatCard
          value={stats?.average_score != null ? `${stats.average_score}/10` : '--'}
          label="Avg Score"
          icon="📈"
        />
        <StatCard
          value={stats?.latest_hire_signal || '--'}
          label="Latest Signal"
          icon="🏷️"
        />
      </section>

      {/* Quick Start */}
      <section className="dashboard-section">
        <h2 className="dashboard-section-title">
          <span className="num">01</span> Quick Start
        </h2>
        <div className="dashboard-quick-grid">
          <QuickStartCard
            type="coding"
            label="Coding DSA"
            desc="LeetCode problems with live code editor"
            icon="💻"
            onClick={handleQuickStart}
          />
          <QuickStartCard
            type="resume"
            label="Resume Deep Dive"
            desc="Deep resume analysis and theory follow-ups"
            icon="📄"
            onClick={handleQuickStart}
            hasSavedResume={profile?.has_default_resume}
            savedFilename={profile?.default_resume_filename}
            onOneClickStart={handleOneClickStart}
            launching={launchingType === 'resume'}
          />
          <QuickStartCard
            type="hr"
            label="HR Interview"
            desc="Behavioral and situational questions"
            icon="🤝"
            onClick={handleQuickStart}
            hasSavedResume={profile?.has_default_resume}
            savedFilename={profile?.default_resume_filename}
            onOneClickStart={handleOneClickStart}
            launching={launchingType === 'hr'}
          />
        </div>
      </section>

      {/* Progress & Scorecard Analytics */}
      {stats && (stats.score_trend?.length > 0 || stats.dimension_averages?.length > 0) && (
        <section className="dashboard-section">
          <h2 className="dashboard-section-title">
            <span className="num">02</span> Progress &amp; Weak Areas
          </h2>
          <div className="dashboard-analytics-grid">
            {stats.score_trend?.length > 0 && (
              <div className="analytics-card">
                <div className="analytics-card-header">
                  <strong>Score Trend</strong>
                  <span className="analytics-card-sub">Last {stats.score_trend.length} scored sessions</span>
                </div>
                <div className="trend-chart">
                  {stats.score_trend.map((pt) => (
                    <div
                      key={pt.session_key}
                      className="trend-bar-col"
                      title={`${pt.title} (${pt.interview_type}): ${pt.overall_score}/10 — ${pt.hire_signal || ''}`}
                      onClick={() => handleViewSession(pt.session_key)}
                    >
                      <span className="trend-bar-score">{pt.overall_score}</span>
                      <div className="trend-bar-track">
                        <div
                          className={`trend-bar-fill ${getScoreBarClass(pt.overall_score)}`}
                          style={{ height: `${Math.min(100, Math.max(10, pt.overall_score * 10))}%` }}
                        />
                      </div>
                      <span className="trend-bar-label">{pt.interview_type.slice(0, 3).toUpperCase()}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div className="analytics-card">
              <div className="analytics-card-header">
                <strong>Skill Breakdown</strong>
                <span className="analytics-card-sub">Lowest averages shown first</span>
              </div>
              {stats.dimension_averages?.length > 0 ? (
                <div className="analytics-dims-list">
                  {stats.dimension_averages.slice(0, 5).map((dim, idx) => (
                    <div key={dim.name} className="analytics-dim-row">
                      <div className="analytics-dim-meta">
                        <span>
                          {idx === 0 && dim.avg_score < 7 && <span className="weak-tag">FOCUS </span>}
                          {dim.name}
                        </span>
                        <span className="analytics-dim-val">{dim.avg_score}/10</span>
                      </div>
                      <div className="scorecard-bar-track">
                        <div
                          className={`scorecard-bar-fill ${getScoreBarClass(dim.avg_score)}`}
                          style={{ width: `${Math.min(100, Math.max(0, dim.avg_score * 10))}%` }}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="analytics-empty">Complete an interview to see dimension scores.</p>
              )}

              {stats.weak_topics?.length > 0 && (
                <div className="analytics-topics">
                  <span className="analytics-topics-label">Topics by Avg Score:</span>
                  <div className="problem-tags">
                    {stats.weak_topics.map((t) => (
                      <span key={t.topic} className="problem-tag">
                        {t.topic}: {t.avg_score}/10
                      </span>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>
        </section>
      )}

      {/* Recent History */}
      <section className="dashboard-section">
        <div className="dashboard-section-header">
          <h2 className="dashboard-section-title">
            <span className="num">{stats && (stats.score_trend?.length > 0 || stats.dimension_averages?.length > 0) ? '03' : '02'}</span> Recent Sessions
          </h2>
          {history.length > 0 && (
            <button className="btn btn-sm" onClick={() => onNavigate('history')}>
              View All →
            </button>
          )}
        </div>
        {history.length === 0 ? (
          <div className="dashboard-empty">
            <p>No interviews yet. Start your first session above!</p>
          </div>
        ) : (
          <div className="history-list">
            {history.map((session) => (
              <HistoryCard
                key={session.id}
                session={session}
                onClick={handleViewSession}
              />
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
