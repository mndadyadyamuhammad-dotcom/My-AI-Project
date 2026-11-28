import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, formatRelative, STATUS_LABELS } from '../api.js';
import { useSession } from '../session.jsx';

const FILTERS = [
  { key: 'all', label: 'All' },
  { key: 'ready', label: 'Ready' },
  { key: 'working', label: 'In progress' },
  { key: 'failed', label: 'Failed' }
];

function matchesFilter(item, filter) {
  if (filter === 'all') return true;
  if (filter === 'working') return ['queued', 'rendering', 'downloading'].includes(item.status);
  return item.status === filter;
}

export default function History() {
  const { user, setQuota } = useSession();
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [filter, setFilter] = useState('all');
  const [selected, setSelected] = useState(null);
  const [deletingId, setDeletingId] = useState(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const data = await api.generations(100);
      setItems(data.generations || []);
      if (data.quota) setQuota(data.quota);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, [setQuota]);

  useEffect(() => {
    load();
  }, [load]);

  async function remove(item) {
    if (!window.confirm('Delete this video from your history? This cannot be undone.')) return;
    setDeletingId(item.id);
    setError('');
    try {
      await api.deleteGeneration(item.id);
      setItems((previous) => previous.filter((entry) => entry.id !== item.id));
      if (selected?.id === item.id) setSelected(null);
    } catch (err) {
      setError(err.message);
    } finally {
      setDeletingId(null);
    }
  }

  const visible = items.filter((item) => matchesFilter(item, filter));

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1>Your video history</h1>
          <p>
            Every clip you create is stored here. {user ? 'This history follows your account.' : 'Sign in to keep this history across devices.'}
          </p>
        </div>
        <div className="row">
          <button className="btn btn--ghost btn--sm" type="button" onClick={load} disabled={loading}>
            {loading ? <span className="spinner" /> : '↻'} Refresh
          </button>
          <Link className="btn btn--gold btn--sm" to="/">
            + New video
          </Link>
        </div>
      </div>

      {error && (
        <div className="alert alert--error">
          <span className="alert__icon">⚠</span>
          <div>
            <strong>Could not load your history</strong>
            {error}
          </div>
        </div>
      )}

      <div className="tabs" role="tablist" aria-label="Filter videos">
        {FILTERS.map((entry) => (
          <button
            key={entry.key}
            type="button"
            role="tab"
            aria-selected={filter === entry.key}
            className={`tab${filter === entry.key ? ' is-active' : ''}`}
            onClick={() => setFilter(entry.key)}
          >
            {entry.label}
          </button>
        ))}
      </div>

      {loading && items.length === 0 ? (
        <div className="card row muted">
          <span className="spinner" /> Loading your videos…
        </div>
      ) : visible.length === 0 ? (
        <div className="empty-state">
          <strong>{items.length === 0 ? 'No videos yet' : 'Nothing in this filter'}</strong>
          <p>
            {items.length === 0
              ? 'Describe a scene on the Studio page and your first AI video will appear here.'
              : 'Try a different filter to see your other videos.'}
          </p>
          <Link className="btn btn--primary btn--sm" to="/">
            Go to Studio
          </Link>
        </div>
      ) : (
        <div className="grid grid--3">
          {visible.map((item) => (
            <article className="video-card" key={item.id}>
              <button
                type="button"
                className="video-card__media"
                onClick={() => item.status === 'ready' && setSelected(item)}
                aria-label={item.status === 'ready' ? 'Play video' : 'Video not ready'}
              >
                {item.status === 'ready' && item.playbackUrl ? (
                  <>
                    <video src={item.playbackUrl} preload="metadata" muted playsInline />
                    <span className="play-badge">
                      <span aria-hidden="true">▶</span>
                    </span>
                  </>
                ) : (
                  <div className="media-pending small">
                    {item.status === 'failed' ? 'Generation failed' : 'Rendering…'}
                  </div>
                )}
              </button>
              <div className="video-card__body">
                <p className="video-card__prompt">{item.prompt}</p>
                <div className="row" style={{ gap: 6 }}>
                  <span
                    className={`pill pill--${
                      item.status === 'ready' ? 'ready' : item.status === 'failed' ? 'error' : 'live'
                    }`}
                  >
                    {STATUS_LABELS[item.status] || item.status}
                  </span>
                  <span className="pill pill--muted">{item.duration}s</span>
                </div>
                {item.status === 'failed' && item.error && (
                  <p className="small" style={{ margin: 0, color: '#ffb3bb' }}>
                    {item.error}
                  </p>
                )}
                <div className="video-card__foot">
                  <span>{formatRelative(item.createdAt)}</span>
                  <div className="video-card__actions">
                    {item.status === 'ready' && item.playbackUrl && (
                      <a className="link-btn" href={item.playbackUrl} download={`abumusa-${item.id}.mp4`}>
                        Download
                      </a>
                    )}
                    <button
                      type="button"
                      className="link-btn link-btn--danger"
                      onClick={() => remove(item)}
                      disabled={deletingId === item.id}
                    >
                      {deletingId === item.id ? 'Deleting…' : 'Delete'}
                    </button>
                  </div>
                </div>
              </div>
            </article>
          ))}
        </div>
      )}

      {selected && (
        <div className="modal-backdrop" role="dialog" aria-modal="true" onClick={() => setSelected(null)}>
          <div className="modal" onClick={(event) => event.stopPropagation()}>
            <div className="modal__head">
              <h2>Your video</h2>
              <button className="btn btn--ghost btn--sm" type="button" onClick={() => setSelected(null)}>
                Close
              </button>
            </div>
            <div className="video-frame">
              <video src={selected.playbackUrl} controls autoPlay playsInline />
            </div>
            <p className="prompt-echo">{selected.prompt}</p>
            <div className="meta-row">
              <span className="pill pill--muted">{selected.duration}s</span>
              <span className="pill pill--muted">{selected.aspectRatio || '16:9'}</span>
              {selected.model && <span className="pill pill--muted">{selected.model}</span>}
              <a className="btn btn--ghost btn--sm" href={selected.playbackUrl} download={`abumusa-${selected.id}.mp4`}>
                ⬇ Download
              </a>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
