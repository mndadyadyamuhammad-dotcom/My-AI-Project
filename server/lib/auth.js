import crypto from 'node:crypto';
import { config } from './env.js';
import { AppError } from './errors.js';
import { sha256 } from './store.js';

const AT_COOKIE = 'ab_at';
const RT_COOKIE = 'ab_rt';
const VISITOR_COOKIE = 'ab_visitor';
const THIRTY_DAYS = 30 * 24 * 3600 * 1000;

function isSecureRequest(req) {
  return Boolean(req.secure) || req.headers['x-forwarded-proto'] === 'https';
}

function baseCookie(req) {
  return {
    httpOnly: true,
    sameSite: 'lax',
    secure: isSecureRequest(req),
    path: '/'
  };
}

export function setSessionCookies(req, res, session) {
  const options = baseCookie(req);
  res.cookie(AT_COOKIE, session.accessToken, {
    ...options,
    maxAge: Math.max(60, Number(session.expiresIn) || 3600) * 1000
  });
  if (session.refreshToken) {
    res.cookie(RT_COOKIE, session.refreshToken, { ...options, maxAge: THIRTY_DAYS });
  }
}

export function clearSessionCookies(res) {
  res.clearCookie(AT_COOKIE, { path: '/' });
  res.clearCookie(RT_COOKIE, { path: '/' });
}

export function readAccessToken(req) {
  return req.cookies?.[AT_COOKIE] || null;
}

function ensureVisitor(req, res) {
  let visitorId = req.cookies?.[VISITOR_COOKIE];
  if (!visitorId || !/^[a-f0-9-]{16,64}$/i.test(visitorId)) {
    visitorId = crypto.randomUUID();
    res.cookie(VISITOR_COOKIE, visitorId, { ...baseCookie(req), maxAge: 365 * 24 * 3600 * 1000 });
    req.cookies[VISITOR_COOKIE] = visitorId;
  }
  return visitorId;
}

/**
 * Resolves the signed-in user (if any) for every request and assigns a stable
 * owner key used for the 3-per-hour visitor limit.
 */
export function createAuthMiddleware(store) {
  return async function authMiddleware(req, res, next) {
    const visitorId = ensureVisitor(req, res);
    req.visitorId = visitorId;
    req.guestOwnerKey = `guest:${sha256(visitorId).slice(0, 32)}`;
    req.user = null;
    req.profile = null;
    req.ownerKey = req.guestOwnerKey;

    try {
      let token = readAccessToken(req);
      let user = token ? await store.verifyAccessToken(token) : null;

      if (!user && req.cookies?.[RT_COOKIE]) {
        const refreshed = await store.refreshSession(req.cookies[RT_COOKIE]);
        if (refreshed?.accessToken) {
          setSessionCookies(req, res, refreshed);
          user = refreshed.user || (await store.verifyAccessToken(refreshed.accessToken));
        } else {
          res.clearCookie(RT_COOKIE, { path: '/' });
        }
      }

      if (user) {
        req.user = user;
        req.profile = await store.upsertProfile({
          id: user.id,
          email: user.email,
          displayName: user.displayName
        });
        req.ownerKey = `user:${user.id}`;
      }
    } catch (error) {
      console.error('[auth] session resolution failed:', error.message);
    }

    next();
  };
}

export function requireUser(req) {
  if (!req.user) {
    throw new AppError('auth_required', 'Please sign in to continue.', { status: 401 });
  }
  return req.user;
}

export function requireAdmin(req) {
  requireUser(req);
  if (req.profile?.role !== 'admin') {
    throw new AppError('forbidden', 'Administrator access is required for this page.', { status: 403 });
  }
  return req.profile;
}

export function publicUser(req) {
  if (!req.user) return null;
  return {
    id: req.user.id,
    email: req.user.email,
    displayName: req.profile?.displayName || req.user.displayName || req.user.email,
    role: req.profile?.role || 'user',
    hourlyLimit: req.profile?.hourlyLimit ?? config.defaultHourlyLimit,
    isBlocked: Boolean(req.profile?.isBlocked),
    createdAt: req.profile?.createdAt || null
  };
}

export { AT_COOKIE, RT_COOKIE };
