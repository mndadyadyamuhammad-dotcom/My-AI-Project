import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, formatRelative, STATUS_LABELS } from '../api.js';
import { useSession } from '../session.jsx';

const IDEAS = [
  'A golden eagle soaring over snow-capped mountains at sunrise, cinematic slow pan',
  'Neon-blue city street with red reflections on wet asphalt, hyper-real close-up',
  'A red paper crane folded from gold foil, studio light, macro detail',
  'Portrait of a wise elder in a blue robe, warm gold rim light, slow push-in'
];

const DURATIONS = [
  { value: 4, label: 'Quick', hint: 'Fastest' },
  { value: 6, label: 'Standard', hint: 'Balanced' },
  { value: 8, label: 'Cinematic', hint: 'Most detail' }
];

const STATUS_STEPS = [
  { key: 'queued', label: 'Sending to Veo', width: '14%' },
  { key: 'rendering', label: 'Rendering frames', width: '48%' },
  { key: 'downloading', label: 'Preparing playback', width: '86%' }
];

const STEP_INDEX = { queued: 0, rendering: 1, downloading: 2, ready: 3, failed: -1 };
const ACTIVE_STATUSES = ['queued', 'rendering', 'downloading'];

export default function Studio() {
  const { user, quota, app, setQuota } = useSession();
  const [prompt, setPrompt] = useState('');
  const [duration, setDuration] = useState(4);
  const [submitting, setSubmitting] = useState(false);
  const [active, setActive] = useState(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [demo, setDemo] = useState(false);
  const [recent, setRecent] = useState([]);
  const [loadingHistory, setLoadingHistory] = useState(true);

  const generating = Boolean(submitting || (active && ACTIVE_STATUSES.includes(active.status)));
  const outOfQuota = Boolean(quota && quota.remaining <= 0);

  /* Restore the last generation after a page reload so a render is never lost. */
  useEffect(() => {
    const stored = window.localStorage.getItem('abumusa:last');
    if (!stored) return;
    api
      .generation(stored)
      .then((data) => {
        if (data?.generation) {
          setActive(data.generation);
          if (data.generation.status === 'ready' || data.generation.status === 'failed') {
            window.localStorage.removeItem('abumusa:last');
          }
        }
      })
      .catch(() => window.localStorage.removeItem('abumusa:last'));
  }, []);

  /* Keep a short recent list in sync with the newest generation. */
  useEffect(() => {
    let cancelled = false;
    setLoadingHistory(true);
    api
      .generations(6)
      .then((data) => {
        if (!cancelled) setRecent(data.generations || []);
      })
      .catch(() => {
        if (!cancelled) setRecent([]);
      })
      .finally(() => {
        if (!cancelled) setLoadingHistory(false);
      });
    return () => {
      cancelled = true;
    };
  }, [active?.id, active?.status]);

  /* Poll status every 2.5 seconds while Veo is working. */
  useEffect(() => {
    if (!active || !ACTIVE_STATUSES.includes(active.status)) return undefined;
    const timer = setInterval(() => {
      api
        .generation(active.id)
        .then((data) => {
          if (data?.generation) {
            setActive(data.generation);
            if (data.generation.status === 'ready') {
              window.localStorage.removeItem('abumusa:last');
              setNotice('Your video is ready. Press play below to watch it.');
            }
            if (data.generation.status === 'failed') {
              window.localStorage.removeItem('abumusa:last');
              setError(data.generation.error || 'The video could not be generated. Please try again.');
            }
          }
          if (data?.quota) setQuota(data.quota);
        })
        .catch((err) => setError(err.message || 'Could not check the status. Please refresh.'));
    }, 2500);
    return () => clearInterval(timer);
  }, [active?.id, active?.status, setQuota]);

  async function handleSubmit(event) {
    event.preventDefault();
    if (generating) return;
    const clean = prompt.trim();
    if (clean.length < 3) {
      setError('Please describe your video in a few more words.');
      return;
    }
    setSubmitting(true);
    setError('');
    setNotice('');
    try {
      const data = await api.generate(clean, duration);
      setActive(data.generation);
      setQuota(data.quota);
      setDemo(Boolean(data.demo));
      if (data.generation?.id) window.localStorage.setItem('abumusa:last', data.generation.id);
      if (data.quota && data.quota.remaining <= 0) {
        setNotice('That was your last generation for this hour. Your limit resets within the hour.');
      }
    } catch (err) {
      setError(err.message);
      if (err.details?.quota) setQuota(err.details.quota);
    } finally {
      setSubmitting(false);
    }
  }

  function useIdea(idea) {
    setPrompt(idea);
    setError('');
  }

  const stepIndex = active ? (STEP_INDEX[active.status] ?? 0) : -1;
  const progressWidth = !active
    ? '0%'
    : active.status === 'ready' || active.status === 'failed'
      ? '100%'
      : STATUS_STEPS[Math.max(0, stepIndex)]?.width || '10%';

  return (
    <div className="page">
      <section className="hero">
        <div className="hero__copy">
          <span className="eyebrow">
            <span aria-hidden="true">●</span> Powered by Google Veo 3.1 Lite
          </span>
          <h1>
            Turn one sentence into a <em>cinematic clip</em>
          </h1>
          <p>
            Describe the scene you imagine, choose a duration, and Abumusa AI renders a real AI video for you.
            No editing skills needed — just plain words.
          </p>
          <ul className="hero__points">
            <li>4, 6 or 8 second clips</li>
            <li>3 free generations per hour</li>
            <li>Your history is saved</li>
          </ul>
          {!app?.generationConfigured && (
            <div className="alert alert--gold" style={{ marginTop: 18 }}>
              <span className="alert__icon">🔑</span>
              <div>
                <strong>Video engine not connected yet</strong>
                An administrator must add <code>GEMINI_API_KEY</code> to the server environment and restart the app.
              </div>
            </div>
          )}
        </div>

        <form className="card" onSubmit={handleSubmit}>
          <div className="card-title">
            <span>Create a video</span>
            <span>{user ? `Signed in as ${user.displayName || user.email}` : 'Guest mode'}</span>
          </div>

          <div className="field">
            <label htmlFor="prompt">Describe your video</label>
            <textarea
              id="prompt"
              className="textarea"
              value={prompt}
              maxLength={1200}
              onChange={(event) => setPrompt(event.target.value)}
              placeholder="Example: A golden eagle soaring over snow-capped mountains at sunrise, cinematic slow pan, warm gold light"
            />
            <span className={`counter${prompt.length > 1150 ? ' counter--over' : ''}`}>{prompt.length}/1200</span>
          </div>

          <div className="field">
            <label>Need inspiration?</label>
            <div className="chip-row">
              {IDEAS.map((idea) => (
                <button key={idea} type="button" className="chip" onClick={() => useIdea(idea)}>
                  {idea.length > 54 ? `${idea.slice(0, 54)}…` : idea}
                </button>
              ))}
            </div>
          </div>

          <div className="field">
            <label>Video duration</label>
            <div className="duration-grid">
              {DURATIONS.map((item) => (
                <label key={item.value} className={`duration-option${duration === item.value ? ' is-selected' : ''}`}>
                  <input
                    type="radio"
                    name="duration"
                    value={item.value}
                    checked={duration === item.value}
                    onChange={() => setDuration(item.value)}
                  />
                  <strong>{item.value}s</strong>
                  <span>{item.label}</span>
                </label>
              ))}
            </div>
          </div>

          <button className="btn btn--primary btn--block" type="submit" disabled={generating || outOfQuota}>
            {generating ? <span className="spinner" aria-hidden="true" /> : <span aria-hidden="true">▶</span>}
            {generating ? 'Generating…' : outOfQuota ? 'Hourly limit reached' : 'Generate Video'}
          </button>

          <p className="small muted" style={{ margin: '12px 0 0', textAlign: 'center' }}>
            {quota
              ? `${Math.max(0, quota.remaining)} of ${quota.limit} generations left this hour`
              : 'Checking your hourly limit…'}
          </p>
        </form>
      </section>

      {error && (
        <div className="alert alert--error">
          <span className="alert__icon">⚠</span>
          <div>
            <strong>Something went wrong</strong>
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

      <section className="card">
        <div className="card-title">
          <span>Your video</span>
          {active && (
            <span
              className={`pill pill--${
                active.status === 'ready' ? 'ready' : active.status === 'failed' ? 'error' : 'live'
              }`}
            >
              {STATUS_LABELS[active.status] || active.status}
            </span>
          )}
        </div>

        {!active && (
          <div className="video-placeholder">
            <svg viewBox="0 0 48 48" width="44" height="44" fill="none" stroke="currentColor" strokeWidth="2">
              <rect x="5" y="11" width="38" height="26" rx="5" />
              <path d="M20 19l10 5-10 5z" fill="currentColor" stroke="none" />
            </svg>
            <span>Your generated video will appear here.</span>
            <span className="small">Write a prompt above and tap Generate Video.</span>
          </div>
        )}

        {active && (
          <>
            <div className="video-frame">
              {active.status === 'ready' && active.playbackUrl ? (
                <video src={active.playbackUrl} controls playsInline preload="metadata" />
              ) : active.status === 'failed' ? (
                <div className="video-placeholder">
                  <span style={{ fontSize: 26 }}>⚠</span>
                  <strong>This video could not be created</strong>
                  <span className="small">{active.error || 'Please try again with a shorter prompt.'}</span>
                </div>
              ) : (
                <div className="video-placeholder">
                  <span className="spinner spinner--lg" />
                  <strong style={{ color: '#fff' }}>{STATUS_LABELS[active.status] || 'Working'}…</strong>
                  <span className="small">
                    Veo is building your {active.duration}s clip. This usually takes 1–3 minutes.
                  </span>
                </div>
              )}
            </div>

            <div className="progress-track" style={{ marginTop: 14 }}>
              <div className="progress-fill" style={{ width: progressWidth }} />
            </div>

            <ul className="steps">
              {STATUS_STEPS.map((step, index) => (
                <li
                  key={step.key}
                  className={`step${stepIndex === index ? ' is-active' : ''}${stepIndex > index ? ' is-done' : ''}`}
                >
                  <span className="step-dot">{stepIndex > index ? '✓' : index + 1}</span>
                  {step.label}
                </li>
              ))}
            </ul>

            <div className="meta-row">
              <span className="pill pill--muted">{active.duration}s</span>
              <span className="pill pill--muted">{active.aspectRatio || '16:9'}</span>
              {active.model && <span className="pill pill--muted">{active.model}</span>}
              {demo && <span className="pill pill--warn">Demo clip</span>}
              {active.status === 'ready' && active.playbackUrl && (
                <a className="btn btn--ghost btn--sm" href={active.playbackUrl} download={`abumusa-${active.id}.mp4`}>
                  ⬇ Download
                </a>
              )}
              {active.status === 'failed' && (
                <button className="btn btn--ghost btn--sm" type="button" onClick={() => setActive(null)}>
                  Try again
                </button>
              )}
            </div>

            <p className="prompt-echo">{active.prompt}</p>
          </>
        )}
      </section>

      <section className="card">
        <div className="card-title">
          <span>Recent videos</span>
          <Link className="link-btn" to="/history">
            View all →
          </Link>
        </div>

        {loadingHistory ? (
          <div className="row small muted">
            <span className="spinner" /> Loading your history…
          </div>
        ) : recent.length === 0 ? (
          <div className="empty-state">
            <strong>No videos yet</strong>
            <p>Your first generation will show up here, and in your full history.</p>
          </div>
        ) : (
          <div className="grid grid--3">
            {recent.slice(0, 3).map((item) => (
              <div className="video-card" key={item.id}>
                <div className="video-card__media">
                  {item.status === 'ready' && item.playbackUrl ? (
                    <video src={item.playbackUrl} preload="metadata" muted playsInline />
                  ) : (
                    <div className="media-pending small">
                      {item.status === 'failed' ? 'Failed' : 'Rendering…'}
                    </div>
                  )}
                </div>
                <div className="video-card__body">
                  <p className="video-card__prompt">{item.prompt}</p>
                  <div className="video-card__foot">
                    <span>{item.duration}s</span>
                    <span>{formatRelative(item.createdAt)}</span>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
