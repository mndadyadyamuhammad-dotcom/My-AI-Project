import express from 'express';
import { config, describeConfig } from '../lib/env.js';
import { AppError } from '../lib/errors.js';
import { getQuota } from '../lib/quota.js';
import { startGenerationJob } from '../lib/generate.js';
import { serializeGeneration } from '../lib/store.js';
import { requireUser, publicUser } from '../lib/auth.js';
import { asyncHandler, streamBuffer, streamFile } from '../lib/http.js';
import { activeModel, downloadVideo } from '../lib/veo.js';

function canAccess(req, generation) {
  if (!generation) return false;
  if (req.profile?.role === 'admin') return true;
  if (generation.userId && req.user && generation.userId === req.user.id) return true;
  return generation.ownerKey === req.ownerKey || generation.ownerKey === req.guestOwnerKey;
}

export function studioRoutes(store) {
  const router = express.Router();

  router.get('/config', (req, res) => {
    res.json({
      ...describeConfig(),
      model: activeModel(),
      database: { mode: store.mode, needsSetup: store.needsSetup }
    });
  });

  router.get(
    '/session',
    asyncHandler(async (req, res) => {
      res.json({
        user: publicUser(req),
        quota: await getQuota(store, { profile: req.profile, ownerKey: req.ownerKey }),
        app: describeConfig()
      });
    })
  );

  router.post(
    '/generate',
    asyncHandler(async (req, res) => {
      const body = req.body || {};
      const prompt = String(body.prompt ?? '').trim();
      const duration = Number(body.duration);

      if (!config.generationConfigured) {
        throw new AppError(
          'generation_not_configured',
          'Video generation is not connected yet. An administrator needs to add GEMINI_API_KEY to the server environment.',
          { status: 503 }
        );
      }
      if (prompt.length < 3) {
        throw new AppError('prompt_too_short', 'Please describe your video in a few more words.', { status: 400 });
      }
      if (prompt.length > 1200) {
        throw new AppError('prompt_too_long', 'Please keep your description under 1200 characters.', { status: 400 });
      }
      if (!config.allowedDurations.includes(duration)) {
        throw new AppError('invalid_duration', 'Choose a video duration of 4, 6 or 8 seconds.', { status: 400 });
      }
      if (req.profile?.isBlocked) {
        throw new AppError('account_blocked', 'This account has been suspended. Please contact the administrator.', {
          status: 403
        });
      }

      const quota = await getQuota(store, { profile: req.profile, ownerKey: req.ownerKey });
      if (quota.remaining <= 0) {
        throw new AppError(
          'rate_limited',
          `You have used all ${quota.limit} video generations for this hour. Your limit resets at ${new Date(
            quota.resetAt
          ).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}.`,
          { status: 429, details: { quota } }
        );
      }

      const generation = await store.createGeneration({
        userId: req.user?.id || null,
        ownerKey: req.ownerKey,
        prompt,
        duration,
        aspectRatio: config.veoAspectRatio,
        status: 'queued'
      });

      startGenerationJob(store, generation, { prompt, duration });

      res.status(201).json({
        generation: await serializeGeneration(generation, store),
        quota: await getQuota(store, { profile: req.profile, ownerKey: req.ownerKey }),
        demo: config.demoMode && !config.geminiApiKey
      });
    })
  );

  router.get(
    '/generations',
    asyncHandler(async (req, res) => {
      const limit = Math.min(100, Math.max(1, Number.parseInt(req.query.limit ?? '60', 10) || 60));
      const rows = await store.listGenerations({
        userId: req.user?.id || null,
        ownerKey: req.ownerKey,
        limit
      });
      const generations = await Promise.all(rows.map((row) => serializeGeneration(row, store)));
      res.json({ generations, quota: await getQuota(store, { profile: req.profile, ownerKey: req.ownerKey }) });
    })
  );

  router.get(
    '/generations/:id',
    asyncHandler(async (req, res) => {
      const generation = await store.getGeneration(req.params.id);
      if (!canAccess(req, generation)) {
        throw new AppError('not_found', 'That video could not be found.', { status: 404 });
      }
      res.json({
        generation: await serializeGeneration(generation, store),
        quota: await getQuota(store, { profile: req.profile, ownerKey: req.ownerKey })
      });
    })
  );

  router.delete(
    '/generations/:id',
    asyncHandler(async (req, res) => {
      const generation = await store.getGeneration(req.params.id);
      if (!canAccess(req, generation) || generation.ownerKey === req.guestOwnerKey && req.user) {
        throw new AppError('not_found', 'That video could not be found.', { status: 404 });
      }
      await store.deleteGeneration(req.params.id);
      res.json({ ok: true });
    })
  );

  router.get(
    '/media/:id',
    asyncHandler(async (req, res) => {
      const generation = await store.getGeneration(req.params.id);
      if (!canAccess(req, generation)) {
        throw new AppError('not_found', 'That video could not be found.', { status: 404 });
      }

      const filePath = store.localFilePath(generation);
      if (filePath) return streamFile(req, res, filePath);

      const buffer = await store.getVideoBuffer(generation);
      if (buffer) return streamBuffer(req, res, buffer);

      if (generation.remoteUri) {
        try {
          const remote = await downloadVideo(generation.remoteUri);
          return streamBuffer(req, res, remote);
        } catch {
          throw new AppError(
            'video_expired',
            'This video is no longer available from the provider. Please generate a new one.',
            { status: 410 }
          );
        }
      }

      throw new AppError('video_not_ready', 'This video is still being prepared.', { status: 409 });
    })
  );

  return router;
}
