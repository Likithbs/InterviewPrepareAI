import { useState } from 'react';
import { useAuthContext } from '../contexts/AuthContext';

export default function SignUpPage({ onSwitchToSignIn }) {
  const { register } = useAuthContext();
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    if (password.length < 6) {
      setError('Password must be at least 6 characters.');
      return;
    }

    setSubmitting(true);
    try {
      await register(email, password, name);
    } catch (err) {
      setError(err.message || 'Sign up failed. Please try again.');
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
            Join<br />
            Interview <span className="accent">Prepare AI</span>
          </h1>
          <p className="auth-subtitle">
            Create your free account and start practicing with our AI interviewer.
            Track every session and improve with detailed feedback.
          </p>
          <div className="auth-features">
            <div className="auth-feature">
              <span className="auth-feature-icon">🚀</span>
              <div>
                <strong>Free to Start</strong>
                <span>Practice unlimited sessions and save all transcripts</span>
              </div>
            </div>
            <div className="auth-feature">
              <span className="auth-feature-icon">🔒</span>
              <div>
                <strong>Secure & Private</strong>
                <span>Your interview history and code stay private</span>
              </div>
            </div>
            <div className="auth-feature">
              <span className="auth-feature-icon">📈</span>
              <div>
                <strong>Performance Analytics</strong>
                <span>Detailed scoring and improvement tracking</span>
              </div>
            </div>
          </div>
        </div>

        <div className="auth-form-area">
          <form className="auth-card-form" onSubmit={handleSubmit}>
            <h2 className="auth-form-title">Create your account</h2>
            <p className="auth-form-subtitle">Start saving your mock interviews, transcripts, and code.</p>

            {error && <div className="auth-error-banner">{error}</div>}

            <div className="auth-field">
              <label htmlFor="signup-name">Full Name</label>
              <input
                id="signup-name"
                type="text"
                className="input-field"
                placeholder="Jane Doe"
                value={name}
                onChange={(e) => setName(e.target.value)}
                autoComplete="name"
              />
            </div>

            <div className="auth-field">
              <label htmlFor="signup-email">Email</label>
              <input
                id="signup-email"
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
              <label htmlFor="signup-password">Password</label>
              <input
                id="signup-password"
                type="password"
                className="input-field"
                placeholder="At least 6 characters"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
                minLength={6}
                autoComplete="new-password"
              />
            </div>

            <button type="submit" className="btn btn-primary auth-submit-btn" disabled={submitting}>
              {submitting ? 'Creating account...' : 'Create Account'}
            </button>

            <p className="auth-switch-text">
              Already have an account?{' '}
              <button type="button" className="auth-switch-link" onClick={onSwitchToSignIn}>
                Sign in
              </button>
            </p>
          </form>
        </div>
      </div>
    </div>
  );
}
