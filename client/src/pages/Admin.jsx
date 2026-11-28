import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, formatClock, formatRelative, STATUS_LABELS } from '../api.js';
import { useSession } from '../session.jsx';

export default function Admin() {
  const { user, loading, isAdmin, app } = useSession();
  const [overview, setOverview] = useState(null);
  const [loadingData, setLoadingData] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [drafts, setDrafts] = useState({});
  const [savingId, setSavingId] = useState(null);

  const load = useCallback(async () => {
    setLoadingData(true);
    setError('');
    try {
      const data = await api.adminOverview();
      setOverview(data);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoadingData(false);
    }
  }, []);

  useEffect(() => {
    if (!isAdmin) return;
    load();
  }, [isAdmin, load]);

  function draftFor(entry) {
    return drafts[entry.id] || { hourlyLimit: entry.hourlyLimit, role: entry.role, isBlocked: entry.isBlocked };
  }

  function updateDraft(entry, patch) {
    setDrafts((previous) => ({ ...previous, [entry.id]: { ...draftFor(entry), ...patch } }));
  }

  async function save(entry) {
    const draft = draftFor(entry);
    setSavingId(entry.id);
    setError('');
    setNotice('');
    try {
      await api.adminUpdateUser(entry.id, {
        hourlyLimit: Number(draft.hourlyLimit),
        role: draft.role,
        isBlocked: Boolean(draft.isBlocked)
      });
      setNotice(`Saved changes for ${entry.email}.`);
      setDrafts((previous) => {
        const next = { ...previous };
        delete next[entry.id];
        return next;
      });
      await load();
    } catch (err) {
      setError(err.message);
    } finally {
      setSavingId(null);
    }
  }

  if (loading) {
    return (
      <div className="card row muted">
        <span className="spinner" /> Checking your access…
      </div>
    );
  }

  if (!user) {
    return (
      <div className="page">
        <div className="empty-state">
          <strong>Administrator sign-in required</strong>
          <p>Sign in with an administrator account to manage users and hourly limits.</p>
          <Link className="btn btn--gold btn--sm" to="/signin">
            Sign in
          </Link>
        </div>
      </div>
    );
  }

  if (!isAdmin) {
    return (
      <div className="page">
        <div className="empty-state">
          <strong>This area is for administrators</strong>
          <p>
            Your account does not have administrator access. Ask an administrator to promote your account, or contact
            support if you believe this is a mistake.
          </p>
          <Link className="btn btn--ghost btn--sm" to="/">
            Back to Studio
          </Link>
        </div>
      </div>
    );
  }

  const stats = overview?.stats || {};
  const settings = overview?.settings || {};

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1>Administrator dashboard</h1>
          <p>Monitor usage, manage accounts and set hourly generation limits per user.</p>
        </div>
        <div className="row">
          <button className="btn btn--ghost btn--sm" type="button" onClick={load} disabled={loadingData}>
            {loadingData ? <span className="spinner" /> : '↻'} Refresh
          </button>
        </div>
      </div>

      {error && (
        <div className="alert alert--error">
          <span className="alert__icon">⚠</span>
          <div>
            <strong>Action failed</strong>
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
          <span>Total users</span>
          <strong>{stats.users ?? 0}</strong>
          <small>{stats.admins ?? 0} administrators</small>
        </div>
        <div className="stat">
          <span>Videos this hour</span>
          <strong>{stats.videosLastHour ?? 0}</strong>
          <small>across all users</small>
        </div>
        <div className="stat">
          <span>Videos last 24h</span>
          <strong>{stats.videosLast24h ?? 0}</strong>
          <small>{stats.guestLast24h ?? 0} from guests</small>
        </div>
        <div className="stat">
          <span>Videos all time</span>
          <strong>{stats.totalVideos ?? 0}</strong>
          <small>{stats.blocked ?? 0} blocked accounts</small>
        </div>
      </div>

      <div className="grid grid--2">
        <div className="card">
          <div className="card-title">
            <span>Platform settings</span>
            <span>read only</span>
          </div>
          <dl className="kv">
            <dt>Video model</dt>
            <dd>{settings.model || app?.model || '—'}</dd>
            <dt>Video engine</dt>
            <dd>
              <span className={`pill pill--${settings.generationConfigured ? 'ready' : 'warn'}`}>
                {settings.generationConfigured ? 'Connected' : 'GEMINI_API_KEY missing'}
              </span>
            </dd>
            <dt>Database</dt>
            <dd>{settings.storage === 'supabase' ? 'Supabase' : 'Local server storage'}</dd>
            <dt>Video storage</dt>
            <dd>{settings.bucket || 'local disk'}</dd>
            <dt>Default limit</dt>
            <dd>{settings.defaultHourlyLimit ?? 3} videos / hour</dd>
            <dt>Guest limit</dt>
            <dd>{settings.guestHourlyLimit ?? 3} videos / hour</dd>
          </dl>
        </div>

        <div className="card">
          <div className="card-title">
            <span>Recent activity</span>
            <span>last 24 hours</span>
          </div>
          {(overview?.activity || []).length === 0 ? (
            <p className="muted small" style={{ margin: 0 }}>
              No generations in the last 24 hours.
            </p>
          ) : (
            <ul className="list">
              {overview.activity.slice(0, 8).map((item) => (
                <li key={item.id}>
                  <div style={{ minWidth: 0 }}>
                    <strong style={{ display: 'block', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {item.prompt}
                    </strong>
                    <span className="small muted">
                      {item.owner} · {item.duration}s · {formatClock(item.createdAt)}
                    </span>
                  </div>
                  <span
                    className={`pill pill--${
                      item.status === 'ready' ? 'ready' : item.status === 'failed' ? 'error' : 'live'
                    }`}
                  >
                    {STATUS_LABELS[item.status] || item.status}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>

      <div className="card">
        <div className="card-title">
          <span>User management</span>
          <span>{overview?.users?.length ?? 0} accounts</span>
        </div>

        {(overview?.users || []).length === 0 ? (
          <div className="empty-state">
            <strong>No user accounts yet</strong>
            <p>Accounts appear here as soon as visitors sign up.</p>
          </div>
        ) : (
          <div className="table-wrap">
            <table className="data">
              <thead>
                <tr>
                  <th>User</th>
                  <th>Role</th>
                  <th>Limit / hour</th>
                  <th>Used 1h</th>
                  <th>Total videos</th>
                  <th>Status</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {overview.users.map((entry) => {
                  const draft = draftFor(entry);
                  const isSelf = entry.id === user.id;
                  return (
                    <tr key={entry.id}>
                      <td>
                        <div className="table-user">
                          <strong>
                            {entry.displayName}
                            {isSelf ? ' (you)' : ''}
                          </strong>
                          <span>{entry.email}</span>
                        </div>
                      </td>
                      <td>
                        <select
                          className="mini-select"
                          value={draft.role}
                          onChange={(event) => updateDraft(entry, { role: event.target.value })}
                          disabled={isSelf}
                          aria-label={`Role for ${entry.email}`}
                        >
                          <option value="user">User</option>
                          <option value="admin">Admin</option>
                        </select>
                      </td>
                      <td>
                        <input
                          className="mini-input"
                          type="number"
                          min="0"
                          max="100"
                          value={draft.hourlyLimit}
                          onChange={(event) => updateDraft(entry, { hourlyLimit: event.target.value })}
                          aria-label={`Hourly limit for ${entry.email}`}
                        />
                      </td>
                      <td>{entry.lastHour}</td>
                      <td>{entry.totalVideos}</td>
                      <td>
                        <span className={`pill pill--${entry.isBlocked ? 'error' : 'ready'}`}>
                          {entry.isBlocked ? 'Blocked' : 'Active'}
                        </span>
                      </td>
                      <td>
                        <div className="table-actions">
                          <button className="btn btn--primary btn--sm" type="button" onClick={() => save(entry)} disabled={savingId === entry.id}>
                            {savingId === entry.id ? <span className="spinner" /> : 'Save'}
                          </button>
                          <button
                            className={`btn btn--sm ${entry.isBlocked ? 'btn--ghost' : 'btn--danger'}`}
                            type="button"
                            disabled={isSelf}
                            onClick={() => updateDraft(entry, { isBlocked: !draft.isBlocked })}
                          >
                            {draft.isBlocked ? 'Unblock' : 'Block'}
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        <p className="small muted" style={{ margin: '12px 0 0' }}>
          Tip: change a limit or role, then press <strong>Save</strong> on that row. Blocked accounts cannot generate
          videos. Limits apply to the current hour and reset automatically.
        </p>
      </div>

      <p className="small muted" style={{ margin: 0 }}>
        Signed in as {user.email} · last refresh {formatRelative(new Date().toISOString())}
      </p>
    </div>
  );
}
