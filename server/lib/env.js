import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import 'dotenv/config';

function firstEnv(...names) {
  for (const name of names) {
    const value = process.env[name];
    if (value && String(value).trim()) return String(value).trim();
  }
  return '';
}

function intEnv(name, fallback) {
  const parsed = Number.parseInt(process.env[name] ?? '', 10);
  return Number.isFinite(parsed) ? parsed : fallback;
}

const dataDir = path.resolve(process.env.DATA_DIR || path.join(process.cwd(), 'data'));
fs.mkdirSync(dataDir, { recursive: true });
fs.mkdirSync(path.join(dataDir, 'videos'), { recursive: true });

function loadSessionSecret() {
  if (process.env.SESSION_SECRET && process.env.SESSION_SECRET.length >= 16) {
    return process.env.SESSION_SECRET;
  }
  const secretFile = path.join(dataDir, '.session-secret');
  try {
    const existing = fs.readFileSync(secretFile, 'utf8').trim();
    if (existing.length >= 32) return existing;
  } catch {
    /* first boot */
  }
  const generated = crypto.randomBytes(48).toString('hex');
  try {
    fs.writeFileSync(secretFile, generated, { mode: 0o600 });
  } catch {
    /* read-only filesystem: fall back to an in-memory secret */
  }
  return generated;
}

const supabaseUrl = firstEnv('SUPABASE_URL', 'NEXT_PUBLIC_SUPABASE_URL', 'VITE_SUPABASE_URL').replace(/\/+$/, '');
const supabaseAnonKey = firstEnv(
  'SUPABASE_ANON_KEY',
  'SUPABASE_PUBLISHABLE_KEY',
  'NEXT_PUBLIC_SUPABASE_ANON_KEY',
  'VITE_SUPABASE_ANON_KEY'
);
const supabaseServiceKey = firstEnv('SUPABASE_SERVICE_ROLE_KEY', 'SUPABASE_SECRET_KEY', 'SUPABASE_SERVICE_KEY');

const geminiApiKey = firstEnv('GEMINI_API_KEY', 'GOOGLE_API_KEY', 'GOOGLE_GEMINI_API_KEY');
const demoMode = process.env.VEO_DEMO_MODE === 'true';

export const config = {
  port: intEnv('PORT', 3000),
  nodeEnv: process.env.NODE_ENV || 'development',
  dataDir,
  videosDir: path.join(dataDir, 'videos'),
  sessionSecret: loadSessionSecret(),
  adminEmails: (process.env.ADMIN_EMAILS || '')
    .split(',')
    .map((value) => value.trim().toLowerCase())
    .filter(Boolean),
  defaultHourlyLimit: Math.max(1, intEnv('DEFAULT_HOURLY_LIMIT', 3)),
  guestHourlyLimit: Math.max(1, intEnv('GUEST_HOURLY_LIMIT', 3)),
  geminiApiKey,
  demoMode,
  // Veo 3.1 "Lite" is served by the fast tier of the Veo 3.1 family.
  veoModel: firstEnv('VEO_MODEL', 'VEO_MODEL_NAME') || 'veo-3.1-fast-generate-preview',
  veoAspectRatio: firstEnv('VEO_ASPECT_RATIO') || '16:9',
  pollIntervalMs: Math.max(2000, intEnv('VEO_POLL_INTERVAL_MS', 5000)),
  generationTimeoutMs: Math.max(60000, intEnv('VEO_TIMEOUT_MS', 360000)),
  supabaseUrl,
  supabaseAnonKey,
  supabaseServiceKey,
  supabaseMode: Boolean(supabaseUrl && supabaseServiceKey),
  storageBucket: firstEnv('SUPABASE_STORAGE_BUCKET') || 'abumusa-videos',
  allowedDurations: [4, 6, 8]
};

config.generationConfigured = Boolean(config.geminiApiKey || config.demoMode);

export function describeConfig() {
  return {
    authMode: config.supabaseMode ? 'supabase' : 'local',
    generationConfigured: config.generationConfigured,
    demoMode: config.demoMode,
    model: config.veoModel,
    durations: config.allowedDurations,
    limits: {
      guest: config.guestHourlyLimit,
      user: config.defaultHourlyLimit
    },
    supabaseConfigured: config.supabaseMode,
    warnings: [
      !config.supabaseMode
        ? 'Supabase is not connected yet, so Abumusa AI is storing accounts and videos on this server. Add SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY to switch to Supabase.'
        : null,
      !config.geminiApiKey
        ? 'GEMINI_API_KEY is not set. Video generation needs a Google Gemini API key with Veo access.'
        : null
    ].filter(Boolean)
  };
}
