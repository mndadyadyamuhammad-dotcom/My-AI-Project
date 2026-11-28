import express from 'express';
import { config, describeConfig } from '../lib/env.js';
import { AppError } from '../lib/errors.js';
import { getQuota } from '../lib/quota.js';
import { publicUser, requireUser, setSessionCookies, clearSessionCookies, readAccessToken } from '../lib/auth.js';
import { asyncHandler } from '../lib/http.js';

export function authRoutes(store) {
  const router = express.Router();

  async function payload(req, profile) {
    return {
      user: profile
        ? {
            id: profile.id,
            email: profile.email,
            displayName: profile.displayName,
            role: profile.role,
            hourlyLimit: profile.hourlyLimit,
            isBlocked: profile.isBlocked,
            createdAt: profile.createdAt
          }
        : null,
      quota: await getQuota(store, {
        profile,
        ownerKey: profile ? `user:${profile.id}` : req.guestOwnerKey
      }),
      app: describeConfig()
    };
  }

  router.get(
    '/me',
    asyncHandler(async (req, res) => {
      res.json(await payload(req, req.profile));
    })
  );

  router.post(
    '/signup',
    asyncHandler(async (req, res) => {
      const { email, password, displayName } = req.body || {};
      if (!config.supabaseMode) {
        const result = await store.createAccount({ email, password, displayName });
        setSessionCookies(req, res, result.session);
        if (result.session?.accessToken && store.claimGuestGenerations) {
          await store.claimGuestGenerations(req.guestOwnerKey, result.user.id);
        }
        const profile = await store.getProfile(result.user.id);
        return res.status(201).json(await payload(req, profile));
      }
      const result = await store.createAccount({ email, password, displayName });
      setSessionCookies(req, res, result.session);
      await store.claimGuestGenerations(req.guestOwnerKey, result.user.id);
      const profile = await store.getProfile(result.user.id);
      return res.status(201).json(await payload(req, profile));
    })
  );

  router.post(
    '/login',
    asyncHandler(async (req, res) => {
      const { email, password } = req.body || {};
      if (!email || !password) {
        throw new AppError('missing_credentials', 'Enter your email and password to sign in.', { status: 400 });
      }
      const result = await store.signInWithPassword({ email, password });
      setSessionCookies(req, res, result.session);
      await store.claimGuestGenerations(req.guestOwnerKey, result.user.id);
      const profile = await store.getProfile(result.user.id);
      return res.json(await payload(req, profile));
    })
  );

  router.post(
    '/logout',
    asyncHandler(async (req, res) => {
      const token = readAccessToken(req);
      if (token) await store.destroySession(token);
      clearSessionCookies(res);
      res.json({ ok: true, user: null });
    })
  );

  router.patch(
    '/profile',
    asyncHandler(async (req, res) => {
      const user = requireUser(req);
      const displayName = String(req.body?.displayName ?? '').trim();
      if (displayName.length < 2 || displayName.length > 48) {
        throw new AppError('invalid_name', 'Your name should be between 2 and 48 characters.', { status: 400 });
      }
      const updated = await store.updateProfile(user.id, { displayName });
      req.profile = updated;
      res.json(await payload(req, updated));
    })
  );

  router.get(
    '/quota',
    asyncHandler(async (req, res) => {
      res.json({ quota: await getQuota(store, { profile: req.profile, ownerKey: req.ownerKey }) });
    })
  );

  return router;
}
