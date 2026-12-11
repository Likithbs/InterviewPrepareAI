import { useState } from 'react';
import { useAuthContext } from '../contexts/AuthContext';

export default function SignInPage({ onSwitchToSignUp }) {
  const { login } = useAuthContext();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      await login(email, password);
    } catch (err) {
      setError(err.message || 'Sign in failed. Please check your credentials.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="auth-page">
      <div className="auth-container">
        <div className="auth-hero">
          <div className="auth-logo-mark">
            <span className="auth-logo-bracket">[</span>
            <span className="auth-logo-text">IP</span>
            <span className="auth-logo-bracket">]</span>
          </div>
          <h1 className="auth-title">
            Interview<br />
            Prepare <span className="accent">AI</span>
          </h1>
          <p className="auth-subtitle">
            Practice coding, resume, and HR interviews with an adaptive AI interviewer.
            Track your progress and improve with every session.
          </p>
          <div className="auth-features">
            <div className="auth-feature">
              <span className="auth-feature-icon">⚡</span>
              <div>
                <strong>Real-time AI Interviews</strong>
                <span>Voice interaction with adaptive follow-ups</span>
              </div>
            </div>
            <div className="auth-feature">
              <span className="auth-feature-icon">📊</span>
              <div>
                <strong>Track Your Progress</strong>
                <span>Full history with detailed performance feedback</span>
              </div>
            </div>
            <div className="auth-feature">
              <span className="auth-feature-icon">🎯</span>
              <div>
                <strong>3 Interview Modes</strong>
                <span>Coding DSA, Resume Deep Dive, and HR rounds</span>
              </div>
            </div>
          </div>
        </div>

        <div className="auth-form-area">
          <form className="auth-card-form" onSubmit={handleSubmit}>
            <h2 className="auth-form-title">Welcome back</h2>
            <p className="auth-form-subtitle">Sign in to access your interview history and dashboard.</p>

            {error && <div className="auth-error-banner">{error}</div>}

            <div className="auth-field">
              <label htmlFor="signin-email">Email</label>
              <input
                id="signin-email"
                type="email"
                className="input-field"
                placeholder="you@example.com"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
                autoComplete="email"
              />
            </div>

            <div className="auth-field">
              <label htmlFor="signin-password">Password</label>
              <input
                id="signin-password"
                type="password"
                className="input-field"
                placeholder="Enter your password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
                autoComplete="current-password"
              />
            </div>

            <button type="submit" className="btn btn-primary auth-submit-btn" disabled={submitting}>
              {submitting ? 'Signing in...' : 'Sign In'}
            </button>

            <p className="auth-switch-text">
              Don&apos;t have an account?{' '}
              <button type="button" className="auth-switch-link" onClick={onSwitchToSignUp}>
                Sign up
              </button>
            </p>
          </form>
        </div>
      </div>
    </div>
  );
}
