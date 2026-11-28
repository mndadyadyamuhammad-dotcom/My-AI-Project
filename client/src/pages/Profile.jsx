import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api, formatRelative } from '../api.js';
import { useSession } from '../session.jsx';

export default function Profile() {
  const { user, quota, loading, app, refresh, logout } = useSession();
  const navigate = useNavigate();
  const [name, setName] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [stats, setStats] = useState({ total: 0, ready: 0, failed: 0, seconds: 0 });
  const [lastVideo, setLastVideo] = useState(null);

  useEffect(() => {
    if (user) setName(user.displayName || '');
  }, [user]);

  useEffect(() => {
    if (!user) return;
    let cancelled = false;
    api
      .generations(100)
      .then((data) => {
        if (cancelled) return;
        const list = data.generations || [];
        setStats({
          total: list.length,
          ready: list.filter((item) => item.status === 'ready').length,
          failed: list.filter((item) => item.status === 'failed').length,
          seconds: list.reduce((sum, item) => sum + (item.status === 'ready' ? item.duration : 0), 0)
        });
        setLastVideo(list[0] || null);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [user]);

  async function saveName(event) {
    event.preventDefault();
    setSaving(true);
    setError('');
    setNotice('');
    try {
      await api.updateProfile(name.trim());
      await refresh();
      setNotice('Your profile has been updated.');
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  }

  async function signOut() {
    await logout();
    navigate('/');
  }

  if (loading) {
    return (
      <div className="card row muted">
        <span className="spinner" /> Loading your profile…
      </div>
    );
  }

  if (!user) {
    return (
      <div className="page">
        <div className="page-head">
          <div>
            <h1>Profile</h1>
            <p>Create a free account to save your videos, keep your history and get a personal hourly limit.</p>
          </div>
        </div>
        <div className="grid grid--2">
          <div className="card stack">
            <h2 style={{ margin: 0, fontSize: 18 }}>You are browsing as a guest</h2>
            <p className="muted" style={{ margin: 0, lineHeight: 1.6 }}>
              Guests can generate {app?.limits?.guest ?? 3} videos per hour. Videos made as a guest are kept on this
              device and move into your account when you sign in on the same browser.
            </p>
            <dl className="kv">
              <dt>Hourly limit</dt>
              <dd>{quota ? `${quota.limit} per hour` : '—'}</dd>
              <dt>Remaining now</dt>
              <dd>{quota ? `${Math.max(0, quota.remaining)} of ${quota.limit}` : '—'}</dd>
              <dt>Account type</dt>
              <dd>Guest visitor</dd>
            </dl>
            <div className="row">
              <Link className="btn btn--gold" to="/signin" state={{ mode: 'signup' }}>
                Create free account
              </Link>
              <Link className="btn btn--ghost" to="/signin">
                Sign in
              </Link>
            </div>
          </div>
          <div className="card stack">
            <h2 style={{ margin: 0, fontSize: 18 }}>What you get with an account</h2>
            <ul className="list">
              <li>
                <span>Saved video history</span>
                <span className="pill pill--ready">Included</span>
              </li>
              <li>
                <span>Works across your devices</span>
                <span className="pill pill--ready">Included</span>
              </li>
              <li>
                <span>Personal hourly limit</span>
                <span className="pill pill--ready">Included</span>
              </li>
              <li>
                <span>Download your clips</span>
                <span className="pill pill--ready">Included</span>
              </li>
            </ul>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1>Profile</h1>
          <p>Manage your account details and see how much you have created.</p>
        </div>
        <div className="row">
          {user.role === 'admin' && (
            <Link className="btn btn--ghost btn--sm" to="/admin">
              Admin dashboard
            </Link>
          )}
          <button className="btn btn--danger btn--sm" type="button" onClick={signOut}>
            Sign out
          </button>
        </div>
      </div>

      {error && (
        <div className="alert alert--error">
          <span className="alert__icon">⚠</span>
          <div>
            <strong>Could not save your changes</strong>
            {error}
          </div>
        </div>
      )}
      {notice && !error && (
        <div className="alert alert--success">
          <span className="alert__icon">✓</span>
          <div>{notice}</div>
        </div>
      )}

      <div className="grid grid--4">
        <div className="stat">
          <span>Videos created</span>
          <strong>{stats.total}</strong>
          <small>{stats.ready} ready</small>
        </div>
        <div className="stat">
          <span>This hour</span>
          <strong>
            {quota ? `${quota.limit - Math.max(0, quota.remaining)}/${quota.limit}` : '—'}
          </strong>
          <small>{quota ? `${Math.max(0, quota.remaining)} remaining` : 'loading'}</small>
        </div>
        <div className="stat">
          <span>Video seconds</span>
          <strong>{stats.seconds}</strong>
          <small>rendered total</small>
        </div>
        <div className="stat">
          <span>Account role</span>
          <strong style={{ fontSize: 20, textTransform: 'capitalize' }}>{user.role}</strong>
          <small>{user.isBlocked ? 'suspended' : 'active'}</small>
        </div>
      </div>

      <div className="grid grid--2">
        <form className="card" onSubmit={saveName}>
          <div className="card-title">
            <span>Account details</span>
            <span>{user.email}</span>
          </div>
          <div className="field">
            <label htmlFor="displayName">Display name</label>
            <input
              id="displayName"
              className="input"
              value={name}
              maxLength={48}
              onChange={(event) => setName(event.target.value)}
              placeholder="Your name"
            />
            <span className="field-hint">This name appears on your profile and in the admin dashboard.</span>
          </div>
          <button className="btn btn--primary" type="submit" disabled={saving || name.trim().length < 2}>
            {saving ? <span className="spinner" /> : null}
            {saving ? 'Saving…' : 'Save changes'}
          </button>

          <hr className="divider" />
          <dl className="kv">
            <dt>Email</dt>
            <dd>{user.email}</dd>
            <dt>Hourly limit</dt>
            <dd>{user.hourlyLimit} videos per hour</dd>
            <dt>Member since</dt>
            <dd>{user.createdAt ? formatRelative(user.createdAt) : '—'}</dd>
            <dt>Sign-in method</dt>
            <dd>{app?.authMode === 'supabase' ? 'Supabase account' : 'Local account'}</dd>
          </dl>
        </form>

        <div className="card stack">
          <div className="card-title">
            <span>Latest activity</span>
            <Link className="link-btn" to="/history">
              Full history →
            </Link>
          </div>
          {lastVideo ? (
            <>
              <div className="video-frame">
                {lastVideo.status === 'ready' && lastVideo.playbackUrl ? (
                  <video src={lastVideo.playbackUrl} controls playsInline preload="metadata" />
                ) : (
                  <div className="media-pending small">
                    {lastVideo.status === 'failed' ? 'Latest generation failed' : 'Latest video is still rendering'}
                  </div>
                )}
              </div>
              <p className="prompt-echo">{lastVideo.prompt}</p>
              <div className="meta-row">
                <span className="pill pill--muted">{lastVideo.duration}s</span>
                <span className="pill pill--muted">{formatRelative(lastVideo.createdAt)}</span>
              </div>
            </>
          ) : (
            <div className="empty-state">
              <strong>No videos yet</strong>
              <p>Create your first clip and it will show up here.</p>
              <Link className="btn btn--primary btn--sm" to="/">
                Open Studio
              </Link>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
