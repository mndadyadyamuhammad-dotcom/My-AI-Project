import { config } from './env.js';

const HOUR_MS = 3600 * 1000;

export async function getQuota(store, { profile, ownerKey }) {
  const limit = Math.max(0, profile ? profile.hourlyLimit : config.guestHourlyLimit);
  const since = new Date(Date.now() - HOUR_MS).toISOString();
  const recent = await store.listRecentGenerations(ownerKey, since);
  const used = recent.length;
  const oldest = recent[0]?.createdAt ? new Date(recent[0].createdAt).getTime() : Date.now();
  const resetAt = new Date(oldest + HOUR_MS).toISOString();
  return {
    limit,
    used,
    remaining: Math.max(0, limit - used),
    resetAt,
    windowMinutes: 60,
    blocked: Boolean(profile?.isBlocked)
  };
}
