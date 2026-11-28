import { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useSession } from '../session.jsx';

export default function AuthPage() {
  const { user, app, login, signup } = useSession();
  const location = useLocation();
  const navigate = useNavigate();
  const [mode, setMode] = useState(location.state?.mode === 'signup' ? 'signup' : 'signin');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const from = location.state?.from || '/';

  useEffect(() => {
    if (user) navigate(from, { replace: true });
  }, [user, from, navigate]);

  async function handleSubmit(event) {
    event.preventDefault();
    setSubmitting(true);
    setError('');
    try {
      if (mode === 'signup') {
        await signup(email.trim(), password, displayName.trim() || email.split('@')[0]);
      } else {
        await login(email.trim(), password);
      }
      navigate(from, { replace: true });
    } catch (err) {
      setError(err.message);
    } finally {
      setSubmitting(false);
    }
  }

  const isSignup = mode === 'signup';
  const canSubmit = email.includes('@') && password.length >= (isSignup ? 8 : 1) && !submitting;

  return (
    <div className="auth-shell">
      <div className="auth-aside">
        <span className="eyebrow">Abumusa AI account</span>
        <h1>Your videos, saved and ready</h1>
        <p>
          An account keeps every clip you generate, gives you a personal hourly limit, and lets you download your
          videos from any device.
        </p>
        <ul className="hero__points">
          <li>Saved history</li>
          <li>Personal hourly limit</li>
          <li>Download any clip</li>
        </ul>
        <div className="alert alert--info" style={{ marginTop: 20 }}>
          <span className="alert__icon">ℹ</span>
          <div>
            {app?.authMode === 'supabase'
              ? 'Accounts are managed securely by Supabase authentication.'
              : 'Supabase is not connected yet, so accounts are stored securely on this server. Connect Supabase in Settings to use hosted authentication.'}
          </div>
        </div>
      </div>

      <form className="card" onSubmit={handleSubmit}>
        <div className="tabs" style={{ marginBottom: 18 }}>
          <button
            type="button"
            className={`tab${!isSignup ? ' is-active' : ''}`}
            onClick={() => {
              setMode('signin');
              setError('');
            }}
          >
            Sign in
          </button>
          <button
            type="button"
            className={`tab${isSignup ? ' is-active' : ''}`}
            onClick={() => {
              setMode('signup');
              setError('');
            }}
          >
            Create account
          </button>
        </div>

        {error && (
          <div className="alert alert--error" style={{ marginBottom: 16 }}>
            <span className="alert__icon">⚠</span>
            <div>{error}</div>
          </div>
        )}

        {isSignup && (
          <div className="field">
            <label htmlFor="displayName">Your name</label>
            <input
              id="displayName"
              className="input"
              value={displayName}
              maxLength={48}
              autoComplete="name"
              onChange={(event) => setDisplayName(event.target.value)}
              placeholder="Amina Yusuf"
            />
          </div>
        )}

        <div className="field">
          <label htmlFor="email">Email address</label>
          <input
            id="email"
            className="input"
            type="email"
            required
            value={email}
            autoComplete="email"
            onChange={(event) => setEmail(event.target.value)}
            placeholder="you@example.com"
          />
        </div>

        <div className="field">
          <label htmlFor="password">Password</label>
          <input
            id="password"
            className="input"
            type="password"
            required
            value={password}
            autoComplete={isSignup ? 'new-password' : 'current-password'}
            onChange={(event) => setPassword(event.target.value)}
            placeholder={isSignup ? 'At least 8 characters' : 'Your password'}
          />
          {isSignup && <span className="field-hint">Use at least 8 characters so your account stays safe.</span>}
        </div>

        <button className="btn btn--primary btn--block" type="submit" disabled={!canSubmit}>
          {submitting ? <span className="spinner" /> : null}
          {submitting ? 'Please wait…' : isSignup ? 'Create my account' : 'Sign in'}
        </button>

        <p className="small muted" style={{ margin: '14px 0 0', textAlign: 'center' }}>
          <Link to="/" className="link-btn">
            Continue as guest
          </Link>
        </p>
      </form>
    </div>
  );
}
