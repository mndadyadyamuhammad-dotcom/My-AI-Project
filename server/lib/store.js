import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import { config } from './env.js';
import { AppError } from './errors.js';

export const newId = () => crypto.randomUUID();
const nowIso = () => new Date().toISOString();
export const sha256 = (value) => crypto.createHash('sha256').update(String(value)).digest('hex');

function hashPassword(password, salt = crypto.randomBytes(16).toString('hex')) {
  return { salt, hash: crypto.scryptSync(password, salt, 64).toString('hex') };
}

function checkPassword(password, salt, hash) {
  try {
    const derived = crypto.scryptSync(password, salt, 64).toString('hex');
    return crypto.timingSafeEqual(Buffer.from(derived, 'hex'), Buffer.from(hash, 'hex'));
  } catch {
    return false;
  }
}

export function normalizeEmail(email) {
  return String(email || '').trim().toLowerCase();
}

export function validateCredentials(email, password) {
  const normalized = normalizeEmail(email);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(normalized)) {
    throw new AppError('invalid_email', 'Please enter a valid email address.', { status: 400 });
  }
  if (typeof password !== 'string' || password.length < 8) {
    throw new AppError('weak_password', 'Your password must be at least 8 characters long.', { status: 400 });
  }
  if (password.length > 200) {
    throw new AppError('invalid_password', 'That password is too long.', { status: 400 });
  }
  return normalized;
}

function profileFromRow(row) {
  if (!row) return null;
  return {
    id: row.id,
    email: row.email,
    displayName: row.display_name || (row.email ? row.email.split('@')[0] : 'Creator'),
    role: row.role === 'admin' ? 'admin' : 'user',
    hourlyLimit: Number.isFinite(row.hourly_limit) ? row.hourly_limit : config.defaultHourlyLimit,
    isBlocked: Boolean(row.is_blocked),
    createdAt: row.created_at
  };
}

function generationFromRow(row) {
  if (!row) return null;
  return {
    id: row.id,
    userId: row.user_id || null,
    ownerKey: row.owner_key,
    prompt: row.prompt,
    duration: Number(row.duration),
    aspectRatio: row.aspect_ratio || config.veoAspectRatio,
    status: row.status,
    model: row.model || null,
    operation: row.operation || null,
    videoPath: row.video_path || null,
    remoteUri: row.remote_uri || null,
    error: row.error || null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    completedAt: row.completed_at || null
  };
}

/* ------------------------------------------------------------------ *
 * Local store: keeps the studio fully working before Supabase keys
 * are added. Same interface as the Supabase store.
 * ------------------------------------------------------------------ */
class LocalStore {
  mode = 'local';
  needsSetup = false;

  constructor() {
    this.file = path.join(config.dataDir, 'db.json');
    this.db = { users: [], sessions: [], generations: [] };
    this.writeChain = Promise.resolve();
  }

  async init() {
    try {
      const raw = await fsp.readFile(this.file, 'utf8');
      const parsed = JSON.parse(raw);
      this.db = {
        users: Array.isArray(parsed.users) ? parsed.users : [],
        sessions: Array.isArray(parsed.sessions) ? parsed.sessions : [],
        generations: Array.isArray(parsed.generations) ? parsed.generations : []
      };
    } catch {
      await this.persist();
    }
  }

  persist() {
    const snapshot = JSON.stringify(this.db);
    this.writeChain = this.writeChain
      .then(async () => {
        const tmp = `${this.file}.tmp`;
        await fsp.writeFile(tmp, snapshot);
        await fsp.rename(tmp, this.file);
      })
      .catch((error) => console.error('[store] could not persist local data:', error.message));
    return this.writeChain;
  }

  toProfile(user) {
    if (!user) return null;
    return {
      id: user.id,
      email: user.email,
      displayName: user.displayName,
      role: user.role,
      hourlyLimit: user.hourlyLimit,
      isBlocked: user.isBlocked,
      createdAt: user.createdAt
    };
  }

  async countProfiles() {
    return this.db.users.length;
  }

  async getProfile(id) {
    return this.toProfile(this.db.users.find((user) => user.id === id));
  }

  async upsertProfile({ id, email, displayName }) {
    const existing = this.db.users.find((user) => user.id === id);
    if (existing) {
      if (email && existing.email !== email) {
        existing.email = normalizeEmail(email);
        await this.persist();
      }
      return this.toProfile(existing);
    }
    const isFirstUser = this.db.users.length === 0;
    const isAdminEmail = config.adminEmails.includes(normalizeEmail(email));
    const user = {
      id,
      email: normalizeEmail(email),
      passwordSalt: null,
      passwordHash: null,
      displayName: displayName || (email ? String(email).split('@')[0] : 'Creator'),
      role: isFirstUser || isAdminEmail ? 'admin' : 'user',
      hourlyLimit: config.defaultHourlyLimit,
      isBlocked: false,
      createdAt: nowIso()
    };
    this.db.users.push(user);
    await this.persist();
    return this.toProfile(user);
  }

  async updateProfile(id, patch) {
    const user = this.db.users.find((entry) => entry.id === id);
    if (!user) throw new AppError('user_not_found', 'That account no longer exists.', { status: 404 });
    if (patch.displayName !== undefined) user.displayName = patch.displayName;
    if (patch.hourlyLimit !== undefined) user.hourlyLimit = patch.hourlyLimit;
    if (patch.role !== undefined) user.role = patch.role;
    if (patch.isBlocked !== undefined) user.isBlocked = patch.isBlocked;
    await this.persist();
    return this.toProfile(user);
  }

  async listProfiles() {
    return this.db.users
      .map((user) => this.toProfile(user))
      .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
  }

  async createAccount({ email, password, displayName }) {
    const normalized = validateCredentials(email, password);
    if (this.db.users.some((user) => user.email === normalized)) {
      throw new AppError('email_taken', 'An account with this email already exists. Try signing in instead.', {
        status: 409
      });
    }
    const { salt, hash } = hashPassword(password);
    const id = newId();
    const isFirstUser = this.db.users.length === 0;
    const isAdminEmail = config.adminEmails.includes(normalized);
    const user = {
      id,
      email: normalized,
      passwordSalt: salt,
      passwordHash: hash,
      displayName: (displayName || '').trim() || normalized.split('@')[0],
      role: isFirstUser || isAdminEmail ? 'admin' : 'user',
      hourlyLimit: config.defaultHourlyLimit,
      isBlocked: false,
      createdAt: nowIso()
    };
    this.db.users.push(user);
    await this.persist();
    return { user: this.toProfile(user), session: await this.createSession(user.id) };
  }

  async signInWithPassword({ email, password }) {
    const normalized = normalizeEmail(email);
    const user = this.db.users.find((entry) => entry.email === normalized);
    if (!user || !user.passwordHash || !checkPassword(password, user.passwordSalt, user.passwordHash)) {
      throw new AppError('invalid_credentials', 'That email and password combination does not match an account.', {
        status: 401
      });
    }
    if (user.isBlocked) {
      throw new AppError('account_blocked', 'This account has been suspended. Please contact the administrator.', {
        status: 403
      });
    }
    return { user: this.toProfile(user), session: await this.createSession(user.id) };
  }

  async createSession(userId) {
    const token = crypto.randomBytes(32).toString('hex');
    const expiresAt = new Date(Date.now() + 30 * 24 * 3600 * 1000).toISOString();
    this.db.sessions = this.db.sessions.filter((session) => new Date(session.expiresAt) > new Date());
    this.db.sessions.push({ tokenHash: sha256(token), userId, expiresAt });
    await this.persist();
    return { accessToken: token, refreshToken: null, expiresIn: 30 * 24 * 3600 };
  }

  async verifyAccessToken(token) {
    if (!token) return null;
    const tokenHash = sha256(token);
    const session = this.db.sessions.find((entry) => entry.tokenHash === tokenHash);
    if (!session) return null;
    if (new Date(session.expiresAt) < new Date()) return null;
    const user = this.db.users.find((entry) => entry.id === session.userId);
    if (!user) return null;
    // Blocked accounts keep a resolvable session so every write returns a clear
    // "account suspended" error instead of silently falling back to guest access.
    return { id: user.id, email: user.email, displayName: user.displayName };
  }

  async refreshSession() {
    return null;
  }

  async destroySession(token) {
    if (!token) return;
    const tokenHash = sha256(token);
    this.db.sessions = this.db.sessions.filter((entry) => entry.tokenHash !== tokenHash);
    await this.persist();
  }

  async createGeneration(input) {
    const generation = {
      id: input.id || newId(),
      userId: input.userId || null,
      ownerKey: input.ownerKey,
      prompt: input.prompt,
      duration: input.duration,
      aspectRatio: input.aspectRatio || config.veoAspectRatio,
      status: input.status || 'queued',
      model: null,
      operation: null,
      videoPath: null,
      remoteUri: null,
      error: null,
      createdAt: nowIso(),
      updatedAt: nowIso(),
      completedAt: null
    };
    this.db.generations.unshift(generation);
    await this.persist();
    return { ...generation };
  }

  async updateGeneration(id, patch) {
    const generation = this.db.generations.find((entry) => entry.id === id);
    if (!generation) return null;
    Object.assign(generation, patch, { updatedAt: nowIso() });
    await this.persist();
    return { ...generation };
  }

  async getGeneration(id) {
    const generation = this.db.generations.find((entry) => entry.id === id);
    return generation ? { ...generation } : null;
  }

  async listGenerations({ userId, ownerKey, limit = 60 }) {
    return this.db.generations
      .filter((entry) => (userId ? entry.userId === userId : entry.ownerKey === ownerKey))
      .slice(0, limit)
      .map((entry) => ({ ...entry }));
  }

  async listRecentGenerations(ownerKey, sinceIso) {
    return this.db.generations
      .filter((entry) => entry.ownerKey === ownerKey && entry.createdAt >= sinceIso)
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
      .map((entry) => ({ ...entry }));
  }

  async listGenerationsSince(sinceIso) {
    return this.db.generations
      .filter((entry) => entry.createdAt >= sinceIso)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map((entry) => ({ ...entry }));
  }

  async claimGuestGenerations(guestOwnerKey, userId) {
    let claimed = 0;
    for (const generation of this.db.generations) {
      if (generation.ownerKey === guestOwnerKey && !generation.userId) {
        generation.userId = userId;
        generation.ownerKey = `user:${userId}`;
        claimed += 1;
      }
    }
    if (claimed) await this.persist();
    return claimed;
  }

  async countGenerationsForUser(userId) {
    return this.db.generations.filter((entry) => entry.userId === userId).length;
  }

  async deleteGeneration(id) {
    const generation = this.db.generations.find((entry) => entry.id === id);
    if (!generation) return false;
    this.db.generations = this.db.generations.filter((entry) => entry.id !== id);
    if (generation.videoPath) {
      await fsp.rm(path.join(config.videosDir, generation.videoPath), { force: true }).catch(() => {});
    }
    await this.persist();
    return true;
  }

  async saveVideo(id, buffer) {
    const filename = `${id}.mp4`;
    await fsp.writeFile(path.join(config.videosDir, filename), buffer);
    return { path: filename };
  }

  localFilePath(generation) {
    if (!generation.videoPath) return null;
    const resolved = path.join(config.videosDir, path.basename(generation.videoPath));
    return fs.existsSync(resolved) ? resolved : null;
  }

  async playbackUrl(generation) {
    if (generation.videoPath || generation.remoteUri) return `/api/media/${generation.id}`;
    return null;
  }
}

/* ------------------------------------------------------------------ *
 * Supabase store: authentication, database and storage.
 * ------------------------------------------------------------------ */
class SupabaseStore {
  mode = 'supabase';
  needsSetup = false;

  constructor() {
    this.client = createClient(config.supabaseUrl, config.supabaseServiceKey, {
      auth: { persistSession: false, autoRefreshToken: false }
    });
    this.authClient = createClient(config.supabaseUrl, config.supabaseAnonKey || config.supabaseServiceKey, {
      auth: { persistSession: false, autoRefreshToken: false }
    });
    this.bucketReady = false;
    this.signedUrlCache = new Map();
  }

  async init() {
    const { error } = await this.client.from('profiles').select('id').limit(1);
    if (error) {
      this.needsSetup = true;
      console.warn('[store] Supabase schema not ready:', error.message);
      return;
    }
    try {
      const { error: bucketError } = await this.client.storage.createBucket(config.storageBucket, { public: false });
      if (bucketError && !/already exists|duplicate/i.test(bucketError.message)) {
        console.warn('[store] storage bucket unavailable:', bucketError.message);
      } else {
        this.bucketReady = true;
      }
    } catch (error) {
      console.warn('[store] storage setup skipped:', error.message);
    }
  }

  async countProfiles() {
    const { count } = await this.client.from('profiles').select('id', { count: 'exact', head: true });
    return count || 0;
  }

  async getProfile(id) {
    const { data, error } = await this.client.from('profiles').select('*').eq('id', id).maybeSingle();
    if (error) return null;
    return profileFromRow(data);
  }

  async upsertProfile({ id, email, displayName }) {
    const existing = await this.getProfile(id);
    if (existing) {
      if (email && existing.email !== normalizeEmail(email)) {
        await this.client.from('profiles').update({ email: normalizeEmail(email) }).eq('id', id);
      }
      return existing;
    }
    const isFirstUser = (await this.countProfiles()) === 0;
    const isAdminEmail = config.adminEmails.includes(normalizeEmail(email));
    const { data, error } = await this.client
      .from('profiles')
      .upsert(
        {
          id,
          email: normalizeEmail(email),
          display_name: (displayName || '').trim() || String(email || '').split('@')[0] || 'Creator',
          role: isFirstUser || isAdminEmail ? 'admin' : 'user',
          hourly_limit: config.defaultHourlyLimit,
          is_blocked: false
        },
        { onConflict: 'id' }
      )
      .select('*')
      .single();
    if (error) {
      console.error('[store] profile upsert failed:', error.message);
      return {
        id,
        email: normalizeEmail(email),
        displayName: displayName || 'Creator',
        role: 'user',
        hourlyLimit: config.defaultHourlyLimit,
        isBlocked: false,
        createdAt: nowIso()
      };
    }
    return profileFromRow(data);
  }

  async updateProfile(id, patch) {
    const payload = {};
    if (patch.displayName !== undefined) payload.display_name = patch.displayName;
    if (patch.hourlyLimit !== undefined) payload.hourly_limit = patch.hourlyLimit;
    if (patch.role !== undefined) payload.role = patch.role;
    if (patch.isBlocked !== undefined) payload.is_blocked = patch.isBlocked;
    const { data, error } = await this.client.from('profiles').update(payload).eq('id', id).select('*').single();
    if (error) throw new AppError('profile_update_failed', 'The account could not be updated.', { status: 400 });
    return profileFromRow(data);
  }

  async listProfiles() {
    const { data, error } = await this.client
      .from('profiles')
      .select('*')
      .order('created_at', { ascending: false })
      .limit(500);
    if (error) return [];
    return (data || []).map(profileFromRow);
  }

  async createAccount({ email, password, displayName }) {
    const normalized = validateCredentials(email, password);
    const { data, error } = await this.client.auth.admin.createUser({
      email: normalized,
      password,
      email_confirm: true,
      user_metadata: { display_name: (displayName || '').trim() || normalized.split('@')[0] }
    });
    if (error) {
      const taken = /already|exists|registered/i.test(error.message);
      throw new AppError(
        taken ? 'email_taken' : 'signup_failed',
        taken
          ? 'An account with this email already exists. Try signing in instead.'
          : `Sign-up failed: ${error.message}`,
        { status: taken ? 409 : 400 }
      );
    }
    const profile = await this.upsertProfile({
      id: data.user.id,
      email: normalized,
      displayName: (displayName || '').trim() || normalized.split('@')[0]
    });
    const session = await this.signInWithPassword({ email: normalized, password });
    return { user: profile, session: session.session };
  }

  async signInWithPassword({ email, password }) {
    const normalized = normalizeEmail(email);
    const { data, error } = await this.authClient.auth.signInWithPassword({ email: normalized, password });
    if (error || !data?.session) {
      throw new AppError(
        'invalid_credentials',
        /confirm/i.test(error?.message || '')
          ? 'Please confirm your email address before signing in.'
          : 'That email and password combination does not match an account.',
        { status: 401 }
      );
    }
    const profile = await this.upsertProfile({
      id: data.user.id,
      email: data.user.email,
      displayName: data.user.user_metadata?.display_name
    });
    if (profile.isBlocked) {
      throw new AppError('account_blocked', 'This account has been suspended. Please contact the administrator.', {
        status: 403
      });
    }
    return {
      user: profile,
      session: {
        accessToken: data.session.access_token,
        refreshToken: data.session.refresh_token,
        expiresIn: data.session.expires_in || 3600
      }
    };
  }

  async verifyAccessToken(token) {
    if (!token) return null;
    const { data, error } = await this.authClient.auth.getUser(token);
    if (error || !data?.user) return null;
    return {
      id: data.user.id,
      email: data.user.email,
      displayName: data.user.user_metadata?.display_name
    };
  }

  async refreshSession(refreshToken) {
    if (!refreshToken) return null;
    const { data, error } = await this.authClient.auth.refreshSession({ refresh_token: refreshToken });
    if (error || !data?.session) return null;
    return {
      accessToken: data.session.access_token,
      refreshToken: data.session.refresh_token,
      expiresIn: data.session.expires_in || 3600,
      user: {
        id: data.session.user.id,
        email: data.session.user.email,
        displayName: data.session.user.user_metadata?.display_name
      }
    };
  }

  async destroySession(accessToken) {
    if (!accessToken) return;
    try {
      await this.authClient.auth.admin.signOut(accessToken);
    } catch {
      /* best effort */
    }
  }

  async createGeneration(input) {
    const row = {
      id: input.id || newId(),
      user_id: input.userId || null,
      owner_key: input.ownerKey,
      prompt: input.prompt,
      duration: input.duration,
      aspect_ratio: input.aspectRatio || config.veoAspectRatio,
      status: input.status || 'queued',
      model: null,
      operation: null,
      video_path: null,
      remote_uri: null,
      error: null,
      created_at: nowIso(),
      updated_at: nowIso(),
      completed_at: null
    };
    const { data, error } = await this.client.from('generations').insert(row).select('*').single();
    if (error) throw new AppError('generation_save_failed', `Could not start the job: ${error.message}`, { status: 500 });
    return generationFromRow(data);
  }

  async updateGeneration(id, patch) {
    const payload = { updated_at: nowIso() };
    if (patch.status !== undefined) payload.status = patch.status;
    if (patch.model !== undefined) payload.model = patch.model;
    if (patch.operation !== undefined) payload.operation = patch.operation;
    if (patch.videoPath !== undefined) payload.video_path = patch.videoPath;
    if (patch.remoteUri !== undefined) payload.remote_uri = patch.remoteUri;
    if (patch.error !== undefined) payload.error = patch.error;
    if (patch.completedAt !== undefined) payload.completed_at = patch.completedAt;
    const { data, error } = await this.client.from('generations').update(payload).eq('id', id).select('*').single();
    if (error) {
      console.error('[store] generation update failed:', error.message);
      return null;
    }
    return generationFromRow(data);
  }

  async getGeneration(id) {
    const { data, error } = await this.client.from('generations').select('*').eq('id', id).maybeSingle();
    if (error) return null;
    return generationFromRow(data);
  }

  async listGenerations({ userId, ownerKey, limit = 60 }) {
    let query = this.client.from('generations').select('*').order('created_at', { ascending: false }).limit(limit);
    query = userId ? query.eq('user_id', userId) : query.eq('owner_key', ownerKey);
    const { data, error } = await query;
    if (error) return [];
    return (data || []).map(generationFromRow);
  }

  async listRecentGenerations(ownerKey, sinceIso) {
    const { data, error } = await this.client
      .from('generations')
      .select('*')
      .eq('owner_key', ownerKey)
      .gte('created_at', sinceIso)
      .order('created_at', { ascending: true })
      .limit(100);
    if (error) return [];
    return (data || []).map(generationFromRow);
  }

  async listGenerationsSince(sinceIso) {
    const { data, error } = await this.client
      .from('generations')
      .select('*')
      .gte('created_at', sinceIso)
      .order('created_at', { ascending: false })
      .limit(2000);
    if (error) return [];
    return (data || []).map(generationFromRow);
  }

  async claimGuestGenerations(guestOwnerKey, userId) {
    const { data, error } = await this.client
      .from('generations')
      .update({ owner_key: `user:${userId}`, user_id: userId })
      .eq('owner_key', guestOwnerKey)
      .is('user_id', null)
      .select('id');
    if (error) return 0;
    return (data || []).length;
  }

  async countGenerationsForUser(userId) {
    const { count } = await this.client
      .from('generations')
      .select('id', { count: 'exact', head: true })
      .eq('user_id', userId);
    return count || 0;
  }

  async deleteGeneration(id) {
    const generation = await this.getGeneration(id);
    if (!generation) return false;
    if (generation.videoPath) {
      await this.client.storage.from(config.storageBucket).remove([generation.videoPath]).catch(() => {});
    }
    const { error } = await this.client.from('generations').delete().eq('id', id);
    return !error;
  }

  async saveVideo(id, buffer, { userId } = {}) {
    if (!this.bucketReady) return { path: null };
    const objectPath = `${userId || 'guest'}/${id}.mp4`;
    const { error } = await this.client.storage
      .from(config.storageBucket)
      .upload(objectPath, buffer, { contentType: 'video/mp4', upsert: true });
    if (error) {
      console.error('[store] video upload failed:', error.message);
      return { path: null };
    }
    return { path: objectPath };
  }

  async playbackUrl(generation) {
    if (generation.videoPath) {
      const cached = this.signedUrlCache.get(generation.videoPath);
      if (cached && cached.expiresAt > Date.now() + 60000) return cached.url;
      const { data, error } = await this.client.storage
        .from(config.storageBucket)
        .createSignedUrl(generation.videoPath, 60 * 60 * 24 * 6);
      if (!error && data?.signedUrl) {
        this.signedUrlCache.set(generation.videoPath, {
          url: data.signedUrl,
          expiresAt: Date.now() + 6 * 24 * 3600 * 1000
        });
        return data.signedUrl;
      }
    }
    if (generation.remoteUri) return `/api/media/${generation.id}`;
    return null;
  }

  async getVideoBuffer(generation) {
    if (generation.videoPath) {
      const { data, error } = await this.client.storage.from(config.storageBucket).download(generation.videoPath);
      if (!error && data) return Buffer.from(await data.arrayBuffer());
    }
    return null;
  }

  localFilePath() {
    return null;
  }
}

export async function createStore() {
  const store = config.supabaseMode ? new SupabaseStore() : new LocalStore();
  await store.init();
  return store;
}

export async function serializeGeneration(generation, store) {
  if (!generation) return null;
  return {
    id: generation.id,
    prompt: generation.prompt,
    duration: generation.duration,
    aspectRatio: generation.aspectRatio,
    status: generation.status,
    model: generation.model,
    error: generation.error,
    createdAt: generation.createdAt,
    completedAt: generation.completedAt,
    playbackUrl: await store.playbackUrl(generation)
  };
}
