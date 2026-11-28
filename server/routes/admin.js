import express from 'express';
import { config } from '../lib/env.js';
import { AppError } from '../lib/errors.js';
import { requireAdmin } from '../lib/auth.js';
import { asyncHandler } from '../lib/http.js';
import { activeModel } from '../lib/veo.js';

export function adminRoutes(store) {
  const router = express.Router();

  router.get(
    '/overview',
    asyncHandler(async (req, res) => {
      requireAdmin(req);
      const now = Date.now();
      const sinceHour = new Date(now - 3600 * 1000).toISOString();
      const since24h = new Date(now - 24 * 3600 * 1000).toISOString();

      const profiles = await store.listProfiles();
      const recent = await store.listGenerationsSince(since24h);

      const usageByUser = new Map();
      let guestLast24h = 0;
      for (const row of recent) {
        if (!row.userId) {
          guestLast24h += 1;
          continue;
        }
        const bucket = usageByUser.get(row.userId) || { lastHour: 0, last24h: 0 };
        bucket.last24h += 1;
        if (row.createdAt >= sinceHour) bucket.lastHour += 1;
        usageByUser.set(row.userId, bucket);
      }

      const users = await Promise.all(
        profiles.map(async (profile) => {
          const usage = usageByUser.get(profile.id) || { lastHour: 0, last24h: 0 };
          return {
            ...profile,
            totalVideos: await store.countGenerationsForUser(profile.id),
            lastHour: usage.lastHour,
            last24h: usage.last24h
          };
        })
      );

      const emailById = new Map(profiles.map((profile) => [profile.id, profile.email]));
      const activity = recent.slice(0, 40).map((row) => ({
        id: row.id,
        prompt: row.prompt,
        duration: row.duration,
        status: row.status,
        model: row.model,
        createdAt: row.createdAt,
        owner: row.userId ? emailById.get(row.userId) || 'Deleted account' : 'Guest visitor'
      }));

      res.json({
        stats: {
          users: profiles.length,
          admins: profiles.filter((profile) => profile.role === 'admin').length,
          blocked: profiles.filter((profile) => profile.isBlocked).length,
          videosLastHour: recent.filter((row) => row.createdAt >= sinceHour).length,
          videosLast24h: recent.length,
          guestLast24h,
          totalVideos: users.reduce((sum, user) => sum + user.totalVideos, 0)
        },
        users,
        activity,
        settings: {
          model: activeModel(),
          generationConfigured: config.generationConfigured,
          demoMode: config.demoMode && !config.geminiApiKey,
          defaultHourlyLimit: config.defaultHourlyLimit,
          guestHourlyLimit: config.guestHourlyLimit,
          storage: store.mode,
          bucket: store.mode === 'supabase' ? config.storageBucket : 'local disk'
        }
      });
    })
  );

  router.patch(
    '/users/:id',
    asyncHandler(async (req, res) => {
      const admin = requireAdmin(req);
      const targetId = req.params.id;
      const body = req.body || {};
      const patch = {};

      if (body.hourlyLimit !== undefined) {
        const limit = Number(body.hourlyLimit);
        if (!Number.isInteger(limit) || limit < 0 || limit > 100) {
          throw new AppError('invalid_limit', 'Hourly limit must be a whole number between 0 and 100.', {
            status: 400
          });
        }
        patch.hourlyLimit = limit;
      }
      if (body.role !== undefined) {
        if (!['user', 'admin'].includes(body.role)) {
          throw new AppError('invalid_role', 'Role must be either user or admin.', { status: 400 });
        }
        if (targetId === admin.id && body.role !== 'admin') {
          throw new AppError('cannot_demote_self', 'You cannot remove your own administrator access.', {
            status: 400
          });
        }
        patch.role = body.role;
      }
      if (body.isBlocked !== undefined) {
        if (typeof body.isBlocked !== 'boolean') {
          throw new AppError('invalid_block_state', 'Blocked must be true or false.', { status: 400 });
        }
        if (targetId === admin.id && body.isBlocked) {
          throw new AppError('cannot_block_self', 'You cannot suspend your own account.', { status: 400 });
        }
        patch.isBlocked = body.isBlocked;
      }
      if (Object.keys(patch).length === 0) {
        throw new AppError('nothing_to_update', 'No changes were provided.', { status: 400 });
      }

      const updated = await store.updateProfile(targetId, patch);
      res.json({ user: updated });
    })
  );

  return router;
}
