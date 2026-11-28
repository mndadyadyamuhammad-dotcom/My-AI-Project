import { Link, NavLink, Route, Routes, useLocation } from 'react-router-dom';
import { SessionProvider, useSession } from './session.jsx';
import Studio from './pages/Studio.jsx';
import History from './pages/History.jsx';
import Profile from './pages/Profile.jsx';
import Admin from './pages/Admin.jsx';
import AuthPage from './pages/AuthPage.jsx';

function Brand() {
  return (
    <Link to="/" className="brand" aria-label="Abumusa AI home">
      <span className="brand-mark" aria-hidden="true">
        <svg viewBox="0 0 32 32" width="26" height="26">
          <path d="M11 7v18l13-9z" fill="#f8d47a" />
        </svg>
      </span>
      <span className="brand-text">
        <strong>Abumusa</strong>
        <span>AI Studio</span>
      </span>
    </Link>
  );
}

function QuotaChip() {
  const { quota, user } = useSession();
  if (!quota) return null;
  const remaining = Math.max(0, quota.remaining);
  const low = remaining <= 1;
  return (
    <div className={`quota-chip${low ? ' quota-chip--low' : ''}`} title="Video generations left this hour">
      <span className="quota-dot" aria-hidden="true" />
      <span>
        <strong>{remaining}</strong> of {quota.limit} left {user ? '' : 'as guest'}
      </span>
    </div>
  );
}

function Header() {
  const { user, loading, isAdmin } = useSession();
  const location = useLocation();
  const links = [
    { to: '/', label: 'Studio', end: true },
    { to: '/history', label: 'History' },
    { to: '/profile', label: 'Profile' },
    ...(isAdmin ? [{ to: '/admin', label: 'Admin' }] : [])
  ];

  return (
    <header className="site-header">
      <div className="site-header__inner">
        <Brand />
        <nav className="nav" aria-label="Main navigation">
          {links.map((link) => (
            <NavLink
              key={link.to}
              to={link.to}
              end={link.end}
              className={({ isActive }) => `nav-link${isActive ? ' is-active' : ''}`}
            >
              {link.label}
            </NavLink>
          ))}
        </nav>
        <div className="header-actions">
          <QuotaChip />
          {loading ? (
            <span className="header-skeleton" aria-hidden="true" />
          ) : user ? (
            <Link to="/profile" className="avatar" title={user.email}>
              {(user.displayName || user.email || 'A').slice(0, 1).toUpperCase()}
            </Link>
          ) : (
            <Link to="/signin" state={{ from: location.pathname }} className="btn btn--gold btn--sm">
              Sign in
            </Link>
          )}
        </div>
      </div>
    </header>
  );
}

function Footer() {
  const { app } = useSession();
  return (
    <footer className="site-footer">
      <div className="site-footer__inner">
        <div>
          <strong>Abumusa AI</strong>
          <p>Text-to-video studio powered by Google Veo 3.1 Lite.</p>
        </div>
        <div className="site-footer__meta">
          <span className={`pill pill--${app?.generationConfigured ? 'ready' : 'warn'}`}>
            {app?.generationConfigured ? 'Video engine connected' : 'Video engine not configured'}
          </span>
          <span className={`pill pill--${app?.authMode === 'supabase' ? 'ready' : 'muted'}`}>
            {app?.authMode === 'supabase' ? 'Supabase connected' : 'Local accounts'}
          </span>
        </div>
      </div>
    </footer>
  );
}

function AppRoutes() {
  return (
    <Routes>
      <Route path="/" element={<Studio />} />
      <Route path="/history" element={<History />} />
      <Route path="/profile" element={<Profile />} />
      <Route path="/admin" element={<Admin />} />
      <Route path="/signin" element={<AuthPage />} />
      <Route path="*" element={<Studio />} />
    </Routes>
  );
}

export default function App() {
  return (
    <SessionProvider>
      <div className="app-shell">
        <Header />
        <main className="app-main">
          <AppRoutes />
        </main>
        <Footer />
      </div>
    </SessionProvider>
  );
}
